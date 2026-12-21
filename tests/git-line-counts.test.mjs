/** Lines a checkout adds and removes against its own HEAD, for each repository state and per worktree. */

import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmod, mkdtemp, rm, writeFile, mkdir, symlink, unlink, rename, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { getGitInfo, listWorktreeStatus, parseNumstat } from "../dist-electron/git.js";

const run = promisify(execFile);
const git = (cwd, ...args) => run("git", args, { cwd });

async function repo() {
  const dir = await realpath(await mkdtemp(path.join(tmpdir(), "aya-lines-")));
  await git(dir, "init", "-q", "-b", "main");
  await git(dir, "config", "user.email", "test@example.com");
  await git(dir, "config", "user.name", "Test");
  await git(dir, "config", "commit.gpgsign", "false");
  return dir;
}
const commitAll = async (dir) => { await git(dir, "add", "-A"); await git(dir, "commit", "-q", "-m", "c"); };
const lines = (n, prefix = "l") => Array.from({ length: n }, (_, i) => `${prefix}${i}\n`).join("");

/** A repo with a.txt (3 lines), b.txt (4 lines), .gitignore ignoring *.log, committed. */
async function seeded() {
  const dir = await repo();
  await writeFile(path.join(dir, "a.txt"), lines(3));
  await writeFile(path.join(dir, "b.txt"), lines(4));
  await writeFile(path.join(dir, ".gitignore"), "*.log\n");
  await commitAll(dir);
  return dir;
}

const CASES = [
  ["US-1.2.2", "clean checkout: no count", async () => {}, undefined],
  ["US-1.5.1", "unstaged edit", async (d) => writeFile(path.join(d, "a.txt"), "l0\nX\nl2\nY\n"), { added: 2, removed: 1 }],
  ["US-1.5.2", "staged edit", async (d) => { await writeFile(path.join(d, "a.txt"), "l0\nl1\nl2\nnew\n"); await git(d, "add", "a.txt"); }, { added: 1, removed: 0 }],
  ["US-1.5.3", "staged then edited again: both against HEAD", async (d) => {
    await writeFile(path.join(d, "a.txt"), "l0\nl1\nl2\nnew\n"); await git(d, "add", "a.txt");
    await writeFile(path.join(d, "a.txt"), "l0\nl2\nnew\nnewer\n");
  }, { added: 2, removed: 1 }],
  ["US-1.5.4", "deleted file: its lines are removed", async (d) => unlink(path.join(d, "b.txt")), { added: 0, removed: 4 }],
  ["US-1.5.5", "staged rename with one edit counts the edit only", async (d) => {
    await rename(path.join(d, "b.txt"), path.join(d, "c.txt"));
    await writeFile(path.join(d, "c.txt"), "l0\nl1\nl2\nl3\nl4\n");
    await git(d, "add", "-A");
  }, { added: 1, removed: 0 }],
  ["US-1.5.6", "untracked file in a new folder counts as added", async (d) => {
    await mkdir(path.join(d, "src", "deep"), { recursive: true });
    await writeFile(path.join(d, "src", "deep", "new.ts"), lines(5));
  }, { added: 5, removed: 0 }],
  ["US-1.5.7", "untracked file without a final newline", async (d) => writeFile(path.join(d, "n.txt"), "one\ntwo"), { added: 2, removed: 0 }],
  ["US-1.5.8", "empty untracked file adds nothing", async (d) => writeFile(path.join(d, "empty.txt"), ""), { added: 0, removed: 0 }],
  ["US-1.5.9", "untracked binary adds nothing", async (d) => writeFile(path.join(d, "x.bin"), Buffer.from([0, 1, 2, 10, 0])), { added: 0, removed: 0 }],
  ["US-1.6.2", "large untracked file counts every line, across read chunks", async (d) => writeFile(path.join(d, "big.txt"), lines(30000, "line-")), { added: 30000, removed: 0 }],
  ["US-1.5.12", "untracked text that is not UTF-8 counts, as in git", async (d) => writeFile(path.join(d, "latin1.txt"), Buffer.from([0xe9, 0x0a, 0xe8, 0x0a])), { added: 2, removed: 0 }],
  ["US-1.5.11", "a NUL past git's 8000-byte probe leaves a file text", async (d) => writeFile(path.join(d, "late-nul.txt"), Buffer.concat([Buffer.from(`${"a".repeat(8000)}\n`), Buffer.from([0, 0x0a])])), { added: 2, removed: 0 }],
  ["US-1.5.13", "ignored file is not counted, the edit beside it is", async (d) => {
    await writeFile(path.join(d, "debug.log"), lines(50));
    await writeFile(path.join(d, "a.txt"), lines(4));
  }, { added: 1, removed: 0 }],
  ["US-1.5.14", "untracked symlink adds nothing", async (d) => symlink(path.join(d, "a.txt"), path.join(d, "link.txt")), { added: 0, removed: 0 }],
  ["US-1.5.10", "tracked file turned binary counts no lines", async (d) => writeFile(path.join(d, "a.txt"), Buffer.from([0, 0, 0])), { added: 0, removed: 0 }],
  ["US-1.3.4", "detached HEAD still counts", async (d) => { await git(d, "checkout", "-q", "--detach"); await writeFile(path.join(d, "a.txt"), lines(5)); }, { added: 2, removed: 0 }],
];

for (const [id, name, change, expected] of CASES) {
  test(`[${id}] line counts: ${name}`, async () => {
    const dir = await seeded();
    try {
      await change(dir);
      assert.deepEqual((await getGitInfo(dir)).lines, expected);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
}

test("[US-1.2.3] line counts: a repo with no commit yet has none, though files are untracked", async () => {
  const dir = await repo();
  try {
    await writeFile(path.join(dir, "a.txt"), lines(3));
    assert.equal((await getGitInfo(dir)).lines, undefined);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("[US-1.3.3] line counts: read from a subdirectory, the whole checkout counts", async () => {
  const dir = await seeded();
  try {
    await mkdir(path.join(dir, "sub"));
    await writeFile(path.join(dir, "sub", "s.txt"), lines(2));
    await writeFile(path.join(dir, "top.txt"), lines(3));
    await writeFile(path.join(dir, "a.txt"), "");
    assert.deepEqual((await getGitInfo(path.join(dir, "sub"))).lines, { added: 5, removed: 3 });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("[US-1.7.2] line counts: an untracked file edited between polls is counted again", async () => {
  const dir = await seeded();
  try {
    await writeFile(path.join(dir, "grow.txt"), lines(2));
    assert.deepEqual((await getGitInfo(dir)).lines, { added: 2, removed: 0 });
    await writeFile(path.join(dir, "grow.txt"), lines(7));
    assert.deepEqual((await getGitInfo(dir)).lines, { added: 7, removed: 0 });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("[US-1.3.1 US-1.3.2 US-1.4.1 US-1.4.2] line counts: each worktree counts its own changes against its own HEAD", async () => {
  const dir = await seeded();
  const tree = `${dir}-agent`;
  try {
    await git(dir, "worktree", "add", "-q", "-b", "agent", tree);
    await writeFile(path.join(tree, "a.txt"), lines(10));
    await commitAll(tree);
    await writeFile(path.join(tree, "a.txt"), lines(12));
    await writeFile(path.join(tree, "new.txt"), lines(3));
    await unlink(path.join(dir, "b.txt"));

    assert.deepEqual((await getGitInfo(tree)).lines, { added: 5, removed: 0 }, "the agent's commit is not counted again");
    assert.deepEqual((await getGitInfo(dir)).lines, { added: 0, removed: 4 }, "main does not count the agent's work");

    const byPath = Object.fromEntries((await listWorktreeStatus(dir)).map((w) => [w.path, w]));
    assert.deepEqual(byPath[tree].lines, { added: 5, removed: 0 });
    assert.deepEqual(byPath[dir].lines, { added: 0, removed: 4 });

    await git(tree, "checkout", "-q", "--", "a.txt");
    await unlink(path.join(tree, "new.txt"));
    const clean = (await listWorktreeStatus(dir)).find((w) => w.path === tree);
    assert.equal(clean.dirty, 0);
    assert.equal(clean.lines, undefined, "a clean worktree shows no count");
  } finally {
    await rm(tree, { recursive: true, force: true });
    await rm(dir, { recursive: true, force: true });
  }
});

test("[US-1.6.1] line counts: hundreds of new files all count, exactly", async () => {
  const dir = await seeded();
  try {
    await mkdir(path.join(dir, "gen"));
    await Promise.all(Array.from({ length: 5001 }, (_, i) => writeFile(path.join(dir, "gen", `f${i}.txt`), "x\n")));
    assert.deepEqual((await getGitInfo(dir)).lines, { added: 5001, removed: 0 });
    await unlink(path.join(dir, "gen", "f0.txt"));
    await writeFile(path.join(dir, "gen", "f1.txt"), "x\ny\n");
    assert.deepEqual((await getGitInfo(dir)).lines, { added: 5001, removed: 0 });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("[US-1.6.3] line counts: past 50 000 new files the count is a marked lower bound", async () => {
  const dir = await seeded();
  try {
    await mkdir(path.join(dir, "gen"));
    for (let start = 0; start <= 50_000; start += 2000) {
      await Promise.all(Array.from({ length: Math.min(2000, 50_001 - start) }, (_, i) => writeFile(path.join(dir, "gen", `e${start + i}`), "")));
    }
    assert.deepEqual((await getGitInfo(dir)).lines, { added: 0, removed: 0, partial: true });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("[US-1.7.3] line counts: an untracked file that could not be read is counted once it can be", { skip: process.getuid?.() === 0 }, async () => {
  const dir = await seeded();
  const file = path.join(dir, "locked.txt");
  try {
    await writeFile(file, lines(3));
    await chmod(file, 0o000);
    assert.deepEqual((await getGitInfo(dir)).lines, { added: 0, removed: 0 });
    await chmod(file, 0o644);
    assert.deepEqual((await getGitInfo(dir)).lines, { added: 3, removed: 0 });
  } finally {
    await chmod(file, 0o644).catch(() => {});
    await rm(dir, { recursive: true, force: true });
  }
});

test("[US-1.5.5 US-1.5.10] parseNumstat sums text files and skips binary ones", () => {
  assert.deepEqual(parseNumstat("3\t1\ta.txt\n-\t-\timg.png\n10\t0\told => new\n\n"), { added: 13, removed: 1 });
  assert.deepEqual(parseNumstat(""), { added: 0, removed: 0 });
});
