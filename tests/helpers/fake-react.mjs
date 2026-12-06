// Just enough of React to run a hook or component without a DOM: hook slots
// per call order, Object.is deps, effects queued during render and run by the
// caller. Shared by the hook tests that drive a dist-test module.
import { createRequire } from "node:module";

let rendering = null;
const changed = (previous, deps) => !previous || previous.deps.length !== deps.length || !previous.deps.every((value, i) => Object.is(value, deps[i]));
const slot = () => rendering.index++;
const fakeReact = {
  useState(initial) {
    const h = rendering, index = slot();
    if (!h.slots[index]) {
      const state = { value: typeof initial === "function" ? initial() : initial };
      state.set = (next) => { state.value = typeof next === "function" ? next(state.value) : next; };
      h.slots[index] = state;
    }
    return [h.slots[index].value, h.slots[index].set];
  },
  useCallback(fn, deps) { return fakeReact.useMemo(() => fn, deps); },
  useMemo(factory, deps) {
    const h = rendering, index = slot();
    if (changed(h.slots[index], deps)) h.slots[index] = { value: factory(), deps };
    return h.slots[index].value;
  },
  useRef(initial) {
    const h = rendering;
    return h.slots[slot()] ??= { current: initial };
  },
  useEffect(effect, deps) {
    const h = rendering, index = slot(), previous = h.slots[index];
    if (changed(previous, deps)) h.pendingEffects.push(() => {
      previous?.cleanup?.();
      h.slots[index] = { deps, cleanup: effect() };
    });
  },
};
const jsxRuntime = {
  Fragment: Symbol.for("react.fragment"),
  jsx: (type, props) => ({ type, props }),
  jsxs: (type, props) => ({ type, props }),
};

/** Imports `modulePath` with React (and react/jsx-runtime) replaced by the fakes. */
export async function importWithFakeReact(modulePath) {
  const resolve = createRequire(modulePath).resolve;
  const require = createRequire(import.meta.url);
  const ids = [[resolve("react"), fakeReact], [resolve("react/jsx-runtime"), jsxRuntime]];
  const saved = ids.map(([id]) => require.cache[id]);
  for (const [id, exports] of ids) require.cache[id] = { id, filename: id, loaded: true, exports };
  try { return await import(modulePath); }
  finally { ids.forEach(([id], i) => { if (saved[i]) require.cache[id] = saved[i]; else delete require.cache[id]; }); }
}

/** A fresh hook state for `renderWith`. */
export const hookState = () => ({ index: 0, slots: [], pendingEffects: [], result: null });

/** Renders `fn` against `state`, then runs the effects the render queued. */
export function renderWith(state, fn) {
  state.index = 0;
  rendering = state;
  try { state.result = fn(); }
  finally { rendering = null; }
  for (const effect of state.pendingEffects.splice(0)) effect();
  return state.result;
}
