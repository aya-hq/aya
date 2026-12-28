import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";

// aya.codes showed them for six days: docs/ is published as it is, and nothing else reads its HTML (2026-12-28).
test("no tracked file holds merge conflict markers", () => {
  const root = path.join(import.meta.dirname, "..");
  const found = spawnSync("git", ["grep", "-nIE", "^(<{7}|>{7}|[|]{7}) "], { cwd: root, encoding: "utf8" });
  assert.ok(found.status === 0 || found.status === 1, found.stderr);
  assert.equal(found.stdout, "");
});
