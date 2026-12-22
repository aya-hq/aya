// The real CLI against the real control server on a tmp socket (#117), so the
// list an agent reads and the caller Aya counts are checked end to end.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { envWithoutAya } from "./helpers/env.mjs";

const { startControlServerOn } = await import("../dist-electron/control.js");
const { AYA_CAPABILITIES } = await import("../dist-electron/capabilities.js");
const { TEAM_MESSAGE_MAX_CHARS } = await import("../dist-electron/control-protocol.js");
const { TEAM_SENDS_PER_MINUTE } = await import("../dist-electron/team-control.js");
const { DEFAULT_OLLAMA_PORT, PURPOSE_MAX_CHARS } = await import("../dist-electron/machines.js");

const cli = resolve("bin/aya");

/** Run the CLI against a live control server; resolve with its output and
 *  every (request, caller) the server saw. */
async function runAgainstServer(args, env, onRequest) {
  const dir = mkdtempSync(join(tmpdir(), "aya-caps-"));
  const socket = join(dir, "aya.sock");
  const seen = [];
  const stop = startControlServerOn(socket, {
    getWindow: () => null,
    openProject: () => {},
    listProjects: async () => [],
    onRequest: onRequest ?? ((request, caller) => seen.push({ request, caller })),
  });
  try {
    const result = await new Promise((done, fail) => {
      const child = spawn(cli, args, {
        env: {
          ...envWithoutAya(),
          AYA_SOCKET: socket,
          ...env,
        },
      });
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (chunk) => (stdout += chunk));
      child.stderr.on("data", (chunk) => (stderr += chunk));
      child.on("error", fail);
      child.on("close", (status) => done({ status, stdout, stderr }));
    });
    return { ...result, seen };
  } finally {
    stop();
    rmSync(dir, { recursive: true, force: true });
  }
}

/** The caller minus its pid, which is the CLI's own and changes every run (caller-proof.ts). */
function withoutPid({ pid, ...caller }) {
  assert.ok(Number.isInteger(pid) && pid > 0, "the CLI sends its own pid");
  return caller;
}

test("aya capabilities prints the command list as JSON, marked inside Aya", async () => {
  const { status, stdout, seen } = await runAgainstServer(["capabilities"], {
    AYA_TERMINAL_ID: "term-1",
    AYA_PRESET_ID: "claude",
  });
  assert.equal(status, 0);
  const doc = JSON.parse(stdout);
  assert.equal(doc.insideAya, true);
  assert.equal(doc.terminalId, "term-1");
  assert.deepEqual(
    doc.commands.map((c) => c.usage),
    AYA_CAPABILITIES.map((c) => c.usage),
  );
  assert.ok(doc.commands.find((c) => c.command === "pane send").notes.join(" ").includes("--no-submit"));
  assert.deepEqual(seen.map(({ request, caller }) => ({ request, caller: withoutPid(caller) })), [
    { request: { type: "capabilities" }, caller: { terminalId: "term-1", presetId: "claude" } },
  ]);
});

test("outside an Aya pane: still answers, insideAya false, no pane in the caller", async () => {
  const { status, stdout, seen } = await runAgainstServer(["capabilities"], {});
  assert.equal(status, 0);
  assert.equal(JSON.parse(stdout).insideAya, false);
  assert.deepEqual(withoutPid(seen[0].caller), {});
});

test("every command carries its pane, not just capabilities", async () => {
  const { seen } = await runAgainstServer(["status", "set", "Running tests"], {
    AYA_TERMINAL_ID: "term-2",
    AYA_PRESET_ID: "codex",
  });
  assert.equal(seen[0].request.type, "status");
  assert.deepEqual(withoutPid(seen[0].caller), { terminalId: "term-2", presetId: "codex" });
});

test("a throwing adoption hook never fails the command", async () => {
  const { status, stdout } = await runAgainstServer(["capabilities"], {}, () => {
    throw new Error("disk full");
  });
  assert.equal(status, 0);
  assert.equal(JSON.parse(stdout).insideAya, false);
});

test("capabilities list team new and team save, pointing new at save", () => {
  const byCommand = Object.fromEntries(AYA_CAPABILITIES.map((c) => [c.command, c]));
  assert.equal(byCommand["team new"].usage, "aya team new [description]");
  assert.equal(byCommand["team save"].usage, "aya team save [--replace] file|-");
  assert.match(byCommand["team new"].summary, /aya team save/);
});

test("capabilities list presets and team open, which waits for the user's yes", () => {
  const byCommand = Object.fromEntries(AYA_CAPABILITIES.map((c) => [c.command, c]));
  assert.equal(byCommand.presets.usage, "aya presets [--json]");
  assert.equal(byCommand["team open"].usage, "aya team open [--replace] team role=target...");
  assert.match(byCommand["team open"].notes.join(" "), /user's yes/);
  assert.match(byCommand["team new"].summary, /aya team save/);
});

function helpUsages() {
  const { stderr } = spawnSync(cli, ["help"], { encoding: "utf8" });
  return stderr
    .split("\n")
    .filter((line) => line.startsWith("  aya "))
    .map((line) => line.trim().split(/\s{2,}/)[0]);
}

test("aya help and aya capabilities list exactly the same commands", () => {
  const help = helpUsages();
  // "aya [path]" is the bare-directory shorthand of `aya open`, not a command.
  const commands = help.filter((usage) => usage !== "aya [path]");
  assert.deepEqual(
    [...commands].sort(),
    AYA_CAPABILITIES.map((c) => c.usage).sort(),
  );
});

/** Everything an agent reads about one command. */
const told = (command) => {
  const c = AYA_CAPABILITIES.find((x) => x.command === command);
  assert.ok(c, command);
  return [c.summary, ...(c.notes ?? [])].join(" ");
};

// [command, what an agent gets wrong without it, the words that tell it]
const TOLD = [
  ["compute", "what the command covers", /user's machines \(Compute\).*Ollama.*OpenAI-compatible/],
  ["compute configure ollama", "no port resets the port", new RegExp(`Without a port it sets ${DEFAULT_OLLAMA_PORT}`)],
  ["compute configure openai-compatible", "what happens to the token without a flag", /same URL.*--clear-token/],
  ["compute remove", "the API token goes too", /saved API token/],
  ["compute claim", "the longest purpose", new RegExp(`one line, at most ${PURPOSE_MAX_CHARS} characters`)],
  ["compute release", "it clears anyone's claim", /whoever holds it.*only your own/],
  ["team send", "which failed sends must not be repeated", /error that names a message number.*do not send it again/],
  ["team send", "a kept message needs a pane to be typed", /kept for aya team inbox.*once the role has a free pane/],
  ["team send", "which refusals keep nothing", /Any other error kept nothing: .*paused.*limit.*send-to/],
  ["team send", "the longest message", new RegExp(`${TEAM_MESSAGE_MAX_CHARS} characters`)],
  ["team send", "the rate limit", new RegExp(`${TEAM_SENDS_PER_MINUTE} messages a minute`)],
  ["team inbox", "messages are printed once", /marks them read.*once/],
  ["team save", "where the file goes and what is next", /\.aya\/teams\/<team>\.md.*without a pane/],
  ["team start", "the longest task", new RegExp(`${TEAM_MESSAGE_MAX_CHARS} characters`)],
  ["presets", "whether a role's pane reaches Aya", /reaches Aya/],
];
for (const [command, what, words] of TOLD) {
  test(`capabilities tell an agent, for ${command}: ${what}`, () => assert.match(told(command), words));
}

test("capabilities give the order of the team commands, and every command they name exists", async () => {
  const { stdout } = await runAgainstServer(["capabilities"], {});
  const { conventions, commands } = JSON.parse(stdout);
  const flow = conventions.find((c) => c.startsWith("To set up a team"));
  assert.ok(flow, "a convention gives the order");
  const at = ["team new", "team save", "presets", "team open", "team start"].map((c) => flow.indexOf(`aya ${c}`));
  assert.ok(at.every((i) => i >= 0), String(at));
  assert.deepEqual(at, [...at].sort((a, b) => a - b));
  const known = commands.map((c) => c.command);
  const text = JSON.stringify([conventions, commands.map((c) => [c.summary, c.notes ?? []])]);
  for (const [, group, sub] of text.matchAll(/\baya (team|pane) ([a-z]+)/g)) {
    assert.ok(known.some((k) => k === `${group} ${sub}` || k.startsWith(`${group} ${sub} `)), `aya ${group} ${sub}`);
  }
});

test("aya compute and aya machines both send the request type machines, which an Aya of another version knows", async () => {
  for (const command of ["compute", "machines"]) {
    const { seen } = await runAgainstServer([command, "hosts", "--json"], {});
    assert.deepEqual(seen.map((s) => [s.request.type, s.request.argv]), [["machines", ["hosts", "--json"]]], command);
  }
});

test("aya teams is aya team: the same request, the same answer", async () => {
  const run = async (command, ...args) => {
    const { status, stdout, stderr, seen } = await runAgainstServer([command, ...args], {});
    return { status, stdout, stderr, requests: seen.map((s) => s.request) };
  };
  for (const args of [["new", "a review team"], ["show", "ux-fix", "--json"], ["send", "tester", "hi"], []]) {
    assert.deepEqual(await run("teams", ...args), await run("team", ...args), args.join(" "));
  }
  assert.equal((await run("teams", "new", "a review team")).requests[0].type, "team-guide");
});
