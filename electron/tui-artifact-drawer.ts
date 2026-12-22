// The isolated frame of an HTML artifact in a terminal pane's drawer. The document belongs to the window that asked for
// it (windows.ts lets a window frame only its own), and goes with it.
import type { WebContents } from "electron";
import type { GuiArtifact } from "../shared/codex-gui";
import { clearWidgetDocuments, widgetDocument } from "./gui-artifact-documents";

const owners = new Set<string>();

export function drawerWidgetUrl(artifact: Extract<GuiArtifact, { kind: "html" }>, contents: WebContents): string {
  const owner = `${contents.id}:tui-artifacts`;
  if (!owners.has(owner)) {
    owners.add(owner);
    contents.once("destroyed", () => { owners.delete(owner); clearWidgetDocuments(owner); });
  }
  return widgetDocument(owner, artifact.html, artifact.media);
}
