import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, readFile, rm, symlink, readdir, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { parse } from "smol-toml";
import { exportRemoteProfile, validateRemoteProfile, RemoteProfileStore } from "../dist-electron/remote-profiles.js";

async function fixture(t, agent = "claude", config = {}) {
  const root = await mkdtemp(join(tmpdir(), "aya-profile-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const source = join(root, "source");
  const remote = join(root, "remote");
  const home = join(root, "home");
  await mkdir(source);
  const preset = { id: "work", name: "Work", icon: "*", color: "orange", agent, command: agent, configDir: source };
  const file = agent === "claude" ? "settings.json" : "config.toml";
  await writeFile(join(source, file), typeof config === "string" ? config : JSON.stringify(config));
  return { root, source, remote, home, preset, file, export: () => exportRemoteProfile(preset, home) };
}

test("Claude export keeps instructions and skills, excludes credentials, hooks and mutable state", async t => {
  const f = await fixture(t, "claude", { model: "my-model", permissions: { deny: ["Bash(sudo:*)"] }, env: { ANTHROPIC_API_KEY: "secret-value" }, hooks: { SessionStart: [] }, statusLine: { command: "local-only" } });
  await mkdir(join(f.source, "skills", "review"), { recursive: true });
  await writeFile(join(f.source, "skills", "review", "SKILL.md"), "Review instructions");
  await writeFile(join(f.source, "CLAUDE.md"), "My rules");
  await writeFile(join(f.source, ".credentials.json"), "secret-login");
  await writeFile(join(f.source, "history.jsonl"), "private-history");
  const b = await f.export();
  assert.deepEqual(b.files.map(f => f.path), ["settings.json", "CLAUDE.md", "skills/review/SKILL.md"]);
  const settings = JSON.parse(b.files[0].content);
  assert.equal(settings.model, "my-model");
  assert.deepEqual(settings.permissions, { deny: ["Bash(sudo:*)"] });
  assert.equal(settings.env, undefined);
  assert.equal(settings.hooks, undefined);
  assert.doesNotMatch(JSON.stringify(b), /secret-value|secret-login|private-history|local-only/);
  assert.equal(validateRemoteProfile(b), b);
  assert.equal((await f.export()).revision, b.revision, "unchanged source exports the same revision");
});

test("Codex TOML is parsed structurally; trust, credentials, local services and MCP stay out", async t => {
  const f = await fixture(t, "codex", `model = "my-model"\nnotify = ["/usr/bin/notify"]\n[projects."/home/source/repo"]\ntrust_level = "trusted"\n[mcp_servers.local]\nurl = "http://localhost:9999"\n[model_providers.work]\nname = "Work"\nbase_url = "https://llm.example/v1"\napi_key = "dont-copy"\n`);
  const b = await f.export();
  const settings = parse(b.files[0].content);
  assert.equal(settings.model, "my-model");
  assert.equal(settings.cli_auth_credentials_store, "file");
  assert.equal(settings.projects, undefined);
  assert.equal(settings.mcp_servers, undefined);
  assert.equal(settings.notify, undefined);
  assert.equal(settings.model_providers.work.base_url, "https://llm.example/v1");
  assert.doesNotMatch(JSON.stringify(b), /dont-copy/);
});

test("sync preserves active revision, native session history and login; new revision has its own scope", async t => {
  const f = await fixture(t, "claude", { model: "first" });
  const store = new RemoteProfileStore(f.remote);
  const original = await f.export();
  const [preset] = await store.sync([original]);
  const [one, two] = await Promise.all([store.prepare(preset.id, "one"), store.prepare(preset.id, "two")]);
  assert.equal(one.configDir, two.configDir, "login is shared by panes on the same config revision");
  await writeFile(join(one.configDir, ".credentials.json"), "remote-login");
  await writeFile(join(one.configDir, "history.jsonl"), "remote-history");
  await store.sync([original]);
  assert.equal(await readFile(join(one.configDir, ".credentials.json"), "utf8"), "remote-login");
  await writeFile(join(f.source, f.file), JSON.stringify({ model: "second" }));
  const next = await f.export();
  await store.sync([next]);
  const three = await store.prepare(preset.id, "three");
  assert.notEqual(three.configDir, one.configDir);
  assert.equal(JSON.parse(await readFile(join(one.configDir, "settings.json"), "utf8")).model, "first");
  assert.equal(JSON.parse(await readFile(join(three.configDir, "settings.json"), "utf8")).model, "second");
  assert.equal(await readFile(join(one.configDir, "history.jsonl"), "utf8"), "remote-history");
  assert.equal((await stat(three.configDir)).mode & 0o777, 0o700);
  assert.match(one.command, /CLAUDE_CONFIG_DIR=.*env -u ANTHROPIC_API_KEY/);
  assert.deepEqual(JSON.parse(await readFile(join(f.source, f.file), "utf8")), { model: "second" });
});

test("tampering, path traversal and unsupported state cannot replace a working profile", async t => {
  const f = await fixture(t);
  const store = new RemoteProfileStore(f.remote);
  const b = await f.export();
  await store.sync([b]);
  const previous = await readFile(join(f.remote, "profiles.json"), "utf8");
  for (const name of ["../escape", "/tmp/escape", "skills/../../escape", "skills\\escape", ".credentials.json", "skills/.env"]) {
    const bad = structuredClone(b);
    bad.files.push({ path: name, content: "attack", executable: false });
    bad.revision = createHash("sha256").update(JSON.stringify({ agent: bad.agent, preset: bad.preset, files: bad.files })).digest("hex");
    await assert.rejects(store.sync([bad]), /Invalid remote profile file|unsupported state/);
  }
  const bad = structuredClone(b); bad.files[0].content = "changed";
  await assert.rejects(store.sync([bad]), /checksum/);
  assert.equal(await readFile(join(f.remote, "profiles.json"), "utf8"), previous);
  assert.equal((await readdir(join(f.remote, "profiles"))).some(f => f.startsWith(".sync")), false);
});

test("symlinked skills are reported without following them outside the profile", async t => {
  const f = await fixture(t);
  const outside = join(f.root, "outside");
  await mkdir(outside);
  await writeFile(join(outside, "SKILL.md"), "must-not-copy");
  await mkdir(join(f.source, "skills"));
  await symlink(outside, join(f.source, "skills", "outside"));
  const b = await f.export();
  assert.doesNotMatch(JSON.stringify(b.files), /must-not-copy/);
  assert.match(b.warnings.join("\n"), /symbolic link/);
});

test("inline profile dirs work; local-path, unsafe and session-resume commands require a portable preset", async t => {
  const f = await fixture(t);
  f.preset.command = `CLAUDE_CONFIG_DIR='${f.source}' claude --model 'my-model'`;
  f.preset.configDir = undefined;
  assert.equal((await f.export()).preset.command, "claude '--model' 'my-model'");
  for (const command of ["claude --resume old-id", "claude --dangerously-skip-permissions", "claude --settings /Users/me/settings.json", "claude; echo no", "ssh box claude"]) {
    await assert.rejects(exportRemoteProfile({ ...f.preset, command }, f.home), /cannot be synchronized|direct claude/);
  }
});

test("malformed settings and oversized assets fail without silently reverting to defaults", async t => {
  const f = await fixture(t);
  await writeFile(join(f.source, f.file), "{broken");
  await assert.rejects(f.export(), SyntaxError);
  await writeFile(join(f.source, f.file), "{}");
  await mkdir(join(f.source, "skills"));
  await writeFile(join(f.source, "skills", "huge.md"), "x".repeat(128 * 1024 + 1));
  await assert.rejects(f.export(), /128 KiB/);
});

test("Codex's selected profile is sanitized too; generic CLI config overrides cannot leak secrets", async t => {
  const f = await fixture(t, "codex", 'model = "base"\n');
  await writeFile(join(f.source, "work.config.toml"), 'model = "work-model"\n[model_providers.work]\napi_key = "profile-secret"\n');
  f.preset.command = "codex -p work";
  const b = await f.export();
  assert.deepEqual(b.files.map(f => f.path), ["config.toml", "work.config.toml"]);
  assert.doesNotMatch(JSON.stringify(b), /profile-secret/);
  assert.equal(validateRemoteProfile(b), b);
  await assert.rejects(exportRemoteProfile({ ...f.preset, command: 'codex --config api_key=secret' }, f.home), /only portable/);
  await assert.rejects(exportRemoteProfile({ ...f.preset, command: 'codex --profile absent' }, f.home), /missing/);
});
