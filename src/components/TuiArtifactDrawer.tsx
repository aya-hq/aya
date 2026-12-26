// A terminal pane's artifacts beside the terminal: the Conversation view's drawer (ArtifactPanel) over what the
// project's agents presented with `aya present`. Contents are read when an artifact is shown.
import { useCallback, useMemo, useState } from "react";
import type { DeferredGuiArtifact } from "../../shared/codex-gui";
import { useTuiArtifacts } from "../hooks/useTuiArtifacts";
import { closeArtifactDrawer, markArtifactSeen, openArtifactDrawer, useArtifactDrawer, useUnseenArtifacts } from "../hooks/useArtifactDrawer";
import { ArtifactPanel } from "./ArtifactPanel";

interface Props {
  terminalId: string;
  projectSlug: string;
  /** The pane is on screen; an artifact counts as seen only then. */
  visible: boolean;
  /** The user closed it from inside: the terminal takes the keyboard back. */
  onClosed: () => void;
}

export function TuiArtifactDrawer(props: Props) {
  return useArtifactDrawer(props.terminalId).open ? <OpenDrawer {...props} /> : null;
}

function OpenDrawer({ terminalId, projectSlug, visible, onClosed }: Props) {
  const { selected } = useArtifactDrawer(terminalId);
  const summaries = useTuiArtifacts(terminalId, projectSlug);
  const unseen = useUnseenArtifacts();
  const [notice, setNotice] = useState("");
  const artifacts = useMemo(() => (summaries ?? []).map(({ id, kind, title, revision }): DeferredGuiArtifact =>
    ({ id, kind, title, revision, deferred: true, $ayaArtifact: id })), [summaries]);
  const seenRevisions = useMemo(() => Object.fromEntries(artifacts.map((a) => [a.id, unseen.has(a.id) ? 0 : a.revision ?? 1])), [artifacts, unseen]);
  const load = useCallback((id: string) => window.aya.tuiArtifactContent(terminalId, id), [terminalId]);
  const preview = useCallback((id: string) => window.aya.tuiArtifactPreview(terminalId, id), [terminalId]);
  const search = useCallback((query: string) => window.aya.searchTuiArtifacts(terminalId, query), [terminalId]);
  const select = useCallback((id: string) => { setNotice(""); openArtifactDrawer(terminalId, id); }, [terminalId]);
  // There is no composer to put a widget's suggestion in: the user pastes it into the agent themselves.
  const suggest = useCallback((text: string) => {
    window.aya.writeClipboard(text).then(() => setNotice("Copied. Paste it into the terminal when you are ready."), () => setNotice("Could not copy to the clipboard."));
  }, []);
  const close = () => { closeArtifactDrawer(terminalId); onClosed(); };
  if (!summaries) return null;
  return (
    <div className="aya-terminal-artifacts" onKeyDown={(e) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.preventDefault(); e.stopPropagation(); close();
    }}>
      <ArtifactPanel artifacts={artifacts} selected={selected} history={{}} seenRevisions={seenRevisions} visible={visible}
        onViewed={markArtifactSeen} onPreview={preview} onLoad={load} onSearch={search} onSelect={select} onSuggest={suggest}
        onSave={(id) => window.aya.saveTuiArtifact(terminalId, id)}
        onOpen={(id) => window.aya.openTuiArtifact(terminalId, id)}
        onBrowser={(id) => window.aya.openTuiArtifactInBrowser(terminalId, id)}
        terminal={{ onClose: close, notice }} />
    </div>
  );
}
