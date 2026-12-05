import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

// The queue lives in React state and drains in an effect; here each render's effects are kept and run when React
// would, so the order of a commit, the open finishing and that commit's effect is fixed.
const react = createRequire(import.meta.url)("react");
const { useOpenQueue } = await import("../dist-test/hooks/useOpenQueue.js");

test("an effect of a commit made while an open ran does not start that open again once it finished", async () => {
  let send;
  let effects;
  const hooks = [];
  globalThis.window = { aya: { onOpenProject: (handler) => ((send = handler), () => {}) } };
  react.useRef = (current) => (hooks[hooks.i++] ??= { current });
  react.useState = (value) => {
    const slot = (hooks[hooks.i++] ??= [value, (update) => (slot[0] = update(slot[0]))]);
    return [...slot];
  };
  react.useEffect = (effect) => effects.push(effect);
  // Renders the hook; returns what it gave and the drain effect of that commit.
  const commit = () => {
    hooks.i = 0;
    effects = [];
    return [useOpenQueue(true), effects.at(-1)];
  };
  const opened = [];
  const finish = [];
  const [{ openProjectRef }] = commit();
  openProjectRef.current = (dir) => (opened.push(dir), new Promise((done) => finish.push(done)));
  effects[0](); // subscribe to opens
  send("burst-0");
  commit()[1]();
  send("burst-1");
  send("burst-1");
  // This commit's effect runs only after the first open finished, as in the failing runs.
  const late = commit()[1];
  finish.shift()();
  await new Promise(setImmediate);
  late();
  for (let i = 0; i < 3; i++) {
    commit()[1]();
    finish.shift()?.();
    await new Promise(setImmediate);
  }
  assert.deepEqual(opened, ["burst-0", "burst-1", "burst-1"]);
});
