/** docs/user-stories.md and every file citing it keep the rules in tests/helpers/user-stories.mjs. */

import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { STORIES_PATH, storyProblems } from "./helpers/user-stories.mjs";

const ROOT = path.join(import.meta.dirname, "..");
/** The check and its own test hold made-up IDs, not citations. */
const NOT_CITING = new Set(["tests/helpers/user-stories.mjs", "tests/user-stories-check.test.mjs", STORIES_PATH]);
const EXTENSIONS = new Set([".mjs", ".cjs", ".js", ".ts", ".md"]);

function files() {
  return ["tests", "e2e", "docs"].flatMap((dir) => readdirSync(path.join(ROOT, dir), { recursive: true })
    .map((name) => path.join(dir, name))
    .filter((file) => EXTENSIONS.has(path.extname(file)) && !NOT_CITING.has(file))
    .map((file) => ({ path: file, text: readFileSync(path.join(ROOT, file), "utf8"), test: dir !== "docs" })));
}

const git = (...args) => execFileSync("git", args, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
const hasMain = (() => { try { git("rev-parse", "--verify", "--quiet", "origin/main"); return true; } catch { return false; } })();
const onMain = () => { try { return git("show", `origin/main:${STORIES_PATH}`); } catch { return ""; } };

test("the user stories keep their rules", () => {
  assert.deepEqual(storyProblems({ stories: readFileSync(path.join(ROOT, STORIES_PATH), "utf8"), files: files(), previous: null }), []);
});

test("no story ID declared on main is gone", { skip: !hasMain && "origin/main is not fetched (a shallow CI checkout)" }, () => {
  const problems = storyProblems({ stories: readFileSync(path.join(ROOT, STORIES_PATH), "utf8"), files: files(), previous: onMain() });
  assert.deepEqual(problems.filter((p) => p.endsWith("is gone")), []);
});
