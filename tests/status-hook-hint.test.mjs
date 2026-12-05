// The Automatic status row in Settings: its sentence and the alert after a failed Disable, from the state of both
// tools (src/components/settings/status-hook-hint.ts).

import { test } from "node:test";
import assert from "node:assert/strict";

const { statusHookHint, statusHookDisableFailed } = await import("../dist-test/components/settings/status-hook-hint.js");

const status = (installed, codex = {}) => ({ installed, scriptPath: "", settingsPath: "", codex: { configured: false, conflict: false, configPath: "", ...codex } });

const ROWS = {
  "both on": [status(true, { configured: true }), "On. Claude Code and Codex report their turn state into each pane.", "still on for Claude Code and Codex: Aya could not change the Claude Code and Codex settings"],
  "Claude Code on, Codex has its own notify": [status(true, { conflict: true }), "On for Claude Code (waiting / active / done). Codex has its own notify, left untouched.", "still on for Claude Code: Aya could not change the Claude Code settings"],
  "only Claude Code on": [status(true), "Partly on. Claude Code reports its status into each pane; Codex does not.", "still on for Claude Code: Aya could not change the Claude Code settings"],
  "only Codex on": [status(false, { configured: true }), "Partly on. Codex reports its status into each pane; Claude Code does not.", "still on for Codex: Aya could not change the Codex settings"],
  "both off": [status(false), "Off. Claude Code + Codex report each pane's status automatically.", "Automatic status is off, but Aya could not remove all of its status hooks."],
};

for (const [name, [state, hint, failed]] of Object.entries(ROWS)) {
  test(`Automatic status | ${name} -> the row and the alert after a failed Disable say so`, () => {
    assert.equal(statusHookHint(state), hint);
    assert.ok(statusHookDisableFailed(state).includes(failed), statusHookDisableFailed(state));
  });
}

test("Automatic status | not read yet -> Off", () => {
  assert.equal(statusHookHint(null), ROWS["both off"][1]);
});
