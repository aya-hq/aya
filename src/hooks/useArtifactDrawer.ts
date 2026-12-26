// The artifact drawer of each terminal pane: whether it is open, on which artifact, and which artifacts the user has not
// seen yet. Kept outside the panes, so a request for a pane that is not mounted or not shown waits for it.
import { useSyncExternalStore } from "react";
import type { TuiArtifactShow, TuiArtifactsChange } from "../types";

export interface ArtifactDrawerState { open: boolean; selected: string }

const CLOSED: ArtifactDrawerState = { open: false, selected: "" };
const drawers = new Map<string, ArtifactDrawerState>();
/** Artifact id to the revision still unseen. The library is the project's, so seeing one in any pane counts. */
let unseen: ReadonlyMap<string, number> = new Map();
const listeners = new Set<() => void>();

const changed = () => { for (const listener of [...listeners]) listener(); };
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

export const artifactDrawer = (terminalId: string): ArtifactDrawerState => drawers.get(terminalId) ?? CLOSED;
export const unseenArtifacts = (): ReadonlyMap<string, number> => unseen;

export function openArtifactDrawer(terminalId: string, selected: string): void {
  drawers.set(terminalId, { open: true, selected });
  changed();
}

/** Keeps the selection, so the drawer opens again where it was. */
export function closeArtifactDrawer(terminalId: string): void {
  drawers.set(terminalId, { ...artifactDrawer(terminalId), open: false });
  changed();
}

export function noteArtifactChange({ artifact, removed = [] }: Pick<TuiArtifactsChange, "artifact" | "removed">): void {
  const next = new Map(unseen);
  next.set(artifact.id, artifact.revision);
  for (const id of removed) next.delete(id);
  unseen = next;
  changed();
}

export function markArtifactSeen(id: string, revision: number): void {
  const waiting = unseen.get(id);
  if (waiting === undefined || revision < waiting) return;
  const next = new Map(unseen);
  next.delete(id);
  unseen = next;
  changed();
}

/** One subscription for the whole window. */
export function listenForArtifacts(api: { onTuiArtifactShow(handler: (request: TuiArtifactShow) => void): () => void; onTuiArtifactsChange(handler: (change: TuiArtifactsChange) => void): () => void }): () => void {
  const offShow = api.onTuiArtifactShow(({ terminalId, artifactId }) => openArtifactDrawer(terminalId, artifactId));
  const offChange = api.onTuiArtifactsChange(noteArtifactChange);
  return () => { offShow(); offChange(); };
}

export const useArtifactDrawer = (terminalId: string): ArtifactDrawerState => useSyncExternalStore(subscribe, () => artifactDrawer(terminalId));
export const useUnseenArtifacts = (): ReadonlyMap<string, number> => useSyncExternalStore(subscribe, unseenArtifacts);
