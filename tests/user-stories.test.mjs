/** docs/user-stories.md and every file citing it keep the rules in its Rules section, checked by
 *  tests/helpers/user-stories.mjs. Each result's title carries the fingerprint of the rules the check implements,
 *  and the first test fails while the Rules section reads otherwise. */

import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { RULES_FINGERPRINT, STORIES_PATH, repoFiles, rulesFingerprint, storyProblems } from "./helpers/user-stories.mjs";

const ROOT = path.join(import.meta.dirname, "..");
const stories = readFileSync(path.join(ROOT, STORIES_PATH), "utf8");
const rules = rulesFingerprint(stories);
const git = (...args) => execFileSync("git", args, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
const hasMain = (() => { try { git("rev-parse", "--verify", "--quiet", "origin/main"); return true; } catch { return false; } })();
const onMain = () => { try { return git("show", `origin/main:${STORIES_PATH}`); } catch { return ""; } };

test(`[rules@${RULES_FINGERPRINT}] the check implements the rules as they read now`, () => {
  assert.equal(rules, RULES_FINGERPRINT, `the Rules section now reads rules@${rules}: review tests/helpers/user-stories.mjs and its tests against it, then set RULES_FINGERPRINT`);
});

test(`[rules@${RULES_FINGERPRINT}] the user stories keep their rules`, () => {
  assert.deepEqual(storyProblems({ stories, files: repoFiles(ROOT), previous: null }), []);
});

test(`[rules@${RULES_FINGERPRINT}] no story ID declared on main is gone`, { skip: !hasMain && "origin/main is not fetched (a shallow CI checkout)" }, () => {
  const problems = storyProblems({ stories, files: repoFiles(ROOT), previous: onMain() });
  assert.deepEqual(problems.filter((p) => p.endsWith("is gone")), []);
});
