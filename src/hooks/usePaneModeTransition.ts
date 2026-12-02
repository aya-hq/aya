import { useSyncExternalStore } from "react";
import { paneModeSnapshot, paneModeState, subscribePaneMode, type PaneModeState } from "../pane-mode-transition";

export function usePaneModeTransition(id: string): PaneModeState {
  return useSyncExternalStore(subscribePaneMode, () => paneModeState(id));
}

/** Every pane with a switch running, for the veils. */
export function usePaneModeTransitions(): ReadonlyMap<string, PaneModeState> {
  return useSyncExternalStore(subscribePaneMode, paneModeSnapshot);
}
