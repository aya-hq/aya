// oneAtATime's bookkeeping only shows with a third caller that arrives once the first settled while the second still
// runs: it must wait for the second. Consumers' tests run only two callers.

import { test } from "node:test";
import assert from "node:assert/strict";

import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, promises as fsPromises, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { oneAtATime, withFileLock, STALE_LOCK_MS, LOCK_TOUCH_MS, LOCK_RETRY_MIN_MS, LOCK_RETRY_JITTER_MS } = await import("../dist-electron/keyed-queue.js");

function latch() {
  let open;
  const opened = new Promise((resolve) => (open = resolve));
  return { opened, open };
}

/** Work that records when it runs and finishes only when `go` opens. */
function tracked(log, name, go, fail = false) {
  return async () => {
    log.push(`${name} in`);
    await go.opened;
    log.push(`${name} out`);
    if (fail) throw new Error(`${name} failed`);
    return name;
  };
}

for (const failFirst of [false, true]) {
  test(`one at a time | a third call after the first ${failFirst ? "failed" : "settled"}, the second still running: it waits for the second`, async () => {
    const one = oneAtATime();
    const log = [];
    const [a, b, c] = [latch(), latch(), latch()];
    const first = one("k", tracked(log, "first", a, failFirst));
    const second = one("k", tracked(log, "second", b));
    a.open();
    await first.catch(() => {});
    while (!log.includes("second in")) await new Promise((resolve) => setImmediate(resolve));
    const third = one("k", tracked(log, "third", c));
    c.open();
    await new Promise((resolve) => setImmediate(resolve));
    b.open();
    assert.deepEqual(await Promise.all([second, third]), ["second", "third"]);
    assert.deepEqual(log, ["first in", "first out", "second in", "second out", "third in", "third out"]);
  });
}

test("one at a time | different keys do not wait for each other", async () => {
  const one = oneAtATime();
  const log = [];
  const [a, b] = [latch(), latch()];
  const first = one("a", tracked(log, "a", a));
  const second = one("b", tracked(log, "b", b));
  b.open();
  assert.equal(await second, "b");
  assert.deepEqual(log, ["a in", "b in", "b out"]);
  a.open();
  await first;
});

const tick = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
function tempDir(t) {
  const dir = mkdtempSync(join(tmpdir(), "aya-lock-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const aged = (lock, ageMs = STALE_LOCK_MS + 2_000) => {
  const then = (Date.now() - ageMs) / 1000;
  utimesSync(lock, then, then);
  return then * 1000;
};
const withinTwoSeconds = (p) => Promise.race([p, tick(2000).then(() => assert.fail("the lock was never taken"))]);

for (const [name, content, ageMs] of [
  ["a dead process's", () => String(spawnSync(process.execPath, ["-e", ""]).pid), 0],
  ["a live process's, older than 10 s", () => String(process.pid), STALE_LOCK_MS + 2_000],
]) {
  test(`file lock | ${name} lock is taken over; the lock is gone after the work`, async (t) => {
    const lock = join(tempDir(t), "x.lock");
    writeFileSync(lock, content());
    aged(lock, ageMs);
    assert.equal(await withinTwoSeconds(withFileLock(lock, async () => "ran")), "ran");
    assert.equal(existsSync(lock), false);
  });
}

test("file lock | a lock is stale after 10 s and touched every 5 s; a held one is tried again every 5 to 25 ms", () => {
  assert.deepEqual([STALE_LOCK_MS, LOCK_TOUCH_MS, LOCK_RETRY_MIN_MS, LOCK_RETRY_JITTER_MS], [10_000, 5_000, 5, 20]);
});

for (const [name, content, ageMs] of [
  ["a live process's", () => String(process.pid), 0],
  ["one written but its pid not yet", () => "", 0],
  ["a live process's, 2 s short of stale,", () => String(process.pid), STALE_LOCK_MS - 2_000],
]) {
  test(`file lock | ${name} fresh lock is waited for until it goes`, async (t) => {
    const lock = join(tempDir(t), "x.lock");
    writeFileSync(lock, content());
    aged(lock, ageMs);
    let ran = false;
    const work = withFileLock(lock, async () => (ran = true));
    await tick(150);
    assert.equal(ran, false);
    rmSync(lock);
    await withinTwoSeconds(work);
    assert.equal(ran, true);
  });
}

test("file lock | a lock that cannot be made (a read-only dir): the work runs and fails as it would", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "aya-lock-"));
  chmodSync(dir, 0o500);
  t.after(() => {
    chmodSync(dir, 0o700);
    rmSync(dir, { recursive: true, force: true });
  });
  assert.equal(await withinTwoSeconds(withFileLock(join(dir, "x.lock"), async () => "ran")), "ran");
});

test("file lock | a lock whose dir is a file: the work runs and fails as it would, not waits for ever", async (t) => {
  const dir = tempDir(t);
  writeFileSync(join(dir, "settings"), "");
  assert.equal(await withinTwoSeconds(withFileLock(join(dir, "settings", "x.lock"), async () => "ran")), "ran");
});

test("file lock | a lock in a dir not made yet is taken, not skipped", async (t) => {
  const lock = join(tempDir(t), "new", "x.lock");
  assert.equal(await withFileLock(lock, async () => existsSync(lock)), true);
  assert.equal(existsSync(lock), false);
});


test("file lock | a late holder whose stale lock another process took over leaves that process's lock in place", { timeout: 15_000 }, async (t) => {
  // The holder's own touch would make its lock fresh again before a slow child reads it.
  t.mock.timers.enable({ apis: ["setInterval"] });
  const lock = join(tempDir(t), "x.lock");
  const [inside, go] = [latch(), latch()];
  const late = withFileLock(lock, () => (inside.open(), go.opened));
  await inside.opened;
  aged(lock);
  const other = spawn(process.execPath, ["--input-type=module", "-e", `const { withFileLock } = await import(${JSON.stringify(new URL("../dist-electron/keyed-queue.js", import.meta.url).href)});
    await withFileLock(${JSON.stringify(lock)}, async () => { console.log("in"); await new Promise((r) => process.stdin.once("data", r)); });`]);
  await new Promise((resolve, reject) => {
    other.stdout.once("data", resolve);
    other.once("exit", (code) => reject(new Error(`the other process ended (${code}) before it took the lock`)));
  });
  go.open();
  await late;
  const kept = existsSync(lock);
  other.stdin.end("done\n");
  await new Promise((resolve) => other.on("exit", resolve));
  assert.deepEqual([kept, existsSync(lock)], [true, false]);
});

test("file lock | a holder touches its lock while the work runs, so a long work is not taken for stale", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const lock = join(tempDir(t), "x.lock");
  const [inside, go] = [latch(), latch()];
  const work = withFileLock(lock, () => (inside.open(), go.opened));
  await inside.opened;
  for (let touches = 0; touches < 2; touches++) {
    const old = aged(lock);
    t.mock.timers.tick(LOCK_TOUCH_MS);
    await withinTwoSeconds((async () => { while (statSync(lock).mtimeMs <= old) await tick(LOCK_RETRY_MIN_MS); })());
  }
  go.open();
  await work;
});

test("file lock | a waiter that saw a lock stale does not take the fresh lock another waiter put there since", async (t) => {
  const lock = join(tempDir(t), "x.lock");
  const rename = fsPromises.rename;
  writeFileSync(lock, String(spawnSync(process.execPath, ["-e", ""]).pid));
  t.mock.method(fsPromises, "rename", async (...args) => {
    writeFileSync(lock, "a fresh lock");
    t.mock.restoreAll();
    return rename(...args);
  });
  let ran = false;
  const work = withFileLock(lock, async () => (ran = true));
  await tick(150);
  assert.deepEqual([ran, readFileSync(lock, "utf8")], [false, "a fresh lock"]);
  rmSync(lock);
  await withinTwoSeconds(work);
});

test("file lock | a waiter judges a lock by the file it opened, not by a fresh lock another waiter put at the path since", async (t) => {
  const lock = join(tempDir(t), "x.lock");
  const open = fsPromises.open;
  writeFileSync(lock, String(spawnSync(process.execPath, ["-e", ""]).pid));
  aged(lock);
  t.mock.method(fsPromises, "open", async (...args) => {
    const handle = await open(...args);
    t.mock.restoreAll();
    rmSync(lock);
    writeFileSync(lock, `${process.pid} fresh`);
    return handle;
  });
  let ran = false;
  const work = withFileLock(lock, async () => (ran = true));
  await tick(150);
  assert.deepEqual([ran, readFileSync(lock, "utf8")], [false, `${process.pid} fresh`]);
  rmSync(lock);
  await withinTwoSeconds(work);
});

test("file lock | a stale lock that cannot be moved aside is an error, not a loop", async (t) => {
  const lock = join(tempDir(t), "x.lock");
  writeFileSync(lock, String(spawnSync(process.execPath, ["-e", ""]).pid));
  t.mock.method(fsPromises, "rename", async () => {
    throw Object.assign(new Error("EACCES: permission denied"), { code: "EACCES" });
  });
  await assert.rejects(withinTwoSeconds(withFileLock(lock, async () => "ran")), /EACCES/);
});
