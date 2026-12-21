/** docs/user-stories.md keeps stable IDs: each is unique, numbered without gaps, and has its parent; every ID cited
 *  anywhere exists; every case has a test, and no withdrawn case keeps one. */

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

const ROOT = path.join(import.meta.dirname, "..");
const STORIES = path.join(ROOT, "docs", "user-stories.md");
const CITED = /\bUS-\d+(?:\.\d+)*\b/g;

/** Each story, sub-story and case declared in the file, with whether it is withdrawn. */
function declared() {
  const entries = [];
  for (const line of readFileSync(STORIES, "utf8").split("\n")) {
    const match = /^(?:#{2,6} |- \*\*)(US-\d+(?:\.\d+)*)\b/.exec(line);
    if (match) entries.push({ id: match[1], withdrawn: line.includes("Withdrawn.") });
  }
  return entries;
}

const parentOf = (id) => (id.includes(".") ? id.slice(0, id.lastIndexOf(".")) : "");
const numberOf = (id) => Number(id.slice(Math.max(id.lastIndexOf("."), id.indexOf("-")) + 1));

/** Every ID cited per file under the given directories, the stories file itself left out. */
function citations(dirs, extensions) {
  const found = new Map();
  for (const dir of dirs) {
    for (const name of readdirSync(path.join(ROOT, dir), { recursive: true })) {
      const file = path.join(ROOT, dir, name);
      if (file === STORIES || !extensions.includes(path.extname(file))) continue;
      const ids = readFileSync(file, "utf8").match(CITED);
      if (ids) found.set(path.relative(ROOT, file), new Set(ids));
    }
  }
  return found;
}

const entries = declared();
const ids = entries.map((e) => e.id);
const tests = citations(["tests", "e2e"], [".mjs", ".cjs", ".js", ".ts"]);
const testedIds = new Set([...tests.values()].flatMap((s) => [...s]));

test("story IDs are unique, have their parent, and are numbered without gaps", () => {
  assert.ok(ids.length > 0, "the stories file declares no IDs");
  assert.deepEqual(ids.filter((id, i) => ids.indexOf(id) !== i), [], "duplicate IDs");
  assert.deepEqual(ids.filter((id) => parentOf(id) && !ids.includes(parentOf(id))), [], "IDs without a parent");
  const siblings = Map.groupBy(ids, parentOf);
  for (const [parent, children] of siblings) {
    assert.deepEqual(children.map(numberOf).sort((a, b) => a - b), children.map((_, i) => i + 1), `children of ${parent || "the root"} have a gap`);
  }
});

test("every cited story ID exists", () => {
  const all = citations(["tests", "e2e", "docs"], [".mjs", ".cjs", ".js", ".ts", ".md"]);
  const unknown = [...all].flatMap(([file, cited]) => [...cited].filter((id) => !ids.includes(id)).map((id) => `${file}: ${id}`));
  assert.deepEqual(unknown, []);
});

test("every case has a test, and no withdrawn case keeps one", () => {
  const leaves = entries.filter((e) => !ids.some((id) => parentOf(id) === e.id));
  assert.deepEqual(leaves.filter((e) => !e.withdrawn && !testedIds.has(e.id)).map((e) => e.id), [], "cases without a test");
  assert.deepEqual(leaves.filter((e) => e.withdrawn && testedIds.has(e.id)).map((e) => e.id), [], "withdrawn cases still tested");
});
