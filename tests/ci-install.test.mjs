// CI installs packages through .github/npm-ci.cjs: an npm ci that stalls is stopped and tried once more.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { delimiter, join, resolve } from "node:path";
import { tmpdir } from "node:os";

const script = resolve(".github/npm-ci.cjs");
const LIMIT_MS = 1500;

/** Runs the script with a fake npm that takes one behaviour per attempt: a number exits with it, "stall" says it is done
 *  and stays, with a child of its own holding the output open. */
function install(t, ...attempts) {
  const dir = mkdtempSync(join(tmpdir(), "aya-npm-ci-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const calls = join(dir, "calls");
  const children = join(dir, "children");
  const npm = join(dir, "npm");
  writeFileSync(npm, `#!/usr/bin/env node
const fs = require("node:fs");
fs.appendFileSync(${JSON.stringify(calls)}, process.argv.slice(2).join(" ") + "\\n");
const does = ${JSON.stringify(attempts)}[fs.readFileSync(${JSON.stringify(calls)}, "utf8").trim().split("\\n").length - 1];
if (does !== "stall") process.exit(does);
console.log("added 724 packages");
const child = require("node:child_process").spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "inherit" });
fs.appendFileSync(${JSON.stringify(children)}, child.pid + "\\n");
process.on("SIGTERM", () => {});
setInterval(() => {}, 1000);
`);
  chmodSync(npm, 0o755);
  const r = spawnSync(process.execPath, [script, String(LIMIT_MS)], {
    encoding: "utf8",
    timeout: 15_000,
    env: { ...process.env, PATH: `${dir}${delimiter}${process.env.PATH}` },
  });
  return {
    status: r.status,
    output: r.stdout + r.stderr,
    calls: existsSync(calls) ? readFileSync(calls, "utf8").trim().split("\n") : [],
    children: existsSync(children) ? readFileSync(children, "utf8").trim().split("\n").map(Number) : [],
  };
}

/** Whether the process is gone; a killed one stays listed until the system collects it. */
async function gone(pid) {
  for (let i = 0; i < 40; i++) {
    try { process.kill(pid, 0); } catch { return true; }
    await new Promise((r) => setTimeout(r, 50));
  }
  return false;
}

const cases = [
  { name: "an install that works runs once", attempts: [0], status: 0, calls: 1 },
  { name: "an install that fails is not retried, and its exit code stays", attempts: [7, 0], status: 7, calls: 1 },
  { name: "an install that stalls once is stopped and works the second time", attempts: ["stall", 0], status: 0, calls: 2 },
  { name: "an install that stalls, then fails, fails with that exit code", attempts: ["stall", 7], status: 7, calls: 2 },
  { name: "an install that stalls twice fails and is not tried a third time", attempts: ["stall", "stall", 0], status: 1, calls: 2 },
];
for (const c of cases) {
  test(c.name, async (t) => {
    const r = install(t, ...c.attempts);
    assert.equal(r.status, c.status, r.output);
    assert.deepEqual(r.calls, Array(c.calls).fill("ci"));
    const stalls = c.attempts.slice(0, c.calls).filter((a) => a === "stall").length;
    assert.equal(r.output.match(/npm ci did not finish in 1\.5 s/g)?.length ?? 0, stalls, "each stall is named in the log");
    assert.equal(r.children.length, stalls);
    for (const pid of r.children) assert.ok(await gone(pid), "what npm started is stopped with it");
  });
}

test("every workflow installs through the script", () => {
  const dir = ".github/workflows";
  for (const file of readdirSync(dir)) {
    const text = readFileSync(join(dir, file), "utf8");
    assert.doesNotMatch(text, /run: npm (ci|install)\b/, file);
    assert.match(text, /run: node \.github\/npm-ci\.cjs\n/, file);
  }
});
