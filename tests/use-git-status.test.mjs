// useGitStatus' worktree list belongs to the project it was read for: after a
// project switch the previous project's list must not drop the new project's pin.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { hookState, importWithFakeReact, renderWith } from "./helpers/fake-react.mjs";

const { useGitStatus } = await importWithFakeReact(join(process.cwd(), "dist-test", "hooks", "useGitStatus.js"));
const projects = [{ slug: "a", directory: "/a" }, { slug: "b", directory: "/b" }];
const worktree = (path) => ({ path, branch: path, prunable: false, bare: false });
const settle = () => new Promise((resolve) => setImmediate(resolve));

test("switching back to a project keeps its pin while that project's worktrees are still being read", async (t) => {
  const reads = { "/a": [Promise.resolve([worktree("/a"), worktree("/a-wt")])], "/b": [Promise.resolve([worktree("/b"), worktree("/b-wt")])] };
  const originalWindow = globalThis.window;
  globalThis.window = { aya: { getGitWorktreeStatus: (dir) => reads[dir].shift() ?? new Promise(() => {}), getGitInfo: async () => ({ branch: "main", dirty: 0 }) } };
  t.after(() => { globalThis.window = originalWindow; });
  const state = hookState(), activeProjectIdRef = { current: "a" };
  const render = () => renderWith(state, () => useGitStatus({
    projects, activeProjectId: activeProjectIdRef.current, projectFallbacks: {}, activeTerminal: null, activeTabId: null,
    projectsRef: { current: projects }, activeProjectIdRef, findProject: (list, slug) => list.find((p) => p.slug === slug) ?? null,
    pollVisible: (refresh) => { refresh(); return () => {}; }, samePollPayload: (prev, next) => JSON.stringify(prev) === JSON.stringify(next),
  }));
  const show = async (slug, pin) => {
    activeProjectIdRef.current = slug;
    render(); await settle(); render();
    if (pin) { state.result.pinCheckout(pin); render(); }
    return state.result;
  };
  await show("a", "/a-wt");
  await show("b", "/b-wt");
  const back = await show("a");
  assert.deepEqual(back.worktrees, [], "project b's worktrees are not shown for project a");
  assert.deepEqual(render().pinnedCheckout, { a: "/a-wt", b: "/b-wt" });
});
