/** Lines a checkout adds and removes against its own HEAD, for each repository state and per worktree. */

import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmod, mkdtemp, rm, writeFile, mkdir, symlink, unlink, rename, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { getGitInfo, listWorktreeStatus, parseShortstat } from "../dist-electron/git.js";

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
  ["[US-1.2.2@8f5d26] line counts: clean checkout: no count", async () => {}, undefined],
  ["[US-1.5.1@51c985] line counts: unstaged edit", async (d) => writeFile(path.join(d, "a.txt"), "l0\nX\nl2\nY\n"), { added: 2, removed: 1 }],
  ["[US-1.5.2@de0573] line counts: staged edit", async (d) => { await writeFile(path.join(d, "a.txt"), "l0\nl1\nl2\nnew\n"); await git(d, "add", "a.txt"); }, { added: 1, removed: 0 }],
  ["[US-1.5.3@543c5f] line counts: staged then edited again: both against HEAD", async (d) => {
    await writeFile(path.join(d, "a.txt"), "l0\nl1\nl2\nnew\n"); await git(d, "add", "a.txt");
    await writeFile(path.join(d, "a.txt"), "l0\nl2\nnew\nnewer\n");
  }, { added: 2, removed: 1 }],
  ["[US-1.5.4@38bd47] line counts: deleted file: its lines are removed", async (d) => unlink(path.join(d, "b.txt")), { added: 0, removed: 4 }],
  ["[US-1.5.5@12c17c] line counts: staged rename with one edit counts the edit only", async (d) => {
    await rename(path.join(d, "b.txt"), path.join(d, "c.txt"));
    await writeFile(path.join(d, "c.txt"), "l0\nl1\nl2\nl3\nl4\n");
    await git(d, "add", "-A");
  }, { added: 1, removed: 0 }],
  ["[US-1.5.6@73401c] line counts: untracked file in a new folder counts as added", async (d) => {
    await mkdir(path.join(d, "src", "deep"), { recursive: true });
    await writeFile(path.join(d, "src", "deep", "new.ts"), lines(5));
  }, { added: 5, removed: 0 }],
  ["[US-1.5.7@e5635d] line counts: untracked file without a final newline", async (d) => writeFile(path.join(d, "n.txt"), "one\ntwo"), { added: 2, removed: 0 }],
  ["[US-1.5.8@328b28] line counts: empty untracked file adds nothing", async (d) => writeFile(path.join(d, "empty.txt"), ""), { added: 0, removed: 0 }],
  ["[US-1.5.9@d848b2] line counts: untracked binary adds nothing", async (d) => writeFile(path.join(d, "x.bin"), Buffer.from([0, 1, 2, 10, 0])), { added: 0, removed: 0 }],
  ["[US-1.6.2@f135bc] line counts: a 30 000-line untracked file counts every line", async (d) => writeFile(path.join(d, "big.txt"), lines(30000, "line-")), { added: 30000, removed: 0 }],
  ["[US-1.5.12@67cf21] line counts: untracked text that is not UTF-8 counts, as in git", async (d) => writeFile(path.join(d, "latin1.txt"), Buffer.from([0xe9, 0x0a, 0xe8, 0x0a])), { added: 2, removed: 0 }],
  ["[US-1.5.11@924ebf] line counts: a NUL past git's 8000-byte probe leaves a file text", async (d) => writeFile(path.join(d, "late-nul.txt"), Buffer.concat([Buffer.from(`${"a".repeat(8000)}\n`), Buffer.from([0, 0x0a])])), { added: 2, removed: 0 }],
  ["[US-1.5.13@6e0406] line counts: ignored file is not counted, the edit beside it is", async (d) => {
    await writeFile(path.join(d, "debug.log"), lines(50));
    await writeFile(path.join(d, "a.txt"), lines(4));
  }, { added: 1, removed: 0 }],
  ["[US-1.5.16@87b434] line counts: untracked symlink counts its target path as one line, as in git", async (d) => symlink("a.txt", path.join(d, "link.txt")), { added: 1, removed: 0 }],
  ["[US-1.5.5@12c17c] line counts: unstaged move without an edit counts nothing", async (d) => rename(path.join(d, "b.txt"), path.join(d, "moved.txt")), { added: 0, removed: 0 }],
  ["[US-1.5.5@12c17c] line counts: a move is found even where diff.renames is off", async (d) => {
    await git(d, "config", "diff.renames", "false");
    await rename(path.join(d, "b.txt"), path.join(d, "moved.txt"));
  }, { added: 0, removed: 0 }],
  ["[US-1.5.5@12c17c] line counts: unstaged move with one edit counts the edit only", async (d) => {
    await rename(path.join(d, "b.txt"), path.join(d, "c.txt"));
    await writeFile(path.join(d, "c.txt"), "l0\nl1\nl2\nl3\nl4\n");
  }, { added: 1, removed: 0 }],
  ["[US-1.5.15@ed06fa] line counts: a new file .gitattributes marks -diff counts no lines, as in git", async (d) => {
    await writeFile(path.join(d, ".gitattributes"), "*.lock -diff\n"); await commitAll(d);
    await writeFile(path.join(d, "deps.lock"), lines(7));
  }, { added: 0, removed: 0 }],
  ["[US-1.5.10@ab427e] line counts: tracked file turned binary counts no lines", async (d) => writeFile(path.join(d, "a.txt"), Buffer.from([0, 0, 0])), { added: 0, removed: 0 }],
  ["[US-1.3.4@1d333e] line counts: detached HEAD still counts", async (d) => { await git(d, "checkout", "-q", "--detach"); await writeFile(path.join(d, "a.txt"), lines(5)); }, { added: 2, removed: 0 }],
];

for (const [name, change, expected] of CASES) {
  test(name, async () => {
    const dir = await seeded();
    try {
      await change(dir);
      assert.deepEqual((await getGitInfo(dir)).lines, expected);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
}

test("[US-1.5.17@b9725f] line counts: counting leaves the real index as it was", async () => {
  const dir = await seeded();
  try {
    await writeFile(path.join(dir, "new.txt"), lines(2));
    await writeFile(path.join(dir, "a.txt"), lines(4));
    const before = (await git(dir, "status", "--porcelain")).stdout;
    assert.deepEqual((await getGitInfo(dir)).lines, { added: 3, removed: 0 });
    assert.equal((await git(dir, "status", "--porcelain")).stdout, before);
    assert.equal((await git(dir, "diff", "--cached", "--name-only")).stdout, "");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("[US-1.2.3@7df3ce] line counts: a repo with no commit yet has none, though files are untracked", async () => {
  const dir = await repo();
  try {
    await writeFile(path.join(dir, "a.txt"), lines(3));
    assert.equal((await getGitInfo(dir)).lines, undefined);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("[US-1.3.3@4eb94e] line counts: read from a subdirectory, the whole checkout counts", async () => {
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

test("[US-1.7.2@e8ae1f] line counts: an untracked file edited between polls is counted again", async () => {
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

test("[US-1.3.1@cc492b US-1.3.2@402e46 US-1.4.1@25787c US-1.4.2@8e5f4c] line counts: each worktree counts its own changes against its own HEAD", async () => {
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

test("[US-1.6.1@b6c700] line counts: 5001 new files all count, exactly", async () => {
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

test("[US-1.6.1@b6c700] line counts: thousands of new files count even when git's list of them would be many megabytes", async () => {
  const dir = await seeded();
  try {
    // Git writes each of these letters as eight characters, so one listed path is about 1900.
    const deep = path.join(dir, "\u0142".repeat(120), "\u0144".repeat(120));
    await mkdir(deep, { recursive: true });
    await Promise.all(Array.from({ length: 4000 }, (_, i) => writeFile(path.join(deep, `f${i}.txt`), "x\n")));
    assert.deepEqual((await getGitInfo(dir)).lines, { added: 4000, removed: 0 });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("[US-1.7.3@b9a58b US-1.7.4@6efdfb] line counts: while a new file cannot be read there is no count, and it returns once it can be", { skip: process.getuid?.() === 0 }, async () => {
  const dir = await seeded();
  const file = path.join(dir, "locked.txt");
  try {
    await writeFile(file, lines(3));
    await chmod(file, 0o000);
    assert.equal((await getGitInfo(dir)).lines, undefined, "no count rather than a wrong one");
    await chmod(file, 0o644);
    assert.deepEqual((await getGitInfo(dir)).lines, { added: 3, removed: 0 });
  } finally {
    await chmod(file, 0o644).catch(() => {});
    await rm(dir, { recursive: true, force: true });
  }
});

for (const [output, counts] of [
  [" 3 files changed, 13 insertions(+), 1 deletion(-)\n", { added: 13, removed: 1 }],
  [" 1 file changed, 1 insertion(+)\n", { added: 1, removed: 0 }],
  [" 2 files changed, 20 deletions(-)\n", { added: 0, removed: 20 }],
  [" 1 file changed, 0 insertions(+), 0 deletions(-)\n", { added: 0, removed: 0 }],
  ["", { added: 0, removed: 0 }],
]) {
  test(`parseShortstat reads ${JSON.stringify(output)}`, () => assert.deepEqual(parseShortstat(output), counts));
}
