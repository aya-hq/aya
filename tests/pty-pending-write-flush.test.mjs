// Each queued chunk answers with its own write: a failed flush is not delivery, live PTY or not.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
// Before the imports: the PTY owner reads $AYA_HOME at load, else this writes the user's real ~/.aya.
process.env.AYA_HOME = mkdtempSync(`${tmpdir()}/aya-pending-flush-test-`);
const { spawnPty, writePty, killPty } = await import("../dist-electron/pty-core.js");
const { OwnerPty } = await import("../dist-electron/pty-owner-adapter.js");
const sink = { sendPtyEvent() {}, isDestroyed: () => false };

test("a queued chunk whose flush write fails reports false; its neighbours still report true", async () => {
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  const prepare = async (r, cwd) => (await gate, { argv: ["/bin/cat"], env: {}, command: "cat", launch: { command: "cat", cwd }, ownSessionId: null, spawnedAt: Date.now() });
  const write = OwnerPty.prototype.writeAsync;
  OwnerPty.prototype.writeAsync = function (data, check) { return data === "lost" ? Promise.reject(new Error("planted")) : write.call(this, data, check); };
  try {
    const spawn = spawnPty({ ptyId: "flush", command: "cat", cwd: tmpdir(), cols: 80, rows: 24 }, sink, { prepare });
    const outcomes = Promise.all(["before", "lost", "after"].map((chunk) => writePty("flush", chunk)));
    release();
    await spawn;
    assert.deepEqual(await outcomes, [true, false, true]);
  } finally {
    OwnerPty.prototype.writeAsync = write;
    killPty("flush");
  }
});
