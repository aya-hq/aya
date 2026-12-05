import {
  useEffect,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from "react";
import { applyPtyEvent, eventTouchesActivity } from "../pty-event-reducer";
import { ptyEventBus } from "../ptyEventBus";
import { markNoSession, markSpawned } from "../spawnSession";
import type { PtyEvent, TerminalState } from "../types";

interface Options {
  currentTerminalsRef: MutableRefObject<Record<string, TerminalState>>;
  lastActivityRef: MutableRefObject<Record<string, number>>;
  setTerminals: Dispatch<SetStateAction<Record<string, TerminalState>>>;
  onPtyEvent?: (event: PtyEvent) => void;
}

export function usePtyEventRouter({
  currentTerminalsRef,
  lastActivityRef,
  setTerminals,
  onPtyEvent,
}: Options): void {
  useEffect(() => {
    // The state as this router last left it: the committed one, plus the events applied since it rendered. Checking
    // an event against the committed state alone dropped the second of two quick events (remote control on, off).
    let committed = currentTerminalsRef.current;
    let latest = committed;
    // Through the shared bus (single ipcRenderer listener for the whole app);
    // the router needs every event, so it registers as the "any" consumer.
    return ptyEventBus.onAny((event) => {
      onPtyEvent?.(event);
      if (eventTouchesActivity(event)) {
        lastActivityRef.current[event.ptyId] = Date.now();
      }
      if (event.type === "disconnected" || event.type === "recovered") markSpawned(event.ptyId);
      if (event.type === "no-session") {
        // Remember the deliberate stopped state: a later re-mount of this tab
        // must attach-only again (and stay stopped) instead of silently
        // respawning on a project switch. Cleared by forgetSpawn on an
        // explicit restart. Set.add is idempotent; a stale id is harmless.
        markNoSession(event.ptyId);
      }
      if (currentTerminalsRef.current !== committed) latest = committed = currentTerminalsRef.current;
      // Mark a CONFIRMED live session only on genuine live output, so a later
      // re-mount attaches (and surfaces "stopped" if the process is gone).
      // Skip when the terminal: is spawn-failed (the synthetic failure banner
      // is also a data event but no PTY exists), has already exited (a
      // straggler chunk after a kill must not re-mark), or is gone (closed).
      const t = latest[event.ptyId];
      if (event.type === "data" && t && !t.spawnFailure && t.exitCode === null) markSpawned(event.ptyId);
      const next = applyPtyEvent(latest, event);
      if (next === latest) return;
      latest = next;
      setTerminals((prev) => applyPtyEvent(prev, event));
    });
  }, [currentTerminalsRef, lastActivityRef, onPtyEvent, setTerminals]);
}
