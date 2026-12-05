// The Automatic status row names Codex as reporting only when its notify program is set up (t-2 review F2).
import { test } from "node:test";
import assert from "node:assert/strict";
import { statusHookText } from "../dist-test/status-hook-text.js";

test("the Automatic status sentence names Codex only when its notify is configured", () => {
  const on = (codex) => statusHookText({ installed: true, scriptPath: "/s", settingsPath: "/c", codex: { configPath: "/x", ...codex } });
  assert.match(statusHookText(null), /^Off\./);
  assert.match(on({ configured: true, conflict: false }), /^On\. Claude Code and Codex/);
  assert.match(on({ configured: false, conflict: true }), /own notify, left untouched/);
  assert.equal(on({ configured: false, conflict: false }), "On for Claude Code. Codex is not set up.");
});
