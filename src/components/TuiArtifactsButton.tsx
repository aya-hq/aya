// The header button of a terminal pane's artifacts (electron/tui-artifacts.ts): the Conversation view's icon and count.
// It opens and closes the pane's drawer (TuiArtifactDrawer), and is coloured while an artifact is unseen.
import { useTuiArtifacts } from "../hooks/useTuiArtifacts";
import { artifactDrawer, closeArtifactDrawer, openArtifactDrawer, useArtifactDrawer, useUnseenArtifacts } from "../hooks/useArtifactDrawer";

export function TuiArtifactsButton({ terminalId, projectSlug }: { terminalId: string; projectSlug: string }) {
  const artifacts = useTuiArtifacts(terminalId, projectSlug) ?? [];
  const { open } = useArtifactDrawer(terminalId);
  const unseen = useUnseenArtifacts();
  const fresh = artifacts.filter((a) => unseen.has(a.id));
  const toggle = () => {
    if (open) closeArtifactDrawer(terminalId);
    else openArtifactDrawer(terminalId, fresh[0]?.id ?? artifactDrawer(terminalId).selected);
  };
  return (
    <button type="button" className="aya-gui-icon-button aya-gui-artifact-button aya-tui-artifacts-button"
      data-unseen={fresh.length > 0 || undefined} aria-label={`Artifacts (${artifacts.length})${fresh.length ? `, ${fresh.length} new` : ""}`} aria-expanded={open}
      title={fresh.length ? `${fresh.length} new artifact${fresh.length === 1 ? "" : "s"} from aya present` : "Project artifacts"}
      onClick={toggle}>
      <span className="aya-gui-icon" aria-hidden="true">deployed_code</span>{artifacts.length > 0 && <b aria-hidden="true">{artifacts.length}</b>}
    </button>
  );
}
