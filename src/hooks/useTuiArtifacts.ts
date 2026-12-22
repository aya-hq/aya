import { useEffect, useState } from "react";
import type { TuiArtifactSummary } from "../types";

/** The list without artifacts the store dropped (it keeps a limited number across all panes). */
export function withoutArtifacts(list: TuiArtifactSummary[], removed: readonly string[]): TuiArtifactSummary[] {
  return list.some((a) => removed.includes(a.id)) ? list.filter((a) => !removed.includes(a.id)) : list;
}

/** Newest first, one row per artifact; an update replaces its row and moves it to the top. */
export function withArtifact(list: TuiArtifactSummary[], artifact: TuiArtifactSummary): TuiArtifactSummary[] {
  return [artifact, ...list.filter((a) => a.id !== artifact.id)];
}

/** The artifacts a terminal pane can show (its project's), newest first; null until they are read. */
export function useTuiArtifacts(terminalId: string, projectSlug: string): TuiArtifactSummary[] | null {
  const [artifacts, setArtifacts] = useState<TuiArtifactSummary[] | null>(null);
  useEffect(() => {
    let live = true;
    setArtifacts(null);
    // What changes while the list is being read is newer than what the read returns.
    let early: TuiArtifactSummary[] = [];
    const dropped: string[] = [];
    const off = window.aya.onTuiArtifactsChange((change) => {
      const removed = change.removed ?? [];
      const ours = change.projectSlug ? change.projectSlug === projectSlug : change.terminalId === terminalId;
      const apply = (list: TuiArtifactSummary[]) => withoutArtifacts(ours ? withArtifact(list, change.artifact) : list, removed);
      early = apply(early);
      dropped.push(...removed);
      setArtifacts((old) => old && apply(old));
    });
    void window.aya.tuiArtifacts(terminalId, projectSlug).catch(() => []).then((list) => {
      if (live) setArtifacts(early.reduceRight(withArtifact, withoutArtifacts(list, dropped)));
    });
    return () => { live = false; off(); };
  }, [terminalId, projectSlug]);
  return artifacts;
}
