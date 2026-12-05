import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

// React's hooks are replaced so the order of a commit, the open finishing and that commit's effect is fixed.
const react = createRequire(import.meta.url)("react");
const { useOpenQueue } = await import("../dist-test/hooks/useOpenQueue.js");

test("an effect of a commit made while an open ran does not start that open again once it finished", async () => {
  let send, effects, slots = [], opened = [], finish = [];
  globalThis.window = { aya: { onOpenProject: (h) => ((send = h), () => {}) } };
  react.useRef = (current) => slots[slots.i++] ??= { current };
  react.useState = (v) => { const s = slots[slots.i++] ??= [v, (u) => (s[0] = u(s[0]))]; return [...s]; };
  react.useEffect = (fn) => effects.push(fn);
  const commit = () => { slots.i = 0; effects = []; const hook = useOpenQueue(true); return Object.assign(effects.at(-1), hook); };
  commit().openProjectRef.current = (dir) => (opened.push(dir), new Promise((done) => finish.push(done)));
  effects[0]();
  send("burst-0"); commit()(); send("burst-1"); send("burst-1");
  const late = commit();
  finish.shift()(); await new Promise(setImmediate); late();
  for (let i = 0; i < 3; i++) { commit()(); finish.shift()?.(); await new Promise(setImmediate); }
  assert.deepEqual(opened, ["burst-0", "burst-1", "burst-1"]);
});
