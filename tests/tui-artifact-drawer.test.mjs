// Where an agent's artifact shows (electron/tui-artifact-route.ts), which pane the aya command came from
// (electron/control.ts), and the drawer state each window keeps (src/hooks/useArtifactDrawer.ts).
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import * as net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const { routeArtifact } = await import("../dist-electron/tui-artifact-route.js");
const { startControlServerOn } = await import("../dist-electron/control.js");
const { TuiArtifactStore } = await import("../dist-electron/tui-artifacts.js");
const drawer = await import("../dist-test/hooks/useArtifactDrawer.js");

const artifact = { id: "a1", kind: "metric", title: "A", value: "1", description: "" };
const fakeWindow = ({ destroyed = false, loading = false } = {}) => {
  const sent = [];
  return { sent, isDestroyed: () => destroyed, webContents: { isLoading: () => loading, send: (...args) => sent.push(args) } };
};
const route = async (terminalId, windows, conversation = false) => {
  const opened = [];
  const place = await routeArtifact(artifact, terminalId, {
    projectOf: async (id) => (id === "t1" ? "proj" : undefined),
    windowsOf: (slug) => (slug === "proj" ? windows : []),
    openInConversation: () => conversation,
    openWindow: (a) => opened.push(a.id),
  });
  return { place, opened };
};

test("an artifact goes to its pane's drawer, and to a window only when no window has the pane", async () => {
  const win = fakeWindow();
  assert.deepEqual(await route("t1", [win]), { place: "drawer", opened: [] });
  assert.deepEqual(win.sent, [["tui-artifacts:show", { terminalId: "t1", artifactId: "a1" }]]);
  const inWindow = { place: "window", opened: ["a1"] };
  assert.deepEqual(await route("t1", []), inWindow);
  assert.deepEqual(await route("gone", [win]), inWindow);
  assert.deepEqual(await route(undefined, [win]), inWindow);
  const unready = [fakeWindow({ loading: true }), fakeWindow({ destroyed: true })];
  assert.deepEqual(await route("t1", unready), inWindow);
  assert.deepEqual(unready.flatMap((w) => w.sent), []);
});

test("a Conversation opens its own drawer", async () => {
  const win = fakeWindow();
  assert.deepEqual(await route("t1", [win], true), { place: "drawer", opened: [] });
  assert.deepEqual(win.sent, []);
});

async function present(caller, table, paneOfThread) {
  const dir = mkdtempSync(join(tmpdir(), "aya-art-"));
  const shown = [];
  const projects = [{ slug: "p", tabs: [{ id: "starter" }, { id: "mine", sessionId: "thread-1" }] }];
  const store = new TuiArtifactStore({ projects: async () => projects });
  const stop = startControlServerOn(join(dir, "s"), {
    getWindow: () => null, listProjects: async () => projects, processTable: async () => new Map(table),
    panePid: async (id) => (id === "mine" ? 50 : null),
    tuiArtifacts: { store, paneOfThread, show: async (_a, terminalId) => { shown.push(terminalId); return terminalId ? "drawer" : "window"; } },
  });
  try {
    const reply = await new Promise((resolve, reject) => {
      const socket = net.createConnection(join(dir, "s"));
      let text = "";
      socket.setEncoding("utf8").on("data", (chunk) => (text += chunk)).on("close", () => resolve(JSON.parse(text))).on("error", reject);
      socket.write(`${JSON.stringify({ type: "artifact-present", input: { kind: "metric", title: "M", value: "1" }, open: true, caller })}\n`);
    });
    assert.equal(reply.ok, true, reply.error);
    return { shown, output: reply.output, owner: store.list()[0].terminalId };
  } finally { stop(); rmSync(dir, { recursive: true, force: true }); }
}

test("aya present is shown in the pane it ran in, not the one a shared Codex daemon names", async () => {
  const direct = [[10, { ppid: 9, command: "node aya" }], [9, { ppid: 1, command: "zsh" }]];
  const daemon = [[10, { ppid: 9, command: "node aya" }], [9, { ppid: 1, command: "codex app-server --listen unix:///x" }]];
  const plain = await present({ terminalId: "starter", pid: 10 }, direct);
  assert.deepEqual(plain.shown, ["starter"]);
  assert.match(plain.output, /opened beside this pane/);
  const byThread = await present({ terminalId: "starter", pid: 10, codexThreadId: "thread-1" }, daemon);
  assert.deepEqual([byThread.shown, byThread.owner], [["mine"], "mine"]);
  const unknown = await present({ terminalId: "starter", pid: 10, codexThreadId: "other" }, daemon);
  assert.deepEqual(unknown.shown, [undefined]);
  assert.match(unknown.output, /opened in a window/);
  const conversation = await present({ pid: 10, codexThreadId: "gui-thread" }, daemon, (id) => (id === "gui-thread" ? "starter" : undefined));
  assert.deepEqual(conversation.shown, ["starter"]);
  // No pane id at all, but the command runs under a pane's process.
  const under = await present({ pid: 10 }, [[10, { ppid: 50, command: "node aya" }], [50, { ppid: 1, command: "zsh" }]]);
  assert.deepEqual(under.shown, ["mine"]);
});

test("each pane keeps its drawer; an artifact stays unseen until its newest revision is viewed", () => {
  const handlers = {};
  const off = drawer.listenForArtifacts({
    onTuiArtifactShow: (h) => { handlers.show = h; return () => delete handlers.show; },
    onTuiArtifactsChange: (h) => { handlers.change = h; return () => delete handlers.change; },
  });
  handlers.change({ artifact: { id: "x", revision: 2 } });
  handlers.show({ terminalId: "t1", artifactId: "x" });
  assert.deepEqual(drawer.artifactDrawer("t1"), { open: true, selected: "x" });
  assert.equal(drawer.artifactDrawer("t2").open, false);
  drawer.markArtifactSeen("x", 1);
  assert.equal(drawer.unseenArtifacts().has("x"), true);
  drawer.markArtifactSeen("x", 2);
  assert.equal(drawer.unseenArtifacts().has("x"), false);
  drawer.closeArtifactDrawer("t1");
  assert.deepEqual(drawer.artifactDrawer("t1"), { open: false, selected: "x" });
  handlers.change({ artifact: { id: "y", revision: 1 }, removed: ["y"] });
  assert.equal(drawer.unseenArtifacts().has("y"), false);
  off();
  assert.deepEqual(handlers, {});
});
