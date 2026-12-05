import type { StatusHookStatus } from "../shared/ipc-types";

/** The Automatic status row's sentence: Codex is named as reporting only when its notify program is set up. */
export function statusHookText(status: StatusHookStatus | null): string {
  if (!status?.installed) return "Off. Claude Code + Codex report each pane's status automatically.";
  if (status.codex?.configured) return "On. Claude Code and Codex report their turn state into each pane.";
  return status.codex?.conflict ? "On for Claude Code (waiting / active / done). Codex has its own notify, left untouched." : "On for Claude Code. Codex is not set up.";
}
