// React bindings of the pane mode switch store (src/pane-mode-transition.ts), which stays pure logic for the tests.
import { useSyncExternalStore } from "react";
import { paneModeSnapshot, paneModeState, subscribePaneModes, type PaneModeState } from "../pane-mode-transition";

export const usePaneModeTransition = (id: string): PaneModeState => useSyncExternalStore(subscribePaneModes, () => paneModeState(id));
export const usePaneModeTransitions = () => useSyncExternalStore(subscribePaneModes, paneModeSnapshot);
