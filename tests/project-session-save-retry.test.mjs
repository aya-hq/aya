// A project's sessions count as saved only once the save succeeds: a failed save is tried again, and a
// save under way is not started twice.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";

const { saveChangedSessions } = await import(join(process.cwd(), "dist-test", "hooks", "useProjectPersistence.js"));
const settle = () => new Promise((resolve) => setImmediate(resolve));

test("a failed session save is forgotten and saved again on the next run", async (t) => {
  t.mock.method(console, "error", () => {});
  const saved = new Map(), terminals = { a: { id: "a", projectSlug: "p", sessionId: "s1" } };
  let fail = true, saves = 0, retries = 0;
  const run = () => saveChangedSessions(saved, terminals, async () => { saves++; if (fail) throw Error("disk full"); }, () => retries++);
  run(); run();
  await settle();
  assert.deepEqual({ saves, retries, saved: saved.has("p") }, { saves: 1, retries: 1, saved: false });
  fail = false;
  run(); await settle(); run();
  assert.deepEqual({ saves, retries, saved: saved.has("p") }, { saves: 2, retries: 1, saved: true });
});
