import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { createWorkspaceFiles } = require("../dist-electron/gui-workspace-files.js");
const { claudeHarnessCommands } = require("../dist-electron/gui-composer-assist.js");

test("a repository lists tracked and new files but not ignored ones", async () => {
  const root = mkdtempSync(join(tmpdir(), "aya-ws-"));
  try {
    execFileSync("git", ["init", "-q"], { cwd: root });
    writeFileSync(join(root, ".gitignore"), "secret.env\nbuild/\n");
    mkdirSync(join(root, "src")); mkdirSync(join(root, "build"));
    writeFileSync(join(root, "src/a.ts"), ""); writeFileSync(join(root, "secret.env"), ""); writeFileSync(join(root, "build/out.js"), "");
    execFileSync("git", ["add", "src/a.ts"], { cwd: root });
    writeFileSync(join(root, "notes.md"), "");
    const { files, truncated } = await createWorkspaceFiles()(root);
    assert.deepEqual([...files].sort(), [".gitignore", "notes.md", "src/a.ts"]);
    assert.equal(truncated, false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("outside a repository a walk skips dot and dependency folders; listings are capped and reused for a moment", async () => {
  const root = mkdtempSync(join(tmpdir(), "aya-ws-"));
  try {
    for (const dir of ["node_modules/x", ".cache", "docs"]) mkdirSync(join(root, dir), { recursive: true });
    for (const file of ["node_modules/x/i.js", ".cache/c", "docs/a.md", "docs/b.md", "top.txt"]) writeFileSync(join(root, file), "");
    let now = 0, gitCalls = 0;
    const list = createWorkspaceFiles({ now: () => now, limit: 2, listGit: async () => { gitCalls++; return null; } });
    assert.deepEqual(await list(root), { files: ["docs/a.md", "docs/b.md"], truncated: true });
    await list(root); assert.equal(gitCalls, 1);
    now = 60000; await list(root); assert.equal(gitCalls, 2);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("Claude's built-in commands are offered; skills, internal, removed and renamed rows are not", () => {
  assert.deepEqual(claudeHarnessCommands([
    { name: "simplify", description: "Review the changed code", argumentHint: "[<target>]", builtin: true },
    { name: "context", description: "Show current context usage", builtin: true },
    { name: "pdf", description: "A skill", builtin: false },
    { name: "__remote-workflow", description: "internal", builtin: true },
    { name: "agents", description: "(removed) Ask Claude", builtin: true },
    { name: "extra-usage", description: "Renamed to /usage-credits", builtin: true },
    { name: "context", description: "duplicate", builtin: true },
  ]), [
    { name: "context", description: "Show current context usage" },
    { name: "simplify", description: "Review the changed code", argumentHint: "[<target>]" },
  ]);
});
