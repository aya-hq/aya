// Project IPC (electron/ipc/projects-ipc.ts) against a temp AYA_HOME: what a window reads and saves goes through
// its slice; without a window (Aya Web, remote) the whole state does.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { tmpdir } from "node:os";

const HOME = mkdtempSync(join(tmpdir(), "aya-projects-ipc-"));
process.env.AYA_HOME = join(HOME, ".aya");
const { registerProjectsIpc } = await import("../dist-electron/ipc/projects-ipc.js");
const { captureIpcHandlers } = await import("../dist-electron/ipc/web-capture.js");
const { dispatchWebInvoke } = await import("../dist-electron/web-server.js");
const { projectStateTransaction } = await import("../dist-electron/project-state-queue.js");

test.after(() => rmSync(HOME, { recursive: true, force: true }));

function setup() {
  const handlers = new Map();
  const seen = { slices: [], merges: [] };
  registerProjectsIpc({
    ipcMain: { handle: (channel, fn) => handlers.set(channel, fn) },
    senderWindow: (e) => e.win ?? null,
    stateForWindow: (state, windowId) => (seen.slices.push(windowId), { ...state, sliceOf: windowId }),
    mergeSave: (state, windowId, disk) => (seen.merges.push({ windowId, disk }), state),
  });
  return { handlers, seen, call: (channel, e = {}, ...args) => handlers.get(channel)({ sender: {}, ...e }, ...args) };
}

test("registers exactly the project channels", () => {
  assert.deepEqual([...setup().handlers.keys()].sort(), [
    "projects:create",
    "projects:create-remote",
    "projects:list",
    "projects:read-repo-config",
    "projects:save-state",
    "projects:state",
    "projects:update",
  ]);
});

test("a created project is listed; a window reads its slice, no window the whole state", async () => {
  const dir = join(HOME, "work");
  mkdirSync(dir);
  const { call, seen } = setup();
  const project = await call("projects:create", {}, "Work", dir);
  assert.equal(project.directory, dir);
  assert.ok((await call("projects:list")).some((p) => p.slug === project.slug));
  const whole = await call("projects:state", {});
  assert.equal(whole.sliceOf, undefined);
  const slice = await call("projects:state", { win: { id: 4 } });
  assert.equal(slice.sliceOf, 4);
  assert.deepEqual(seen.slices, [4]);
});

test("a window's save is merged with the state on disk; no window saves as given", async () => {
  const { call, seen } = setup();
  const state = { order: [], open: [], recent: [] };
  await call("projects:save-state", { win: { id: 5 } }, state);
  assert.equal(seen.merges.length, 1);
  assert.equal(seen.merges[0].windowId, 5);
  assert.ok(seen.merges[0].disk && Array.isArray(seen.merges[0].disk.open), "the disk state was read");
  await call("projects:save-state", {}, state);
  assert.equal(seen.merges.length, 1);
  await assert.rejects(call("projects:save-state", {}, "nope"));
});

test("a repo without .aya/project.json has no repo config; bad arguments are refused", async () => {
  const { call } = setup();
  assert.equal(await call("projects:read-repo-config", {}, HOME), null);
  await assert.rejects(call("projects:create", {}, "x", 7), /projects:create\.dir/);
  await assert.rejects(call("projects:create-remote", {}, []), /projects:create-remote\.req: expected object/);
});

test("Aya Web saves the project state through the window handler, inside its transaction", async () => {
  const ipcMain = { handle() {} }, config = createRequire(import.meta.url)("../dist-electron/config.js");
  captureIpcHandlers(ipcMain);
  // Like BrowserWindow.fromWebContents, which throws on the null sender of Aya Web's stub event.
  registerProjectsIpc({ ipcMain, senderWindow: (e) => e.sender.getOwnerBrowserWindow(), stateForWindow: (s) => s, mergeSave: (s) => s });
  const { saveProjectState } = config, order = [];
  config.saveProjectState = async () => order.push("web save");
  let release;
  const held = projectStateTransaction(() => new Promise((resolve) => (release = () => resolve(order.push("transaction done")))));
  const saved = dispatchWebInvoke("projects:save-state", [{ order: [], open: [], recent: [] }]);
  await new Promise(setImmediate);
  release();
  await Promise.all([held, saved]).finally(() => (config.saveProjectState = saveProjectState));
  assert.deepEqual(order, ["transaction done", "web save"]);
});

test("an Aya Web save goes over the disk with only what the client changed since the state it sent as its base", async () => {
  const { call } = setup(), { saveProjectState } = await import("../dist-electron/config.js");
  const base = { version: 1, order: ["a", "b", "c"], open: ["a", "b"], recent: ["a", "c"], activeProject: "a", activeTab: { a: "1", b: "2" }, singleView: {} };
  // Since the client read it, a window closed b and opened d, reordered recent, chose another pane in b, made d active
  // and showed one pane of d.
  const fromWindow = { order: ["a", "b", "c", "d"], open: ["a", "d"], recent: ["c", "a"], activeProject: "d" };
  await saveProjectState({ ...base, ...fromWindow, activeTab: { a: "1", b: "3" }, singleView: { d: "6" } });
  // The client meanwhile reordered, closed a, chose another pane in a and dropped b's, and showed one pane of c.
  const mine = { ...base, order: ["c", "b", "a"], open: ["b"], activeTab: { a: "4" }, singleView: { c: "5" } };
  await call("projects:save-state", { sender: null }, mine, base);
  assert.deepEqual(await call("projects:state", { sender: null }), {
    ...base, order: ["c", "b", "a", "d"], open: ["d"], recent: ["c", "a"], activeProject: "d", activeTab: { a: "4" }, singleView: { d: "6", c: "5" },
  });
  // Without a base (a raw WebSocket client, the remote server path) the whole state is written, as before.
  await call("projects:save-state", { sender: null }, mine);
  assert.deepEqual(await call("projects:state", { sender: null }), { ...mine, activeProject: "a" });
});

test("a project opened in Aya Web stays open through a window's save and the web's next save", async () => {
  const { WindowProjectSlices } = await import("../dist-electron/window-slices.js");
  const slices = new WindowProjectSlices(), handlers = new Map();
  registerProjectsIpc({
    ipcMain: { handle: (channel, fn) => handlers.set(channel, fn) },
    senderWindow: (e) => e.win ?? null,
    stateForWindow: (state, id) => slices.stateForWindow(state, id, true),
    mergeSave: (state, id, disk) => slices.mergeSave(state, id, disk),
  });
  const call = (channel, e, ...args) => handlers.get(channel)(e, ...args);
  const [win, web] = [{ sender: {}, win: { id: 1 } }, { sender: null }];
  const read = { version: 1, order: ["a", "b"], open: ["a"], recent: [], activeProject: "a", activeTab: {}, singleView: {} };
  await call("projects:save-state", web, read);
  await call("projects:state", win);
  const opened = { ...read, open: ["a", "b"] };
  await call("projects:save-state", web, opened, read);
  await call("projects:save-state", win, { ...read, activeTab: { a: "1" } });
  assert.deepEqual((await call("projects:state", web)).open, ["a", "b"]);
  await call("projects:save-state", web, { ...opened, activeTab: { b: "2" } }, opened);
  assert.deepEqual(await call("projects:state", web), { ...opened, activeTab: { a: "1", b: "2" } });
});

test("Aya Web keeps the base it sends until a save of the project state succeeds", async () => {
  const { createWebAya } = createRequire(import.meta.url)("../dist-test/web/bridge.js");
  const bases = [];
  const aya = createWebAya({
    hello: {},
    invoke: async (channel, args) => {
      if (channel === "projects:state") return "read";
      bases.push(args[1]);
      if (bases.length === 1) throw new Error("disk full");
    },
    onEvent: () => () => {},
  });
  await aya.listProjectState();
  await assert.rejects(aya.saveProjectState("closed x"), /disk full/);
  await aya.saveProjectState("closed x");
  await aya.saveProjectState("closed y");
  assert.deepEqual(bases, ["read", "read", "closed x"]);
});
