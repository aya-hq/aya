import { type StatusHookStatus } from "../../types";

const STATUS_HOOK_TOOLS = ["Claude Code", "Codex"];

/** The tools Automatic status is on for, read from both: a failed Disable can leave one of them on. */
export const statusHookOnFor = (status: StatusHookStatus | null): string[] =>
  STATUS_HOOK_TOOLS.filter((tool) => (tool === "Codex" ? status?.codex?.configured : status?.installed));

/** The Automatic status row's sentence. */
export function statusHookHint(status: StatusHookStatus | null): string {
  const onFor = statusHookOnFor(status);
  if (onFor.length === 0) return "Off. Claude Code and Codex do not report their status into panes.";
  if (onFor.length === STATUS_HOOK_TOOLS.length) return "On. Claude Code and Codex report their turn state into each pane.";
  if (status?.codex?.conflict) return "On for Claude Code (waiting / active / done). Codex has its own notify, left untouched.";
  return `Partly on. ${onFor[0]} reports its status into each pane; ${STATUS_HOOK_TOOLS.find((tool) => !onFor.includes(tool))} does not.`;
}

/** Said at the toggle after a failed Disable, from the state read after it. A tool stays on only when its settings
 *  could not be changed (a hook script Aya could not delete leaves nothing pointing at it), so only then is a cause
 *  named. */
export function statusHookDisableFailed(status: StatusHookStatus): string {
  const names = statusHookOnFor(status).join(" and ");
  return names
    ? `Automatic status is still on for ${names}: Aya could not change the ${names} settings. Make sure Aya is allowed to change them, then press Disable again.`
    : "Automatic status is off, but Aya could not remove all of its status hooks.";
}
