// Install, startup migration and uninstall of the status hook against a temp
// settings file and a temp HOME, so nothing can reach the real ~/.claude.

import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { isolateHome } from "./helpers/isolate-home.mjs";

const root = mkdtempSync(join(tmpdir(), "aya-status-hook-test-"));
const settingsPath = join(root, "settings.json");
isolateHome(root);
process.env.AYA_CLAUDE_SETTINGS = settingsPath;

const { installStatusHook, migrateStatusHookCommand, statusHookStatus, uninstallStatusHook, STATUS_HOOK_EVENTS, STATUS_HOOK_SCRIPT_FILE } =
  await import("../dist-electron/status-hook.js");

const quoted = `'${STATUS_HOOK_SCRIPT_FILE}'`;
const other = { hooks: [{ type: "command", command: "/existing.sh" }] };
const read = () => JSON.parse(readFileSync(settingsPath, "utf8"));
const commands = (s, event) => (s.hooks?.[event] ?? []).flatMap((e) => e.hooks.map((h) => h.command));

function seedQuoted() {
  const hooks = Object.fromEntries(STATUS_HOOK_EVENTS.map((e) => [e, [{ hooks: [{ type: "command", command: quoted }] }]]));
  hooks.Stop.unshift(other);
  writeFileSync(settingsPath, JSON.stringify({ env: { FOO: "1" }, hooks }));
}

test.after(() => rmSync(root, { recursive: true, force: true }));

test("startup migration swaps the quoted command for the bare path and keeps other hooks", async () => {
  seedQuoted();
  await migrateStatusHookCommand();
  const s = read();
  for (const event of STATUS_HOOK_EVENTS) assert.deepEqual(commands(s, event).filter((c) => c !== "/existing.sh"), [STATUS_HOOK_SCRIPT_FILE], event);
  assert.equal(s.env.FOO, "1");
  assert.equal(commands(s, "Stop")[0], "/existing.sh");
});

test("startup migration never installs the hook", async () => {
  writeFileSync(settingsPath, JSON.stringify({ hooks: { Stop: [other] } }));
  await migrateStatusHookCommand();
  assert.deepEqual(read(), { hooks: { Stop: [other] } });
});

test("install over a quoted entry leaves one command per event", async () => {
  seedQuoted();
  await installStatusHook();
  for (const event of STATUS_HOOK_EVENTS) {
    assert.deepEqual(commands(read(), event).filter((c) => c !== "/existing.sh"), [STATUS_HOOK_SCRIPT_FILE], event);
  }
});

test("uninstall removes both the bare and the quoted command", async () => {
  seedQuoted();
  await installStatusHook();
  const s = read();
  // Notification is no status event; an install from before may still carry ours there.
  (s.hooks.Notification ??= []).push({ hooks: [{ type: "command", command: quoted }] });
  writeFileSync(settingsPath, JSON.stringify(s));
  await uninstallStatusHook();
  assert.deepEqual(read(), { env: { FOO: "1" }, hooks: { Stop: [other] } });
});

test("an uninstall racing the startup migration stays uninstalled", async () => {
  for (let i = 0; i < 20; i++) {
    seedQuoted();
    await Promise.all([migrateStatusHookCommand(), uninstallStatusHook()]);
    assert.deepEqual(read(), { env: { FOO: "1" }, hooks: { Stop: [other] } }, `run ${i}`);
  }
});

test("a quoted install not yet migrated still reads as installed", async () => {
  seedQuoted();
  mkdirSync(dirname(STATUS_HOOK_SCRIPT_FILE), { recursive: true });
  writeFileSync(STATUS_HOOK_SCRIPT_FILE, "#!/bin/sh\n");
  assert.equal((await statusHookStatus()).installed, true);
});

test("a settings file that cannot be written does not fail the startup migration", async () => {
  seedQuoted();
  chmodSync(root, 0o500);
  try {
    await migrateStatusHookCommand();
  } finally {
    chmodSync(root, 0o700);
  }
});

test("an install that cannot write the script leaves the settings without it", async () => {
  writeFileSync(settingsPath, JSON.stringify({ hooks: { Stop: [other] } }));
  rmSync(STATUS_HOOK_SCRIPT_FILE, { force: true });
  chmodSync(dirname(STATUS_HOOK_SCRIPT_FILE), 0o500);
  try {
    await assert.rejects(installStatusHook());
  } finally {
    chmodSync(dirname(STATUS_HOOK_SCRIPT_FILE), 0o700);
  }
  assert.deepEqual(read(), { hooks: { Stop: [other] } });
});

test("an uninstall that cannot rewrite one of two config dirs fails and keeps the script that dir points at", async () => {
  const [a, b] = [join(root, "claude-a"), join(root, "claude-b")];
  const preset = (configDir) => ({ id: configDir, name: "c", icon: "", color: "", command: "claude", agent: "claude", configDir });
  mkdirSync(process.env.AYA_HOME, { recursive: true });
  writeFileSync(join(process.env.AYA_HOME, "presets.json"), JSON.stringify({ presets: [preset(a), preset(b)] }));
  delete process.env.AYA_CLAUDE_SETTINGS;
  try {
    await installStatusHook();
    chmodSync(b, 0o500);
    await assert.rejects(uninstallStatusHook());
    assert.deepEqual(commands(JSON.parse(readFileSync(join(a, "settings.json"), "utf8")), "Stop"), []);
    assert.deepEqual(commands(JSON.parse(readFileSync(join(b, "settings.json"), "utf8")), "Stop"), [STATUS_HOOK_SCRIPT_FILE]);
    assert.match(readFileSync(STATUS_HOOK_SCRIPT_FILE, "utf8"), /aya status/);
  } finally {
    chmodSync(b, 0o700);
    process.env.AYA_CLAUDE_SETTINGS = settingsPath;
  }
});
