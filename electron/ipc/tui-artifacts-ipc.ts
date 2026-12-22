// A project's `aya present` artifacts (tui-artifacts.ts) for a terminal pane: its header counts them, its drawer lists,
// shows, saves and searches them. The windows are told when one arrives or changes. Pure of Electron: main passes that in.

import type { IpcMain, WebContents } from "electron";
import { artifactSearchText, normalizeArtifactSearch } from "../../shared/gui-artifact-search.cjs";
import type { GuiArtifact } from "../../shared/codex-gui";
import type { TuiArtifactsChange } from "../../shared/ipc-types";
import { summarizeArtifact, type TuiArtifactStore } from "../tui-artifacts";
import { requireString } from "../validation";

const MAX_SEARCH_LENGTH = 1000;

export interface TuiArtifactsIpcDeps {
  ipcMain: Pick<IpcMain, "handle">;
  store: TuiArtifactStore;
  /** Shows the artifact in a window of its own. */
  openWindow: (artifact: GuiArtifact) => void;
  openBrowser: (artifact: GuiArtifact) => Promise<void>;
  save: (artifact: GuiArtifact, contents: WebContents) => Promise<unknown>;
  /** The address of an HTML artifact's isolated frame, for that window only. */
  previewUrl: (artifact: Extract<GuiArtifact, { kind: "html" }>, contents: WebContents) => string;
  /** The window is about to show an artifact's content. */
  onContent?: (contents: WebContents) => void;
  /** Sends the change to every Aya window. */
  broadcast: (change: TuiArtifactsChange) => void;
}

export function registerTuiArtifactsIpc({ ipcMain, store, openWindow, openBrowser, save, previewUrl, onContent, broadcast }: TuiArtifactsIpcDeps): void {
  store.onChange((terminalId, item, { updated, opened, removed }) => {
    if (terminalId || removed.length) broadcast({ terminalId: terminalId ?? "", ...(item.projectSlug ? {projectSlug: item.projectSlug} : {}), artifact: summarizeArtifact(item), updated, opened, ...(removed.length ? { removed } : {}) });
  });
  /** Handles a request about one artifact, refused when it is not one the pane can see. */
  const onArtifact = (run: (artifact: GuiArtifact, contents: WebContents) => unknown) =>
    async (event: { sender: WebContents }, rawPtyId: unknown, rawId: unknown) => {
      const ptyId = requireString(rawPtyId, "tui-artifacts.ptyId");
      const id = requireString(rawId, "tui-artifacts.id");
      const item = (await store.forPane(ptyId)).find(entry => entry.artifact.id === id);
      if (!item) throw new Error(`This pane has no artifact "${id}"`);
      return run(item.artifact, event.sender);
    };
  ipcMain.handle("tui-artifacts:list", async (_e, rawPtyId: unknown, rawProjectSlug: unknown) => {
    const ptyId = requireString(rawPtyId, "tui-artifacts:list.ptyId");
    store.placePane(ptyId, requireString(rawProjectSlug, "tui-artifacts:list.projectSlug"));
    return (await store.forPane(ptyId)).map(summarizeArtifact);
  });
  ipcMain.handle("tui-artifacts:search", async (_e, rawPtyId: unknown, rawQuery: unknown) => {
    const ptyId = requireString(rawPtyId, "tui-artifacts:search.ptyId");
    const tokens = normalizeArtifactSearch(String(rawQuery ?? "").slice(0, MAX_SEARCH_LENGTH)).trim().split(/\s+/).filter(Boolean);
    if (!tokens.length) return [];
    return (await store.forPane(ptyId)).filter(({ artifact }) => {
      const text = artifactSearchText(artifact);
      return tokens.every((token) => text.includes(token));
    }).map(({ artifact }) => artifact.id);
  });
  ipcMain.handle("tui-artifacts:content", onArtifact((artifact, contents) => { onContent?.(contents); return artifact; }));
  ipcMain.handle("tui-artifacts:preview", onArtifact((artifact, contents) => {
    if (artifact.kind !== "html") throw new Error("This artifact has no widget preview");
    return previewUrl(artifact, contents);
  }));
  ipcMain.handle("tui-artifacts:open", onArtifact((artifact) => openWindow(artifact)));
  ipcMain.handle("tui-artifacts:open-browser", onArtifact((artifact) => openBrowser(artifact)));
  ipcMain.handle("tui-artifacts:save", onArtifact((artifact, contents) => save(artifact, contents)));
}
