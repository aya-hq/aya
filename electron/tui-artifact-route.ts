// Where an artifact an agent presents (aya present, aya artifact open) shows: in the drawer of the pane it came from, or
// in a window of its own when no Aya window has that pane.
import type { GuiArtifact } from "../shared/codex-gui";
import type { TuiArtifactShow } from "../shared/ipc-types";

export type ArtifactPlace = "drawer" | "window";

interface ArtifactWindow {
  isDestroyed(): boolean;
  webContents: { isLoading(): boolean; send(channel: "tui-artifacts:show", request: TuiArtifactShow): void };
}

export interface ArtifactRouteDeps {
  projectOf: (terminalId: string) => Promise<string | undefined>;
  /** The windows that show the project. */
  windowsOf: (projectSlug: string) => ArtifactWindow[];
  /** Opens it in the pane's Conversation; false when the pane is not one. */
  openInConversation: (terminalId: string, artifactId: string) => boolean;
  openWindow: (artifact: GuiArtifact) => void;
}

export async function routeArtifact(artifact: GuiArtifact, terminalId: string | undefined, deps: ArtifactRouteDeps): Promise<ArtifactPlace> {
  if (terminalId) {
    if (deps.openInConversation(terminalId, artifact.id)) return "drawer";
    const slug = await deps.projectOf(terminalId);
    // A window still loading does not listen yet, so the request would be lost.
    const windows = slug ? deps.windowsOf(slug).filter((win) => !win.isDestroyed() && !win.webContents.isLoading()) : [];
    for (const win of windows) win.webContents.send("tui-artifacts:show", { terminalId, artifactId: artifact.id });
    if (windows.length) return "drawer";
  }
  deps.openWindow(artifact);
  return "window";
}
