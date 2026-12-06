// The Automatic status Disable over IPC (electron/ipc/usage-ipc.ts): Settings reads the hook state again after a
// failed Disable, so the failure must not reach it while the other tool's uninstall is still running.

import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isolateHome } from "./helpers/isolate-home.mjs";

const root = mkdtempSync(join(tmpdir(), "aya-status-hook-ipc-"));
isolateHome(root);
const claudeDir = join(root, "claude");
mkdirSync(claudeDir, { recursive: true });
process.env.AYA_CLAUDE_SETTINGS = join(claudeDir, "settings.json");

const { registerUsageIpc } = await import("../dist-electron/ipc/usage-ipc.js");
const { statusCodexHookStatus } = await import("../dist-electron/status-hook-codex.js");
const { statusHookStatus } = await import("../dist-electron/status-hook.js");

const handlers = {};
registerUsageIpc({ handle: (channel, fn) => (handlers[channel] = fn) });

const codexHome = join(root, "home", ".codex");

test.after(() => {
  chmodSync(claudeDir, 0o755);
  chmodSync(codexHome, 0o755);
  rmSync(root, { recursive: true, force: true });
});

test("a Disable that cannot rewrite Claude Code's settings fails only once Codex's notify is removed", async () => {
  const on = await handlers["status-hook:install"]();
  assert.equal(on.installed, true);
  assert.equal(on.codex.configured, true);
  chmodSync(claudeDir, 0o555);
  await assert.rejects(handlers["status-hook:uninstall"]());
  assert.equal((await statusCodexHookStatus()).configured, false, "Codex is off when the failure is reported");
});

test("a Disable that cannot rewrite Codex's settings fails only once Claude Code's hooks are removed", async () => {
  chmodSync(claudeDir, 0o755);
  await handlers["status-hook:install"]();
  chmodSync(codexHome, 0o555);
  await assert.rejects(handlers["status-hook:uninstall"]());
  assert.equal((await statusHookStatus()).installed, false, "Claude Code is off when the failure is reported");
});
