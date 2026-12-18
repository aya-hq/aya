import type { GuiApprovalDecision, GuiArtifact, GuiEvent } from './codex-gui';
import type { GuiPermissionMode } from './gui-permission-mode.cjs';
import type { AgentServer } from './ipc-types';

export type GuiAgent = 'codex' | 'pi' | 'claude' | 'antigravity';
/** A conversation's saved view: the renderer's state, which it reads back field by field. */
export type GuiView = Record<string, unknown>;
export interface GuiBinding { cwd: string; configDir?: string; agent?: GuiAgent }
interface GuiSessionOptions { unsafeMode?: boolean; permissionMode?: GuiPermissionMode; promptSuggestions?: boolean }
export interface GuiConnection { connected?: boolean; threadId?: string; model?: string; unsafeMode: boolean; permissionMode?: GuiPermissionMode; attachmentIds: string[] }
export interface GuiHistoryRow { id: string; threadId?: string; title: string; updatedAt: number; current: boolean }
export interface GuiAttachment { id: string; name: string; path: string; image: boolean }
export interface GuiSkill { name: string; description: string; argumentHint?: string }
/** Where "Edit from here" rewinds to: the message's own ids, and for Claude the transcript head before it (null: the first message). */
export interface GuiEditTarget { claudeUser?: string; codexTurn?: string; resumeAt?: string | null; snapshot?: string }
export type GuiFileRevert = { method: 'checkpoint'; count: number } | { method: 'snapshot' } | { method: null; reason: string };
export interface GuiDiff { root: string; prefix: string; diff: string; start?: string; startHead?: string }
export interface GuiCommits { root: string; prefix: string; label?: string; commits?: { sha: string; short: string; subject: string }[] }
export interface GuiFilePreview { path: string; line: number; firstLine: number; totalLines: number; lines: string[] }
export interface GuiRespondValue { decision?: GuiApprovalDecision; answers?: Record<string, string>; note?: string }
interface ArtifactRequest { id: string; revision?: number }

/** Every Conversation GUI action: the payload the renderer sends (`value`, absent when it sends none) and what main
 *  answers. Results the agent's process makes (models, send, command) stay `unknown` or loose: the renderer checks them. */
export interface GuiActions {
  load: { value: GuiBinding; result: GuiView | null };
  connect: { value: GuiBinding & GuiSessionOptions; result: GuiConnection };
  reconnect: { value: GuiSessionOptions & { stopCurrentTurn?: boolean; view?: GuiView | null }; result: GuiConnection };
  history: { value: { historyPage: true; query?: string; offset?: number; view?: GuiView }; result: { rows: GuiHistoryRow[]; hasMore: boolean } };
  'switch-conversation': { value: { conversationId?: string; view?: GuiView | null }; result: void };
  persist: { value: GuiView; result: { revision: number } };
  'detach-for-terminal': { value?: GuiView; result: { threadId?: string } };
  'adopt-terminal-session': { value: GuiBinding & { sessionId?: string; command?: string }; result: { resumed: boolean } };
  'dispose-pane': { result: void };
  close: { value?: GuiView; result: void };
  'retain-for-recovery': { value?: GuiView; result: void };
  'retain-pane': { value?: GuiView; result: void };
  'diff-turn': { value: { start?: string; end?: string }; result: GuiDiff };
  'diff-commits': { value: { since: string | null }; result: GuiCommits };
  'diff-commit': { value: { sha: string }; result: GuiDiff };
  'artifact-search': { value: string; result: string[] };
  'artifact-content': { value: ArtifactRequest; result: GuiArtifact };
  'artifact-preview': { value: ArtifactRequest; result: string };
  'open-artifact': { value: ArtifactRequest; result: void };
  'open-artifact-browser': { value: ArtifactRequest; result: void };
  'save-artifact': { value: ArtifactRequest; result: unknown };
  servers: { result: AgentServer[] };
  'stop-server': { value: number; result: unknown };
  'open-server': { value: number; result: void };
  models: { result: Record<string, unknown> };
  skills: { result: GuiSkill[] };
  'prompt-suggestions': { value: boolean; result: void };
  /** A queued message carries when the user wrote it (epoch ms), as in send. */
  steer: { value: string | { text: string; writtenAt?: number }; result: unknown };
  'set-permission-mode': { value: GuiPermissionMode; result: { permissionMode: GuiPermissionMode } };
  'pick-attachments': { result: GuiAttachment[] };
  'adopt-attachments': { value: { from: string; ids: string[] }; result: GuiAttachment[] };
  'paste-image': { result: GuiAttachment | null };
  /** A picture pasted or dropped without a file of its own (a screenshot on the clipboard, a browser's image), as base64. */
  'attach-image-data': { value: { name: string; data: string }; result: GuiAttachment };
  /** A picture dragged out of a web page that hands over only its address: main downloads it. */
  'attach-image-url': { value: string; result: GuiAttachment };
  'paste-text': { value: { text: string }; result: GuiAttachment };
  /** The workspace's files for `@`, relative to its folder. */
  'workspace-files': { result: { files: string[]; truncated: boolean } };
  /** The agent's own slash commands (Claude Code's built-in ones), beside Aya's. */
  'harness-commands': { result: GuiSkill[] };
  send: { value: { text: string; model?: string; effort?: string; plan?: boolean; attachmentIds?: string[]; /** When the user wrote it (epoch ms); 0 for an automatic message. */ writtenAt?: number }; result: unknown };
  'edit-from-here': { value: { phase: 'check' | 'apply'; target: GuiEditTarget; revertFiles?: boolean }; result: { files: GuiFileRevert } | { threadId: string; filesReverted: boolean } };
  interrupt: { result: unknown };
  'stop-subagent': { value: string; result: unknown };
  'list-subagents': { value: undefined; result: import('./gui-subagents').GuiSubagentList };
  'subagent-context': { value: string; result: import('./gui-subagents').GuiSubagentDetail | null };
  'message-subagent': { value: { id: string; text: string }; result: import('./gui-subagents').GuiSubagentMessageMode };
  'read-linked-file': { value: string; result: GuiFilePreview };
  image: { value: string; result: string };
  command: { value: { name: string; argument: string }; result: unknown };
  respond: { value: { id: string | number; value: GuiRespondValue }; result: unknown };
}
export type GuiAction = keyof GuiActions;
type Payload<A extends GuiAction> = 'value' extends keyof GuiActions[A] ? GuiActions[A]['value' & keyof GuiActions[A]] : undefined;
/** The arguments after the action: none, an optional payload or a required one. */
export type GuiArgs<A extends GuiAction> = 'value' extends keyof GuiActions[A] ? undefined extends Payload<A> ? [value?: Payload<A>] : [value: Payload<A>] : [];
export type GuiResult<A extends GuiAction> = GuiActions[A]['result'];
/** One pane's call, as the renderer makes it. */
export type GuiPaneInvoke = <A extends GuiAction>(action: A, ...value: GuiArgs<A>) => Promise<GuiResult<A>>;
export interface GuiBridge {
  invoke<A extends GuiAction>(id: string, action: A, ...value: GuiArgs<A>): Promise<GuiResult<A>>;
  onEvent(id: string, callback: (value: GuiEvent) => void): () => void;
  /** Runs `callback` when Aya is about to quit; the quit waits (bounded) for the promise, so the conversation is saved and resumes. */
  onQuitFlush(callback: () => Promise<unknown>): () => void;
}
/** A request whose payload has the shape its action takes; main narrows `value` by `action`. */
export type GuiRequest = { [A in GuiAction]: { action: A; value: Payload<A> } }[GuiAction];

export const GUI_ACTIONS: GuiAction[];
/** Throws a plain error for an action that does not exist or a payload of the wrong shape. */
export function guiRequest(action: unknown, value: unknown): GuiRequest;
