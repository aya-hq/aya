// Each queued chunk answers as a live write would: true, or its own write's error, never a live PTY's say-so.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
// Before the imports: the PTY owner reads $AYA_HOME at load, else this writes the user's real ~/.aya.
process.env.AYA_HOME = mkdtempSync(`${tmpdir()}/aya-pending-flush-test-`);
const { spawnPty, writePty, killPty } = await import("../dist-electron/pty-core.js");
const { OwnerPty } = await import("../dist-electron/pty-owner-adapter.js");
let shown = "";
const sink = { sendPtyEvent: (e) => { if (e.type === "data") shown += e.chunk; }, isDestroyed: () => false };

test("a queued chunk cut off mid-write rejects with that write's error; its neighbours arrive in order", async () => {
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  const prepare = async (r, cwd) => (await gate, { argv: ["/bin/cat"], env: {}, command: "cat", launch: { command: "cat", cwd }, ownSessionId: null, spawnedAt: Date.now() });
  const write = OwnerPty.prototype.writeAsync;
  const cut = Object.assign(new Error("planted: some bytes may have reached it"), { code: "PTY_HOST_INPUT_UNCERTAIN" });
  OwnerPty.prototype.writeAsync = function (data, check) { return data === "lost" ? write.call(this, "lo", check).then(() => Promise.reject(cut)) : write.call(this, data, check); };
  try {
    const spawn = spawnPty({ ptyId: "flush", command: "cat", cwd: tmpdir(), cols: 80, rows: 24 }, sink, { prepare });
    const outcomes = Promise.allSettled(["before", "lost", "after"].map((chunk) => writePty("flush", chunk)));
    release();
    await spawn;
    assert.deepEqual((await outcomes).map((o) => o.value ?? o.reason), [true, cut, true]);
    for (let i = 0; i < 500 && !shown.includes("beforeloafter"); i++) await new Promise((resolve) => setTimeout(resolve, 10));
    assert.match(shown, /beforeloafter/, "the pane got what was written, in queue order");
  } finally {
    OwnerPty.prototype.writeAsync = write;
    killPty("flush");
  }
});
