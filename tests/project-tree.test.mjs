import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { branchLabel, attentionKinds, isExpanded, parseExpanded } = require("../dist-test/project-tree.js");
const { parseCheckoutBranch } = require("../dist-electron/git.js");

test("a terminal is labelled only off its repository's default branch; a detached HEAD shows its short SHA", () => {
  assert.equal(branchLabel(undefined), null);
  assert.equal(branchLabel({ branch: "main", detached: null, defaultBranch: "main", worktree: false }), null);
  assert.equal(branchLabel({ branch: "develop", detached: null, defaultBranch: "develop", worktree: false }), null);
  // origin/HEAD unknown: main and master count as default.
  assert.equal(branchLabel({ branch: "master", detached: null, defaultBranch: null, worktree: false }), null);
  assert.deepEqual(branchLabel({ branch: "feat/x", detached: null, defaultBranch: "main", worktree: true }), { text: "feat/x", detached: false, worktree: true, title: "Worktree on branch feat/x" });
  assert.deepEqual(branchLabel({ branch: null, detached: "a1c9e3f", defaultBranch: "main", worktree: false }), { text: "a1c9e3f", detached: true, worktree: false, title: "Detached HEAD at a1c9e3f" });
  assert.equal(branchLabel({ branch: null, detached: null, defaultBranch: null, worktree: false }), null);
});

test("a collapsed project summarises its terminals that are at work or want attention, most urgent first", () => {
  assert.deepEqual(attentionKinds(["idle", "working", "waiting", "done", "error", "running"]), ["error", "waiting", "working"]);
  assert.deepEqual(attentionKinds(["idle", "done"]), []);
});

test("expansion is saved per project; the active project is always open; a broken save opens nothing", () => {
  assert.deepEqual(parseExpanded('["a","b",3]'), ["a", "b"]);
  assert.deepEqual(parseExpanded("{"), []);
  assert.deepEqual(parseExpanded(null), []);
  assert.equal(isExpanded("a", [], "a"), true);
  assert.equal(isExpanded("b", ["b"], "a"), true);
  assert.equal(isExpanded("c", ["b"], "a"), false);
});

test("rev-parse output gives the branch, a detached HEAD's SHA and whether the checkout is a linked worktree", () => {
  assert.deepEqual(parseCheckoutBranch("feat/x\nabc1234\n/r/.git\n/r/.git\n", "main"), { branch: "feat/x", detached: null, defaultBranch: "main", worktree: false });
  assert.deepEqual(parseCheckoutBranch("HEAD\nabc1234\n/r/.git/worktrees/w\n/r/.git\n", "main"), { branch: null, detached: "abc1234", defaultBranch: "main", worktree: true });
  // A relative common dir is relative to the git dir's parent.
  assert.equal(parseCheckoutBranch("b\nabc\n/r/.git\n.git\n", null).worktree, false);
});
