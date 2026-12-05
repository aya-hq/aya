// A project's sessions count as saved only once the save succeeds: a failed save is tried again, and a
// save under way is not started twice. React is replaced by just enough of a hook runtime for one hook.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { join } from "node:path";

const MODULE = join(process.cwd(), "dist-test", "hooks", "useProjectPersistence.js");
let slots = [], at = 0, render = () => {};
const fakeReact = {
  useRef: (value) => (slots[at] ??= { current: value }, slots[at++]),
  useState(value) {
    const slot = (slots[at++] ??= { value });
    return [slot.value, (next) => { slot.value = typeof next === "function" ? next(slot.value) : next; render(); }];
  },
  useEffect(effect, deps) {
    const previous = slots[at];
    slots[at++] = deps;
    if (!previous || deps.some((dep, i) => !Object.is(dep, previous[i]))) effect();
  },
  useCallback: (fn) => fn,
};
const require = createRequire(import.meta.url), reactId = createRequire(MODULE).resolve("react");
require.cache[reactId] = { id: reactId, filename: reactId, loaded: true, exports: fakeReact };
const { saveChangedSessions, useProjectSessionPersistence } = await import(MODULE);
delete require.cache[reactId];
const settle = () => new Promise((resolve) => setImmediate(resolve));
const terminals = { a: { id: "a", projectSlug: "p", sessionId: "s1" } };

test("a failed session save is forgotten and saved again on the next run", async (t) => {
  t.mock.method(console, "error", () => {});
  const saved = new Map();
  let fail = true, saves = 0, retries = 0;
  const run = () => saveChangedSessions(saved, terminals, async () => { saves++; if (fail) throw Error("disk full"); }, () => retries++);
  run(); run();
  await settle();
  assert.deepEqual({ saves, retries, saved: saved.has("p") }, { saves: 1, retries: 1, saved: false });
  fail = false;
  run(); await settle(); run();
  assert.deepEqual({ saves, retries, saved: saved.has("p") }, { saves: 2, retries: 1, saved: true });
});

test("the hook saves a project's sessions again after a rejected save, with no other change", async (t) => {
  t.mock.method(console, "error", () => {});
  t.mock.timers.enable({ apis: ["setTimeout"] });
  globalThis.window = globalThis;
  t.after(() => { delete globalThis.window; });
  const calls = [];
  const options = { terminals, didBootstrap: true, terminalsRef: { current: terminals }, persistProject: async (...args) => { if (calls.push(args) === 1) throw Error("disk full"); } };
  slots = []; render = () => { at = 0; useProjectSessionPersistence(options); };
  render(); await settle();
  assert.deepEqual(calls, [["p", terminals]]);
  t.mock.timers.runAll(); await settle();
  assert.deepEqual(calls, [["p", terminals], ["p", terminals]]);
});
