import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { githubProjectName } from "../shared/github-project.cjs";
import { cloneGitHub } from "../dist-electron/github-clone.js";

const url = "https://github.com/aya-hq/aya.git";
async function fixture(t) {
  const parent = await mkdtemp(join(tmpdir(), "aya clone "));
  t.after(() => rm(parent, { recursive: true, force: true }));
  return parent;
}

test("GitHub clone derives a folder only from a full HTTPS repository URL", () => {
  assert.equal(githubProjectName(url), "aya");
  assert.equal(githubProjectName("https://github.com/aya-hq/aya.tools/"), "aya.tools");
  for (const input of ["owner/repo", "https://github.com.evil/a/b", "https://foo@github.com/a/b",
    url + "/tree/main", url + "?x=y", "https://github.com/a/..", "https://github.com/a/...git",
    "https://github.com/a/%2e%2e", "https://github.com/a/.git", "https://github.com/a/ab\\cd"]) {
    assert.equal(githubProjectName(input), null, input);
  }
});

test("clone refuses existing destinations, including empty folders and symlinks", async t => {
  const parent = await fixture(t);
  const target = join(parent, "aya");
  const { signal } = new AbortController();
  await mkdir(target);
  await assert.rejects(cloneGitHub(url, parent, signal), /already exists/);
  await rm(target, { recursive: true });
  await symlink(parent, target, "junction");
  await assert.rejects(cloneGitHub(url, parent, signal), /already exists/);
});

test("cancelling Git waits for exit, releases the reserved name and leaves the parent alone",
  { skip: process.platform === "win32", timeout: 10000 }, async t => {
    const parent = await fixture(t);
    const ready = join(parent, "git.started");
    const path = process.env.PATH;
    t.after(() => { process.env.PATH = path; });
    await writeFile(join(parent, "git"), '#!/bin/sh\necho started > "$0.started"\nexec sleep 30\n', { mode: 0o700 });
    process.env.PATH = parent + ":" + path;
    const controller = new AbortController();
    const result = cloneGitHub(url, parent, controller.signal);
    try {
      for (let i = 0; i < 100; i++) {
        if (await readFile(ready, "utf8").catch(() => null)) break;
        await delay(20);
      }
    } finally { controller.abort(); }
    assert.equal(await result, null);
    assert.equal(await readFile(ready, "utf8"), "started\n");
    await mkdir(join(parent, "aya"));
  });
