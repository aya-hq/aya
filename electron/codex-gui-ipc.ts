import { app,BrowserWindow,clipboard,dialog,ipcMain,nativeImage,webContents } from 'electron';
import { createHash,randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import { homedir } from 'node:os';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { GuiArtifact,GuiArtifactEntry,GuiEvent } from '../shared/codex-gui';
import { applyConversationPatch } from '../shared/conversation-patch.cjs';
import { artifactSearchText,normalizeArtifactSearch } from '../shared/gui-artifact-search.cjs';
import { openArtifactWindow } from './artifact-preview-window';
import { writeFileAtomic } from './atomic-write';
import { AntigravityGuiSession,ClaudeGuiSession,CodexGuiSession,PiGuiSession,workspaceImage,type GuiAgentKind,type GuiSessionInstance } from './codex-gui-session';
import { clearWidgetDocuments,registerWidgetProtocol,widgetDocument } from './gui-artifact-documents';
import { installArtifactImageMenu,saveGuiArtifact } from './gui-artifact-image-menu';
import { exportArtifactMedia } from './gui-artifact-media';
import { archiveConversation,conversationWritesSettled,hydrateConversationArtifact,listConversations,loadConversation,readArchivedConversation,saveConversation } from './gui-conversation-store';
import { editFromHere,sendWithSnapshot } from './gui-edit-from-here-ipc';
import { GuiPanelState,matchesGuiBinding } from './gui-panel-state';
import { GuiRecoveryJournal } from './gui-recovery-journal';
import { listAgentServersBatched,localServerUrl,stopAgentServer } from './agent-servers';
import { GuiTurnDiffs,handleGuiDiffAction } from './gui-turn-diff';
import { adoptTerminalSession,withTerminalArtifacts } from './gui-mode-switch';
import { paneTuiArtifacts, tuiArtifactStore } from './tui-artifacts';
import { guiPermissionModes,initialGuiPermissionMode,parseGuiPermissionMode } from '../shared/gui-permission-mode.cjs';
import { guiRequest,type GuiActions,type GuiResult } from '../shared/gui-actions.cjs';
import { AYA_HOME } from './paths';
import { readWorkspaceFile } from './workspace-file';
import { workspaceFiles } from './gui-workspace-files';
import { downloadPicture,pictureForAgent } from './gui-picture';
import type { GuiStart } from './pane-brief';
import { conversationAnswered, openQuestionAt } from './agent-status';
function normalizeGuiAgent(raw: unknown): GuiAgentKind {
  return raw === 'pi' || raw === 'claude' || raw === 'antigravity' ? raw : 'codex';
}
function createGuiSession(agent: GuiAgentKind, emit: (event: GuiEvent) => void): GuiSessionInstance {
  if (agent === 'pi') return new PiGuiSession(emit, process.env.AYA_E2E_RUN === '1' ? process.env.AYA_E2E_PI_BIN || 'pi' : 'pi');
  if (agent === 'claude') return new ClaudeGuiSession(emit, process.env.AYA_E2E_RUN === '1' ? process.env.AYA_E2E_CLAUDE_BIN || 'claude' : 'claude');
  if (agent === 'antigravity') return new AntigravityGuiSession(emit, process.env.AYA_E2E_RUN === '1' ? process.env.AYA_E2E_AGY_BIN || 'agy' : 'agy');
  return new CodexGuiSession(emit, process.env.AYA_E2E_RUN === '1' ? process.env.AYA_E2E_CODEX_BIN || 'codex' : 'codex');
}
let prepareRecovery: (ownerId: number) => void = () => {};
export function prepareGuiRendererRecovery(ownerId: number) { prepareRecovery(ownerId); }
let activeGuiSessions: GuiPanelState['sessions'] = new Map();

/** Sends still on their way to the agent, by pane key, each settled once the agent has the message. The renderer shows the
 *  turn as running as soon as it sends, but the session only reports `running` once the snapshots are taken and the agent is called. */
const startingSends = new Map<string, Set<Promise<void>>>();
/** Sessions a restart is replacing: what they report while the restart waits for their sends (a turn starting) would
 *  reach a pane that has already ended them, and nothing would end that turn again. */
const replacedSessions = new WeakSet<GuiSessionInstance>();
const sessionBusy = (key: string, entry: { session: GuiSessionInstance }) => entry.session.running || Boolean(startingSends.get(key)?.size);
/** Panes whose Edit from here is under way: a send then would reach a Claude that is being restarted. */
const editingPanels = new Set<string>();

export function busyGuiSessionCount(): number {
  return [...activeGuiSessions].filter(([key, entry]) => sessionBusy(key, entry)).length;
}

/** Asks every window to save its open conversations and resolves once all have answered, or after `timeoutMs`.
 *  A restart or quit right after a reply must not lose it: the renderer debounces its saves, and the next Aya resumes from what is on disk. */
export function flushGuiConversationsForQuit(timeoutMs: number): Promise<void> {
  const answered = askWindowsToSave(timeoutMs).then(conversationWritesSettled);
  return Promise.race([answered, new Promise<void>(resolve => setTimeout(resolve, timeoutMs + 1_000))]);
}

function askWindowsToSave(timeoutMs: number): Promise<void> {
  const windows = webContents.getAllWebContents().filter(contents => !contents.isDestroyed() && contents.getType() === "window");
  if (!windows.length) return Promise.resolve();
  const token = `${Date.now()}-${Math.random()}`;
  return new Promise<void>(resolve => {
    const waiting = new Set(windows.map(contents => contents.id));
    let timer: NodeJS.Timeout | undefined;
    const done = () => { clearTimeout(timer); ipcMain.removeListener("codex-gui:quit-flushed", answered); resolve(); };
    const answered = (event: Electron.IpcMainEvent, answer: unknown) => {
      if (answer !== token) return;
      waiting.delete(event.sender.id);
      if (!waiting.size) done();
    };
    ipcMain.on("codex-gui:quit-flushed", answered);
    timer = setTimeout(done, timeoutMs);
    for (const contents of windows) {
      contents.once("destroyed", () => { waiting.delete(contents.id); if (!waiting.size) done(); });
      contents.send("codex-gui:quit-flush", token);
    }
  });
}

/** The pane id in a panel key (`<window>:<pane>`); a pane id may itself hold a colon. */
const paneOf = (key: string) => key.slice(key.indexOf(':') + 1);

/** Sessions whose agent has connected and keeps one process for the whole session (Antigravity does not). Before that, a
 *  session without a process is still starting, not stopped. */
const startedSessions = new WeakSet<GuiSessionInstance>();
const agentStopped = (session: GuiSessionInstance) => startedSessions.has(session) && !session.alive;

/** The pane's Conversations in any window; `owned`: only those main verified for the pane as they connected, which alone
 *  count as the pane's (its hold, its pid). */
const paneSessions = (id: string, owned = false) =>
  [...activeGuiSessions].filter(([key, entry]) => paneOf(key) === id && (!owned || entry.ownsPane === true)).map(([key, entry]) => ({ key, ...entry }));

/** Whether a Conversation runs for the pane in any window; one whose agent has exited does not. */
export function isGuiPaneConnected(id: string): boolean {
  return paneSessions(id, true).some(entry => !agentStopped(entry.session));
}

/** Whether the pane's Conversation is still open but its agent has exited. */
export function isGuiPaneStopped(id: string): boolean {
  return !isGuiPaneConnected(id) && paneSessions(id, true).some(entry => agentStopped(entry.session));
}

/** Delivers the user's message; once it is in, it answers the question the agent had open when it was sent, if the
 *  user wrote it after that question (`writtenAt`, epoch ms: a queued message waits, an automatic one answers nothing)
 *  and this Conversation is the pane's own (main verified the pane as it connected). */
async function answering<T>(id: string, owned: boolean, writtenAt: number | undefined, deliver: () => Promise<T>): Promise<T> {
  const asked = owned ? openQuestionAt(id) : null;
  const result = await deliver();
  if (asked !== null && asked <= Math.min(writtenAt ?? Infinity, Date.now())) conversationAnswered(id, asked);
  return result;
}

/** The pid of the agent a Conversation runs for the pane, which its own `aya` calls descend from; else undefined. */
export function guiPanePid(id: string): number | undefined {
  return paneSessions(id, true).find(entry => entry.session.panePid && !agentStopped(entry.session))?.session.panePid;
}

/** What a pane's agent is told as it connects (main checks the pane id the renderer sent), else null. */
type PrepareGuiStart = (paneId: string, binding: { cwd: string; agent: GuiAgentKind; resumes: boolean; window?: number }) => Promise<GuiStart | null>;

/** Whether the pane's Conversation works now: a turn, or subagents its agent left running in the background. */
export function isGuiPaneWorking(id: string): boolean {
  return paneSessions(id).some(entry => sessionBusy(entry.key, entry) || !!entry.session.subagents?.list().agents.some(a => a.status === 'starting' || a.status === 'running'));
}

export function isGuiSessionBusy(id: string): boolean {
  return paneSessions(id).some(entry => sessionBusy(entry.key, entry));
}

export function registerCodexGuiIpc(openExternal: (url: string) => Promise<void>, createWindow: (options: Electron.BrowserWindowConstructorOptions) => Electron.BrowserWindow, assertConnectAllowed: () => void = () => {}, startup: PrepareGuiStart = async () => null) {
  registerWidgetProtocol();
  const turnDiffs = new GuiTurnDiffs();
  // A turn cut short by a close or reconnect must not lend its start snapshot to the next turn.
  const library = tuiArtifactStore();
  const subscriptions = new Map<string, () => void>();
  const panels = new GuiPanelState(async (id, snapshot) => { await saveConversation(id, snapshot); await archiveConversation(snapshot); }, clearWidgetDocuments, key => { turnDiffs.forget(key); subscriptions.get(key)?.(); subscriptions.delete(key); });
  const { artifacts, artifactVersions, sessions, snapshots, attachments } = panels;
  activeGuiSessions = sessions;
  const saveRevisions = new WeakMap<object, number>();
  const owners = new Set<number>();
  const recoveringOwners = new Set<number>();
  const recoverablePanels = new Set<string>();
  const journals = new Map<string, GuiRecoveryJournal>();
  const searches = new Map<string, symbol>();
  prepareRecovery = ownerId => {
    recoveringOwners.add(ownerId);
    for (const panelKey of snapshots.keys()) if (panelKey.startsWith(`${ownerId}:`)) recoverablePanels.add(panelKey);
  };
  const imageReferences = new Map<number, Map<string, { key: string; id: string; revision?: number }>>();
  const withPanelArtifacts = (key: string, view: Record<string, unknown>, includeProject = false) => {
    const pane = key.slice(key.indexOf(':') + 1);
    // A snapshot keeps conversation history. Sibling artifacts are rejoined from the project library on connect.
    const belongsInView = (artifactId: string) => {
      const item = library.get(artifactId);
      return includeProject || !item?.projectSlug || item.terminalId === pane;
    };
    return {
      ...view,
      artifacts: [...(artifacts.get(key)?.values() || [])].filter(a => belongsInView(a.id)),
      artifactHistory: Object.fromEntries([...(artifactVersions.get(key) || [])].filter(([id]) => belongsInView(id))),
    };
  };
  // Files the user dropped on a conversation or pasted from the file manager. Only the isolated preload calls this
  // channel, with paths it read from a trusted drop or paste event in that pane (see prompt-attachment-gestures).
  ipcMain.handle("gui-attachments:adopt-paths", async (event, id: unknown, files: unknown) => {
    if (typeof id !== 'string' || !Array.isArray(files) || !files.length) throw Error('Nothing to attach');
    const key = `${event.sender.id}:${id}`, entry = sessions.get(key);
    if (!entry) throw Error('Connect the conversation before attaching files');
    if (files.length > 20) throw Error('Attach at most 20 files at a time. No files were added.');
    const paths: string[] = [];
    for (const file of files) {
      const filePath = file && typeof file === 'object' && typeof (file as { path?: unknown }).path === 'string' ? (file as { path: string }).path : '';
      if (!filePath || !path.isAbsolute(filePath)) throw Error('Only files from this computer can be attached');
      const stat = await fs.stat(filePath).catch(() => null);
      if (!stat?.isFile()) throw Error(`${path.basename(filePath)} is a folder or no longer exists. Attach files only.`);
      paths.push(filePath);
    }
    if (sessions.get(key)?.session !== entry.session || panels.closing.has(key)) throw Error('Panel closed while attaching files');
    let owned = attachments.get(key); if (!owned) { owned = new Map(); attachments.set(key, owned); }
    return paths.map(file => { const item = { id: randomUUID(), name: path.basename(file), path: file, image: /\.(png|jpe?g|webp)$/i.test(file) }; owned!.set(item.id, item); return item; });
  });
  ipcMain.handle('codex-gui', async (event, id: string, rawAction: unknown, rawValue: unknown) => {
    if (event.senderFrame !== event.sender.mainFrame) throw Error('Main frame required');
    if (typeof id !== 'string' || id.length > 200) throw Error('Invalid panel');
    const { action, value } = guiRequest(rawAction, rawValue);
    const key = `${event.sender.id}:${id}`;
    if (!owners.has(event.sender.id)) {
      const ownerId = event.sender.id;
      owners.add(ownerId);
      installArtifactImageMenu(event.sender, async url => {
        const identity = imageReferences.get(ownerId)?.get(createHash('sha256').update(url).digest('hex'));
        const shown = identity && panels.artifact(identity.key, identity.id, identity.revision);
        if (shown) return 'deferred' in shown ? hydrateConversationArtifact(shown) : shown;
        for (const [panelKey, versions] of artifactVersions) {
          if (!panelKey.startsWith(`${ownerId}:`)) continue;
          for (const artifacts of versions.values()) for (const artifact of artifacts) if (!('deferred' in artifact) && artifact.kind === 'image' && artifact.dataUrl === url) return artifact;
        }
        // Older saved conversations may not contain revision history.
        for (const [panelKey, owned] of artifacts) {
          if (!panelKey.startsWith(`${ownerId}:`)) continue;
          for (const artifact of owned.values()) if (!('deferred' in artifact) && artifact.kind === 'image' && artifact.dataUrl === url) return artifact;
        }
      });
      const cleanup = () => {
        for (const panelKey of journals.keys()) if (panelKey.startsWith(`${ownerId}:`)) { journals.delete(panelKey); recoverablePanels.delete(panelKey); }
        for (const panelKey of searches.keys()) if (panelKey.startsWith(`${ownerId}:`)) searches.delete(panelKey);
        void panels.closeOwner(ownerId);
      };
      event.sender.on('render-process-gone', (_event, details) => {
        if (details.reason === 'clean-exit') return;
        prepareGuiRendererRecovery(ownerId);
      });
      event.sender.on('did-start-navigation', (_event, _url, inPlace, mainFrame) => { if (mainFrame && !inPlace) { if (recoveringOwners.has(ownerId)) recoveringOwners.delete(ownerId); else cleanup(); } });
      event.sender.once('destroyed', () => { cleanup(); owners.delete(ownerId); imageReferences.delete(ownerId); });
    }
    const perform = async () => {
    if (action === 'load') {
      if (recoverablePanels.has(key) && sessions.has(key)) {
        const current = snapshots.get(key);
        if (!matchesGuiBinding(current, value)) throw Error('Recovered panel binding does not match');
        return { ...withPanelArtifacts(key, current.view || {}, true), recoveryRunning: sessions.get(key)!.session.running };
      }
      if (sessions.has(key)) throw Error('Close the current connection before loading another conversation');
      panels.forget(key);
      const saved = await loadConversation(id, { lazyArtifacts: true });
      if (!matchesGuiBinding(saved, value)) return null;
      const view = saved.view || {};
      view.eventSequence = 0;
      if (Array.isArray(view.messages)) view.messages = view.messages.map((message: { progress?: { status: string }; delivery?: string }) => ({ ...message, ...(message.progress?.status === 'running' ? { progress: { ...message.progress, status: 'paused' } } : {}), ...(message.delivery === 'sending' ? { delivery: 'unconfirmed' } : {}) }));
      const prepare = (artifact: GuiArtifactEntry) => { if (!('deferred' in artifact) && artifact.kind === 'html') delete artifact.previewUrl; return artifact; };
      if (Array.isArray(view.artifacts)) {
        view.artifacts = (view.artifacts as GuiArtifactEntry[]).map(prepare);
        artifacts.set(key, new Map((view.artifacts as GuiArtifactEntry[]).map(a => [a.id, a])));
      }
      if (view.artifactHistory && typeof view.artifactHistory === 'object') for (const [artifactId, versions] of Object.entries(view.artifactHistory)) {
        if (Array.isArray(versions)) {
          const prepared = versions.map(prepare);
          (view.artifactHistory as Record<string, GuiArtifactEntry[]>)[artifactId] = prepared;
          let owned = artifactVersions.get(key); if (!owned) { owned = new Map(); artifactVersions.set(key, owned); } owned.set(artifactId, prepared);
        }
      }
      // Cached only once prepared: a cached snapshot is what 'close' saves back over the file.
      snapshots.set(key, saved);
      return view;
    }
    if (action === 'history') {
      const snapshot = snapshots.get(key);
      if (!snapshot) throw Error('Panel is disconnected');
      if (value.view) {
        snapshot.view = withPanelArtifacts(key, value.view);
        await archiveConversation(snapshot);
      }
      const query = value.query?.toLowerCase() ?? '';
      const offset = Number.isSafeInteger(value.offset) && value.offset! >= 0 ? value.offset! : 0;
      const saved = await listConversations(snapshot, { query, limit: Number.MAX_SAFE_INTEGER });
      const page = (rows: GuiResult<'history'>['rows']): GuiResult<'history'> => ({ rows: rows.slice(offset, offset + 100), hasMore: rows.length > offset + 100 });
      const session = sessions.get(key)?.session;
      if (!session?.listConversations) return page(saved);
      try {
        const native = await session.listConversations();
        const savedThreads = new Set(saved.filter(row => typeof row.threadId === 'string').map(row => 'codex:' + row.threadId));
        return page([...saved, ...native.filter(row => !savedThreads.has(row.id) && row.title.toLowerCase().includes(query))].sort((a, b) => Number(b.updatedAt) - Number(a.updatedAt)));
      } catch { return page(saved); }
    }
    if (action === 'switch-conversation') {
      searches.delete(key);
      const snapshot = snapshots.get(key);
      if (!snapshot) throw Error('Panel is disconnected');
      if (sessions.get(key)?.session.running) throw Error('Stop the current turn before switching conversations');
      let next = { cwd: snapshot.cwd, configDir: snapshot.configDir, agent: snapshot.agent, view: {} } as typeof snapshot;
      if (value.conversationId?.startsWith('codex:')) {
        const session = sessions.get(key)?.session;
        if (!session?.readConversation || snapshot.agent !== 'codex') throw Error('Native history is unavailable for this harness');
        next = { ...next, ...await session.readConversation(value.conversationId.slice(6)) };
      } else if (value.conversationId) next = await readArchivedConversation(value.conversationId, snapshot, { lazyArtifacts: true });
      await panels.close(key, value.view ? withPanelArtifacts(key, value.view) : undefined);
      // The permission mode belongs to the pane, not to a conversation.
      const permissionMode = parseGuiPermissionMode(value.view?.permissionMode ?? snapshot.view?.permissionMode);
      if (permissionMode) next = { ...next, view: { ...next.view, permissionMode } };
      await saveConversation(id, next);
      return;
    }
    if (action === 'persist') {
      const snapshot = snapshots.get(key);
      if (!snapshot) throw Error('Conversation has not connected yet');
      const revision = saveRevisions.get(snapshot) || 0;
      const view: Record<string, unknown> = withPanelArtifacts(key, applyConversationPatch(snapshot.view, value, revision));
      await saveConversation(id, { ...snapshot, view });
      snapshot.view = view;
      saveRevisions.set(snapshot, revision + 1);
      journals.get(key)?.acknowledge(Number(view.eventSequence || 0));
      return { revision: revision + 1 } satisfies GuiResult<'persist'>;
    }
    if (action === 'detach-for-terminal') {
      // Terminal ⇄ Conversation: stop the agent and hand its session id to the terminal that resumes it.
      if (sessions.get(key)?.session.running) throw Error('Stop the current turn before switching to the terminal');
      const threadId = snapshots.get(key)?.threadId;
      turnDiffs.forget(key); recoverablePanels.delete(key); journals.delete(key); searches.delete(key);
      if (snapshots.has(key)) await panels.close(key, value ? withPanelArtifacts(key, value) : undefined);
      return { threadId } satisfies GuiResult<'detach-for-terminal'>;
    }
    if (action === 'adopt-terminal-session') {
      if (sessions.has(key)) throw Error('Close the current connection before switching');
      panels.forget(key);
      // Only a missing file is no history (null); one that fails to load throws here, so it is never saved over.
      const saved = await loadConversation(id, { lazyArtifacts: true });
      // What the terminal presented with `aya present` shows in the Conversation's artifact drawer.
      const snapshot = withTerminalArtifacts(
        await adoptTerminalSession({ cwd: value.cwd, configDir: value.configDir, agent: normalizeGuiAgent(value.agent), sessionId: value.sessionId, command: value.command }, saved),
        await paneTuiArtifacts(id).catch(() => []),
      );
      await saveConversation(id, snapshot);
      return { resumed: !!snapshot.threadId } satisfies GuiResult<'adopt-terminal-session'>;
    }
    if (action === 'dispose-pane') {
      turnDiffs.forget(key);
      recoverablePanels.delete(key);
      journals.delete(key);
      searches.delete(key);
      return panels.close(key);
    }
    if (action === 'close' || action === 'retain-for-recovery' || action === 'retain-pane') {
      searches.delete(key);
      if (action === 'retain-for-recovery') prepareGuiRendererRecovery(event.sender.id);
      if (action === 'retain-pane') recoverablePanels.add(key);
      if (!snapshots.has(key)) return;
      if (recoverablePanels.has(key) && sessions.has(key)) {
        const snapshot = snapshots.get(key)!;
        if (value) snapshot.view = withPanelArtifacts(key, value);
        await saveConversation(id, snapshot);
        journals.get(key)?.acknowledge(Number(snapshot.view?.eventSequence || 0));
        return;
      }
      journals.delete(key);
      return panels.close(key, value ? withPanelArtifacts(key, value) : undefined);
    }
    if (action === 'connect' || action === 'reconnect') {
      assertConnectAllowed();
      let params: GuiActions['connect']['value'];
      if (action === 'reconnect') {
        const saved = snapshots.get(key);
        if (!saved) throw Error('Reload the conversation before reconnecting');
        const current = sessions.get(key);
        if (current && sessionBusy(key, current)) {
          if (!value.stopCurrentTurn) throw Error('Stop the current turn before reconnecting');
          replacedSessions.add(current.session);
          await Promise.all(startingSends.get(key) ?? []);
        }
        if (value.view) saved.view = withPanelArtifacts(key, value.view);
        panels.disconnect(key);
        params = { ...value, cwd: saved.cwd, configDir: saved.configDir, agent: normalizeGuiAgent(saved.agent) };
      } else params = value;
      if (recoverablePanels.has(key) && sessions.has(key)) {
        const current = sessions.get(key)!;
        const replay = journals.get(key)?.replay(Number(snapshots.get(key)?.view?.eventSequence || 0));
        for (const payload of replay?.events || []) event.sender.send('codex-gui:event', id, payload);
        const connected = journals.get(key)?.connectionLost !== true;
        event.sender.send('codex-gui:event', id, { method: 'aya/recovered', params: { connected, running: connected && current.session.running, truncated: replay?.truncated === true, unsafeMode: current.unsafeMode, permissionMode: current.permissionMode } });
        recoverablePanels.delete(key);
        if (!connected) { panels.disconnect(key); event.sender.send('codex-gui:event', id, { method: 'aya/disconnected', params: { message: 'The agent connection was lost while the interface was unavailable. Reconnect to resume the saved conversation.' } }); }
        return { connected, threadId: snapshots.get(key)?.threadId, model: current.model || current.agent, unsafeMode: current.unsafeMode, permissionMode: current.permissionMode, attachmentIds: [...attachments.get(key)?.keys() || []] } satisfies GuiResult<'connect'>;
      }
      await library.load();
      const projectSlug = await library.projectOf(id);
      assertConnectAllowed();
      if (sessions.has(key)) throw Error('Panel already connected');
      turnDiffs.forget(key);
      const agent = normalizeGuiAgent(params.agent);
      const cached = snapshots.get(key);
      if (cached && !matchesGuiBinding(cached, { ...params, agent })) panels.forget(key);
      if (!snapshots.has(key)) snapshots.set(key, { cwd: params.cwd, configDir: params.configDir, agent });
      const previous = snapshots.get(key); if (previous?.view) previous.view = { ...previous.view, eventSequence: 0 };
      event.sender.send('codex-gui:event', id, { method: 'aya/sessionEpoch', params: {} });
      const journal = new GuiRecoveryJournal(); journals.set(key, journal);
      const session = createGuiSession(agent, function emitToPanel(rawPayload) {
        if (panels.closing.has(key) || sessions.get(key)?.session !== session || replacedSessions.has(session)) return;
        // The connected session retains the current list. A recovered view
        // reads it directly, so these snapshots need no transcript journal.
        if (rawPayload.method === 'aya/subagents') {
          if (!recoverablePanels.has(key) && !event.sender.isDestroyed()) {
            try { event.sender.send('codex-gui:event', id, rawPayload); } catch { /* The next view reads the session list. */ }
          }
          return;
        }
        turnDiffs.observe(key, params.cwd, rawPayload, emitToPanel);
        const payload = journal.record(rawPayload);
        if (payload.method === 'aya/session' && typeof payload.params.threadId === 'string') { const snapshot = snapshots.get(key); if (snapshot) snapshot.threadId = payload.params.threadId; }
        const reportedMode = payload.method === 'aya/permissionMode' && parseGuiPermissionMode(payload.params.mode), current = sessions.get(key);
        if (reportedMode && current) { current.permissionMode = reportedMode; current.unsafeMode = reportedMode === 'full-access'; }
        if (payload.method === 'aya/artifact') {
          const artifact = payload.params.artifact as GuiArtifact;
          let owned = artifacts.get(key); if (!owned) { owned = new Map(); artifacts.set(key, owned); }
          if (projectSlug) {
            const previous = library.get(artifact.id);
            artifact.revision = Math.max(artifact.revision || 1, (previous?.artifact.revision || 0) + 1);
            // Owned before it is recorded: the library's listener below then sees this revision as already shown.
            owned.set(artifact.id, artifact);
            library.record(artifact, id, projectSlug, payload.params.open === true);
            session.restoreArtifacts([artifact]);
          }
          owned.set(artifact.id, artifact);
          let versions = artifactVersions.get(key); if (!versions) { versions = new Map(); artifactVersions.set(key, versions); } versions.set(artifact.id, [...(versions.get(artifact.id) || []).slice(-9), artifact]);
        }
        if (!recoverablePanels.has(key) && !event.sender.isDestroyed()) { try { event.sender.send('codex-gui:event', id, payload); } catch { /* Renderer recovery replays this journal. */ } }
      });
      // A pane's chosen mode outlives restarts; the preset's unsafe approvals only set the first one.
      const chosenMode = guiPermissionModes(agent).length ? parseGuiPermissionMode(params.permissionMode) : undefined;
      const unsafeMode = chosenMode ? chosenMode === 'full-access' : params.unsafeMode === true;
      sessions.set(key, { session, cwd: params.cwd, agent, unsafeMode, permissionMode: chosenMode ?? initialGuiPermissionMode(agent, unsafeMode) });
      session.setPromptSuggestions?.(params.promptSuggestions === true);
      try {
        const saved = snapshots.get(key);
        if (projectSlug) {
          const owned = artifacts.get(key) ?? new Map<string, GuiArtifactEntry>();
          artifacts.set(key, owned);
          for (const legacy of owned.values()) {
            if (!library.get(legacy.id)) {
              // A missing old attachment must not prevent the agent from connecting.
              const artifact = 'deferred' in legacy ? await hydrateConversationArtifact(legacy).catch(() => null) : legacy;
              if (artifact && !library.get(legacy.id)) library.record(artifact, id, projectSlug, false);
            }
          }
          const share = (artifact: GuiArtifact) => {
            if (owned.get(artifact.id)?.revision === artifact.revision) return;
            owned.set(artifact.id, artifact);
            session.restoreArtifacts([artifact]);
            const update = journal.record({method: 'aya/artifact', params: {artifact, open: false}});
            if (!recoverablePanels.has(key) && !event.sender.isDestroyed()) event.sender.send('codex-gui:event', id, update);
          };
          for (const item of library.list().reverse()) if (item.projectSlug === projectSlug) share(item.artifact);
          // This pane's own id too: its agent can run `aya present`, which publishes past the session.
          subscriptions.set(key, library.onChange((_publisherId, item) => {
            if (item.projectSlug === projectSlug) share(item.artifact);
          }));
        }
        const resumeThreadId = (saved?.view?.importNotice || (Array.isArray(saved?.view?.messages) && saved.view.messages.some((m: { type?: string; delivery?: string }) => m.type !== 'goal' && m.type !== 'settings' && m.delivery !== 'failed'))) ? saved?.threadId : undefined;
        // Every connect starts the agent (a first open, Reconnect, a Restart): it gets the brief and role note now.
        const told = await startup(id, { cwd: params.cwd, agent, resumes: !!resumeThreadId, window: BrowserWindow.fromWebContents(event.sender)?.id }).catch((error: unknown) => (console.warn('[aya] conversation starts without its brief and role note:', error), null));
        if (told) session.setStartup(told);
        // Only a Conversation main verified for the pane counts as the pane's (holds, pid, answers).
        const owner = sessions.get(key); if (owner) owner.ownsPane = !!told && !told.unverified;
        const result = await session.connect(params.cwd, '', params.configDir?.trim().replace(/^(?:~|\$HOME)(?=\/|$)/, homedir()), resumeThreadId, unsafeMode, chosenMode);
        if (agent !== 'antigravity') startedSessions.add(session);
        const connected = sessions.get(key);
        const permissionMode = result.permissionMode ?? initialGuiPermissionMode(agent, unsafeMode);
        if (connected) { connected.model = result.model; connected.permissionMode = permissionMode; connected.unsafeMode = permissionMode === 'full-access'; }
        session.restoreArtifacts([...(artifacts.get(key)?.values() || [])]);
        if (Array.isArray(saved?.view?.messages)) session.restoreProgress(saved.view.messages.filter((m: { progress?: unknown }) => !!m.progress).map((m: { progress: import('../shared/gui-progress').GuiProgress }) => m.progress));
        const snapshot = { ...saved, cwd: params.cwd, configDir: params.configDir, agent, threadId: result.threadId };
        snapshots.set(key, snapshot);
        await saveConversation(id, snapshot);
        // Recorded once the connect has fully succeeded; the thread is the one the agent reports by now.
        await told?.connected(snapshots.get(key)?.threadId ?? result.threadId);
        return { ...result, unsafeMode: permissionMode === 'full-access', permissionMode, attachmentIds: [...attachments.get(key)?.keys() || []] } satisfies GuiResult<'connect'>;
      }
      catch (error) { panels.disconnect(key); throw error; }
    }
    const entry = sessions.get(key);
    const requestedArtifact = async (request: GuiActions['artifact-content']['value']) => {
      const entry = panels.artifact(key, request.id, request.revision);
      return entry && 'deferred' in entry ? hydrateConversationArtifact(entry) : entry;
    };
    if (action === 'diff-turn' || action === 'diff-commits' || action === 'diff-commit') {
      const cwd = entry?.cwd || snapshots.get(key)?.cwd;
      if (!cwd) throw Error('Panel is disconnected');
      return handleGuiDiffAction(turnDiffs, key, cwd, action, value);
    }
    if (action === 'artifact-search') {
      const search = Symbol(); searches.set(key, search);
      const tokens = normalizeArtifactSearch(value.slice(0, 1000)).trim().split(/\s+/).filter(Boolean);
      const found: string[] = [];
      if (!tokens.length) { searches.delete(key); return [...artifacts.get(key)?.keys() || []]; }
      try {
        for (const entry of artifacts.get(key)?.values() || []) {
          if (searches.get(key) !== search) return [];
          try {
            const artifact = 'deferred' in entry ? await hydrateConversationArtifact(entry) : entry;
            const text = artifactSearchText(artifact);
            if (tokens.every(token => text.includes(token))) found.push(artifact.id);
          } catch { /* The picker still lists a damaged artifact; opening it shows its error. */ }
        }
        return found;
      } finally { if (searches.get(key) === search) searches.delete(key); }
    }
    if (action === 'artifact-content') {
      const artifact = await requestedArtifact(value);
      if (!artifact) throw Error('Artifact is no longer available');
      if (artifact.kind === 'image') {
        const ref = panels.artifact(key, artifact.id, artifact.revision);
        if (ref) {
          let images = imageReferences.get(event.sender.id); if (!images) { images = new Map(); imageReferences.set(event.sender.id, images); }
          images.set(createHash('sha256').update(artifact.dataUrl).digest('hex'), { key, id: artifact.id, revision: artifact.revision });
          if (images.size > 32) images.delete(images.keys().next().value!);
        }
      }
      return artifact;
    }
    if (action === 'artifact-preview') {
      const artifact = await requestedArtifact(value);
      if (artifact?.kind !== 'html') throw Error('This artifact has no widget preview');
      return widgetDocument(key, artifact.html, artifact.media);
    }
    if (action === 'open-artifact' || action === 'open-artifact-browser') {
      const artifact = await requestedArtifact(value);
      if (!artifact || (artifact.kind !== 'html' && artifact.kind !== 'image')) throw Error('This artifact has no browser preview');
      if (action === 'open-artifact' && artifact.kind === 'html') artifact.previewUrl = widgetDocument(key, artifact.html, artifact.media);
      if (action === 'open-artifact') { openArtifactWindow(artifact, event.sender, id, createWindow); return; }
      const escape = (text: string) => text.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);
      const previewFile = path.join(AYA_HOME, 'artifact-previews', createHash('sha256').update(JSON.stringify(artifact)).digest('hex') + '.html');
      const content = artifact.kind === 'html' ? await exportArtifactMedia(artifact.html, artifact.media || [], previewFile) : `<img alt="${escape(artifact.title)}" src="${escape(artifact.dataUrl)}" style="max-width:100%;height:auto">`;
      const html = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data:; media-src 'self' data: blob:; font-src data:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"><title>${escape(artifact.title)}</title><style>body{margin:0;padding:24px;background:#10151e;color:#dce3ef;font:14px system-ui}#aya-follow-up{position:fixed;bottom:16px;left:16px;right:16px;padding:12px;background:#1b2231;color:#dce3ef;white-space:pre-wrap;border:1px solid #b9a6f7;border-radius:8px}</style><script>window.ayaWidget=Object.freeze({suggest(text){let node=document.getElementById('aya-follow-up');if(!node){node=document.createElement('div');node.id='aya-follow-up';document.body.append(node)}node.textContent='Copy this suggestion into Aya:\\n'+String(text).slice(0,4000);}});</script></head><body>${content}</body></html>`;
      const file = previewFile;
      await writeFileAtomic(file, html, 0o600);
      await openExternal(pathToFileURL(file).href);
      return;
    }
    if (action === 'save-artifact') {
      const artifact = await requestedArtifact(value);
      if (!artifact) throw Error('Artifact is no longer available');
      return saveGuiArtifact(artifact, event.sender);
    }
    if (!entry) throw Error('Panel is disconnected');
    if (action === 'servers') return listAgentServersBatched(entry.session.pid);
    if (action === 'stop-server') return stopAgentServer(entry.session.pid, value);
    if (action === 'open-server') return openExternal(localServerUrl(value));
    if (action === 'models') return entry.session.models();
    if (action === 'skills') return entry.session.skills ? entry.session.skills() : [];
    if (action === 'prompt-suggestions') { entry.session.setPromptSuggestions?.(value); return; }
    // A steer sent while a send's snapshots are still being taken goes into the turn that send starts.
    if (action === 'steer') { await Promise.all(startingSends.get(key) ?? []); const steered = typeof value === 'string' ? { text: value } : value; return answering(id, entry.ownsPane === true, steered.writtenAt, async () => entry.session.steer(steered.text)); }
    if (action === 'set-permission-mode') {
      const mode = parseGuiPermissionMode(value);
      if (!mode || !entry.session.setPermissionMode || !guiPermissionModes(entry.agent).length) throw Error('This agent cannot change its permission mode in the conversation');
      await entry.session.setPermissionMode(mode);
      entry.permissionMode = mode; entry.unsafeMode = mode === 'full-access';
      return { permissionMode: mode } satisfies GuiResult<'set-permission-mode'>;
    }
    if (action === 'pick-attachments') {
      const window = BrowserWindow.fromWebContents(event.sender); if (!window) throw Error('Window is closed');
      const agentLabel = entry.agent === 'pi' ? 'Pi' : entry.agent === 'claude' ? 'Claude' : entry.agent === 'antigravity' ? 'Antigravity' : 'Codex';
      const result = await dialog.showOpenDialog(window, { title: `Attach files to ${agentLabel}`, properties: ['openFile', 'multiSelections'] });
      if (sessions.get(key)?.session !== entry.session || panels.closing.has(key)) throw Error('Panel closed while selecting attachments');
      if (result.canceled) return [];
      if (result.filePaths.length > 20) throw Error('Select at most 20 files at a time. No files were added.');
      let owned = attachments.get(key); if (!owned) { owned = new Map(); attachments.set(key, owned); }
      return result.filePaths.map(file => { const item = { id: randomUUID(), name: path.basename(file), path: file, image: /\.(png|jpe?g|webp)$/i.test(file) }; owned!.set(item.id, item); return item; });
    }
    if (action === 'adopt-attachments') {
      // "Send to several agents": reuse files another pane of this window attached, by id only.
      const source = attachments.get(`${event.sender.id}:${value.from}`);
      let owned = attachments.get(key); if (!owned) { owned = new Map(); attachments.set(key, owned); }
      const adopted = value.ids.slice(0, 20).map(fileId => { const file = source?.get(fileId); if (!file) throw Error('The attached files are no longer available'); return file; });
      for (const file of adopted) owned.set(file.id, file);
      return adopted;
    }
    if (action === 'attach-image-data' || action === 'attach-image-url') {
      const source = action === 'attach-image-url' ? await downloadPicture(value) : { name: value.name, bytes: Buffer.from(value.data, 'base64') };
      const picture = pictureForAgent(source.bytes, buffer => { const image = nativeImage.createFromBuffer(buffer); return image.isEmpty() ? null : image.toPNG(); });
      const fileId = randomUUID();
      const dir = path.join(AYA_HOME, 'gui-attachments');
      await fs.mkdir(dir, { recursive: true, mode: 0o700 });
      const file = path.join(dir, `${fileId}.${picture.extension}`);
      await fs.writeFile(file, picture.bytes, { mode: 0o600 });
      if (sessions.get(key)?.session !== entry.session || panels.closing.has(key)) { await fs.rm(file, { force: true }); throw Error('Panel closed while attaching the picture'); }
      let owned = attachments.get(key); if (!owned) { owned = new Map(); attachments.set(key, owned); }
      const base = path.basename(source.name).replace(/\.[^.]*$/, '').replace(/[^\w.-]+/g, '-').slice(0, 60) || 'picture';
      const item = { id: fileId, name: `${base}-${fileId.slice(0, 4)}.${picture.extension}`, path: file, image: true };
      owned.set(item.id, item);
      return item;
    }
    if (action === 'paste-image') {
      const img = clipboard.readImage();
      if (img.isEmpty()) return null;
      const png = img.toPNG();
      if (!png.length) return null;
      const fileId = randomUUID();
      const dir = path.join(AYA_HOME, 'gui-attachments');
      await fs.mkdir(dir, { recursive: true, mode: 0o700 });
      const file = path.join(dir, `${fileId}.png`);
      await fs.writeFile(file, png, { mode: 0o600 });
      let owned = attachments.get(key); if (!owned) { owned = new Map(); attachments.set(key, owned); }
      const item = { id: fileId, name: `clipboard-${fileId.slice(0, 8)}.png`, path: file, image: true };
      owned.set(item.id, item);
      return item;
    }
    if (action === 'workspace-files') return workspaceFiles(entry.cwd);
    if (action === 'harness-commands') return entry.session.harnessCommands ? entry.session.harnessCommands() : [];
    if (action === 'paste-text') {
      const pasted = value.text;
      if (!pasted || Buffer.byteLength(pasted) > 8 * 1024 * 1024) throw Error('Pasted text must be between 1 byte and 8 MiB');
      const fileId = randomUUID();
      const dir = path.join(AYA_HOME, 'gui-attachments');
      await fs.mkdir(dir, { recursive: true, mode: 0o700 });
      const file = path.join(dir, `${fileId}.txt`);
      await fs.writeFile(file, pasted, { mode: 0o600 });
      let owned = attachments.get(key); if (!owned) { owned = new Map(); attachments.set(key, owned); }
      const lines = pasted.split('\n').length;
      const item = { id: fileId, name: `pasted-text-${fileId.slice(0, 4)}.txt (${lines} lines)`, path: file, image: false };
      owned.set(item.id, item);
      return item;
    }
    if (action === 'send') {
      if (editingPanels.has(key)) throw Error('Wait for the earlier message to be edited before sending');
      // Counted as busy from now on, so Quit asks even while the snapshots before the turn are still being taken.
      let sent!: () => void;
      const sends = startingSends.get(key) ?? new Set<Promise<void>>(), sending = new Promise<void>(resolve => { sent = resolve; });
      startingSends.set(key, sends.add(sending));
      try {
        // One snapshot serves as the turn diff's start and as the message's edit-from-here checkpoint.
        const running = entry.session.running, start = running ? null : await turnDiffs.beginTurn(key, entry.cwd);
        const files = (value.attachmentIds || []).map(id => { const file = attachments.get(key)?.get(id); if (!file) throw Error('Please reattach this file after reconnecting'); return file; });
        const text = value.text + (files.filter(f => !f.image).length ? '\n\nAttached files (selected by the user):\n' + files.filter(f => !f.image).map(f => JSON.stringify(f.path)).join('\n') : '');
        return await answering(id, entry.ownsPane === true, typeof value.writtenAt === 'number' ? value.writtenAt : undefined, async () => sendWithSnapshot(entry, async () => running ? turnDiffs.snapshotNow(entry.cwd) : start, () => entry.session.send(text, { model: value.model, effort: value.effort, ...(typeof value.plan === 'boolean' ? { plan: value.plan } : {}), images: files.filter(f => f.image).map(f => f.path) })));
      } finally { sent(); sends.delete(sending); if (!sends.size) startingSends.delete(key); }
    }
    if (action === 'edit-from-here') {
      if (sessionBusy(key, entry)) throw Error('Stop the current turn before editing an earlier message');
      editingPanels.add(key);
      try { return await editFromHere(entry, value, snapshots.get(key)); } finally { editingPanels.delete(key); }
    }
    // A Stop waits until every send of the pane, one sent while a turn runs too, has reached the agent, so it stops the turn they start.
    if (action === 'interrupt') { await Promise.all(startingSends.get(key) ?? []); return entry.session.interrupt(); }
    if (action === 'stop-subagent') { if (!entry.session.stopSubagent) throw Error('This agent cannot stop a single subagent'); return entry.session.stopSubagent(value); }
    if (action === 'list-subagents') return entry.session.subagents?.list() ?? { version: 0, agents: [] };
    if (action === 'subagent-context') return entry.session.subagents?.detail(value) ?? null;
    if (action === 'message-subagent') {
      if (!entry.session.messageSubagent) throw Error('This harness cannot message a subagent');
      if (editingPanels.has(key)) throw Error('Wait for the conversation edit to finish');
      if (value.id.length > 200 || !value.text.trim() || value.text.length > 12000) throw Error('Enter a message up to 12000 characters');
      return entry.session.messageSubagent(value.id, value.text);
    }
    if (action === 'read-linked-file') return readWorkspaceFile(entry.cwd, value);
    if (action === 'image') return workspaceImage(entry.cwd, value, { allowTemporary: true });
    // Like steer and interrupt: a command waits for a send still taking its snapshots, so it sees the turn that send
    // starts (/chrome off during a turn is refused, not slipped in before the turn begins).
    if (action === 'command') { await Promise.all(startingSends.get(key) ?? []); return entry.session.command(value.name, value.argument); }
    if (action === 'respond') {
      const note = value.value.note?.slice(0, 100000);
      return entry.session.respond(value.id, { ...value.value, ...(note === undefined ? {} : { note }) });
    }
    throw Error('Unknown GUI action');
    };
    return ['load', 'connect', 'reconnect', 'persist', 'close', 'dispose-pane', 'detach-for-terminal', 'adopt-terminal-session', 'retain-for-recovery', 'retain-pane', 'history', 'switch-conversation', 'edit-from-here'].includes(action) ? panels.run(key, perform) : perform();
  });
  // Every before-quit listener runs even when an earlier one held the quit (main's "turns are still running" prompt
  // is registered first). Close the sessions only on a quit that goes ahead; a cancelled Quit must leave turns running.
  app.on('before-quit', event => { if (event.defaultPrevented) return; for (const { session } of sessions.values()) session.close(); });
}
