// TUI artifacts kept on disk per pane (electron/tui-artifacts.ts), the pane header's IPC (ipc/tui-artifacts-ipc.ts)
// and the panes' list merge (hooks/useTuiArtifacts.ts).
import assert from "node:assert/strict";
import test, { after } from "node:test";
import { mkdtemp, readdir, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { closeSync, constants, openSync } from "node:fs";

const home = await mkdtemp(join(tmpdir(), "aya-tui-art-"));
process.env.AYA_HOME = join(home, "aya");
after(() => rm(home, { recursive: true, force: true }));
const { TuiArtifactStore, paneTuiArtifacts, tuiArtifactStore, DEFAULT_TUI_ARTIFACTS_DIR } = await import("../dist-electron/tui-artifacts.js");
const { registerTuiArtifactsIpc } = await import("../dist-electron/ipc/tui-artifacts-ipc.js");
const { withArtifact, withoutArtifacts } = await import("../dist-test/hooks/useTuiArtifacts.js");

const metric = (title, value = "1", artifactId) => ({ kind: "metric", title, value, description: "d", ...(artifactId ? { artifactId } : {}) });
let dirs = 0;
const freshDir = () => join(home, `store-${dirs++}`);

test("a pane's artifacts survive a restart, revisions and order included; panes stay apart", async () => {
  const dir = freshDir();
  let clock = 1000;
  const first = new TuiArtifactStore({ dir, now: () => clock++ });
  const a = (await first.present(metric("A"), "t1")).stored.artifact;
  await first.present(metric("B"), "t1");
  await first.present(metric("A", "2", a.id), "t1");
  await first.present({ kind: "table", title: "T", columns: ["x"], rows: [["1"]] }, "t2");
  await first.present(metric("outside"));
  await first.flush();
  assert.equal((await readdir(dir)).length, 2, "one file per pane; an artifact from outside any pane is not kept");
  const second = new TuiArtifactStore({ dir });
  await second.load();
  assert.deepEqual(second.list("t1").map((i) => [i.artifact.title, i.artifact.revision]), [["A", 2], ["B", 1]]);
  assert.deepEqual(second.list("t2").map((i) => i.artifact.kind), ["table"]);
  // Updating a kept artifact after the restart keeps its id and bumps its revision.
  const again = await second.present(metric("A", "3", a.id), "t1");
  assert.equal(again.stored.artifact.revision, 3);
  await assert.rejects(second.present(metric("A", "4", a.id), "t2"), /another pane/);
});

test("on disk a pane keeps its newest artifacts within the count and byte limits", async () => {
  const dir = freshDir();
  const store = new TuiArtifactStore({ dir, perPane: 3, fileLimit: 1500 });
  for (let i = 0; i < 5; i++) await store.present(metric(`m${i}`), "t");
  await store.present({ kind: "html", title: "big", html: `<p>${"x".repeat(1200)}</p>` }, "t");
  await store.flush();
  assert.equal(store.list("t").length, 6, "memory keeps them all");
  const reread = new TuiArtifactStore({ dir });
  await reread.load();
  // The 1.2 kB widget plus two metrics would pass 1500 bytes, so the oldest go first.
  const kept = reread.list("t").map((i) => i.artifact.title);
  assert.equal(kept[0], "big");
  assert.ok(kept.length < 3 && kept.length >= 1, String(kept));
});

test("a damaged or foreign file is skipped, an invalid artifact is dropped, forget deletes the file", async () => {
  const dir = freshDir();
  const store = new TuiArtifactStore({ dir });
  const good = (await store.present(metric("good"), "t1")).stored.artifact;
  await store.flush();
  const [name] = await readdir(dir);
  const file = JSON.parse(await readFile(join(dir, name), "utf8"));
  file.items.push({ artifact: { id: "bad", kind: "image", title: "x", path: "a.png", dataUrl: "javascript:alert(1)" }, updatedAt: 1 });
  await writeFile(join(dir, name), JSON.stringify(file));
  await writeFile(join(dir, "0".repeat(64) + ".json"), "{not json");
  // A file whose name is not its pane's: someone else's, never loaded.
  await writeFile(join(dir, "1".repeat(64) + ".json"), JSON.stringify({ terminalId: "t9", items: file.items }));
  const reread = new TuiArtifactStore({ dir });
  await reread.load();
  assert.deepEqual(reread.list().map((i) => i.artifact.id), [good.id]);
  await reread.forget("t1");
  assert.ok(!(await readdir(dir)).includes(name));
});

test("prune drops panes that are gone only once their artifacts are old", async () => {
  const dir = freshDir();
  let clock = Date.now();
  const store = new TuiArtifactStore({ dir, now: () => clock });
  await store.present(metric("live"), "live");
  await store.present(metric("gone"), "gone");
  await store.flush();
  await store.prune(new Set(["live"]));
  assert.equal(store.list("gone").length, 1, "a recent artifact of a pane missing from the list stays");
  clock += 8 * 24 * 60 * 60 * 1000;
  await store.prune(new Set(["live"]));
  assert.equal(store.list("gone").length, 0);
  assert.equal(store.list("live").length, 1);
  // A stray old file nobody loaded goes too.
  const stray = join(dir, "2".repeat(64) + ".json");
  await writeFile(stray, "{}");
  const old = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
  await utimes(stray, old, old);
  await store.prune(new Set(["live"]));
  assert.deepEqual((await readdir(dir)).length, 1);
});

test("paneTuiArtifacts gives the shared store's pane artifacts, full content, newest first", async () => {
  const store = tuiArtifactStore();
  assert.equal(DEFAULT_TUI_ARTIFACTS_DIR, join(home, "aya", "tui-artifacts"));
  await store.present(metric("one"), "pane-x");
  await store.present({ kind: "table", title: "two", columns: ["a"], rows: [["b"]] }, "pane-x");
  await store.present(metric("other"), "pane-y");
  const got = await paneTuiArtifacts("pane-x");
  assert.deepEqual(got.map((a) => a.title), ["two", "one"]);
  assert.deepEqual(got[0].rows, [["b"]]);
  await store.flush();
});

test("IPC serves only artifacts the pane can see and broadcasts each change with opened", async () => {
  const handlers = new Map(), sent = [], calls = [], sender = { id: 7 };
  const store = new TuiArtifactStore();
  registerTuiArtifactsIpc({
    ipcMain: { handle: (c, h) => handlers.set(c, h) }, store, broadcast: (c) => sent.push(c),
    openWindow: (a) => calls.push(["window", a.id]),
    openBrowser: async (a) => { calls.push(["browser", a.id]); },
    save: async (a, contents) => { calls.push(["save", a.id, contents.id]); return true; },
    previewUrl: (a, contents) => `preview:${contents.id}:${a.id}`,
    onContent: (contents) => calls.push(["content", contents.id]),
  });
  const call = (channel, ...args) => handlers.get(`tui-artifacts:${channel}`)({ sender }, ...args);
  const a = (await store.present(metric("A"), "p1", true)).stored.artifact;
  await store.present(metric("A", "2", a.id), "p1", false);
  await store.present(metric("free"));
  assert.deepEqual(sent.map((c) => [c.terminalId, c.artifact.revision, c.updated, c.opened]), [["p1", 1, false, true], ["p1", 2, true, false]]);
  const list = await call("list", "p1", "p");
  assert.deepEqual(list.map((s) => [s.id, s.kind, s.title, s.revision]), [[a.id, "metric", "A", 2]]);
  assert.equal("value" in list[0], false);
  assert.equal((await call("content", "p1", a.id)).value, "2");
  await call("open", "p1", a.id);
  await call("open-browser", "p1", a.id);
  assert.equal(await call("save", "p1", a.id), true);
  assert.deepEqual(calls, [["content", 7], ["window", a.id], ["browser", a.id], ["save", a.id, 7]]);
  await assert.rejects(call("preview", "p1", a.id), /no widget preview/);
  const page = (await store.present({ kind: "html", title: "Page", html: "<p>quarterly revenue</p>" }, "p1")).stored.artifact;
  assert.equal(await call("preview", "p1", page.id), `preview:7:${page.id}`);
  assert.deepEqual(await call("search", "p1", "revenue"), [page.id]);
  assert.deepEqual(await call("search", "p1", " "), []);
  assert.deepEqual(await call("search", "p2", "revenue"), []);
  for (const channel of ["content", "preview", "open", "open-browser", "save"]) await assert.rejects(call(channel, "p2", a.id), /no artifact/, channel);
});

test("the header list puts a new or updated artifact on top, once", () => {
  const s = (id, revision = 1) => ({ id, kind: "metric", title: id, revision, updatedAt: 0 });
  assert.deepEqual(withArtifact([s("b"), s("a")], s("a", 2)).map((a) => [a.id, a.revision]), [["a", 2], ["b", 1]]);
  assert.deepEqual(withArtifact([], s("c")).map((a) => a.id), ["c"]);
});

test("changes close together are written once, newest first within the byte limit, each item encoded once", async () => {
  const dir = freshDir();
  const store = new TuiArtifactStore({ dir, writeDelayMs: 30, fileLimit: 900 });
  let writes = 0;
  const write = store.write.bind(store);
  store.write = (pane) => { writes++; return write(pane); };
  await store.present(metric("A", "1"), "t");
  const first = (await store.present(metric("B", "0"), "t")).stored.artifact;
  for (let i = 1; i < 20; i++) await store.present(metric("B", String(i), first.id), "t");
  await store.flush();
  assert.equal(writes, 1, "one write for twenty changes");
  const stringify = JSON.stringify;
  let encoded = 0;
  JSON.stringify = (...args) => { encoded++; return stringify(...args); };
  try {
    for (let i = 0; i < 30; i++) await store.present({ kind: "html", title: `h${i}`, html: `<p>${"y".repeat(100)}</p>` }, "t");
    encoded = 0;
    await store.flush();
  } finally { JSON.stringify = stringify; }
  assert.ok(encoded <= 12, `encoded ${encoded} times for a file of a few items`);
  const reread = new TuiArtifactStore({ dir });
  await reread.load();
  assert.equal(reread.list("t")[0].artifact.title, "h29");
  assert.ok(reread.list("t").length >= 2 && reread.list("t").length < 8);
});

test("memory keeps the newest within the byte limit and tells the windows which artifacts it dropped", async () => {
  const sent = [];
  const store = new TuiArtifactStore({ memoryLimit: 600 });
  registerTuiArtifactsIpc({ ipcMain: { handle: () => {} }, store, broadcast: (c) => sent.push(c) });
  const ids = [];
  for (let i = 0; i < 4; i++) ids.push((await store.present({ kind: "html", title: `h${i}`, html: "z".repeat(200) }, i % 2 ? "p1" : "p2")).stored.artifact.id);
  const kept = store.list().map((i) => i.artifact.id);
  assert.ok(kept.length < 4 && kept[0] === ids[3], String(kept));
  const removed = sent.flatMap((c) => c.removed || []);
  assert.deepEqual(removed.sort(), ids.filter((id) => !kept.includes(id)).sort());
  const s = (id) => ({ id, kind: "metric", title: id, revision: 1, updatedAt: 0 });
  assert.deepEqual(withoutArtifacts([s("a"), s("b")], ["a"]).map((x) => x.id), ["b"]);
  const same = [s("c")];
  assert.equal(withoutArtifacts(same, ["a"]), same);
});

test("startup reads the newest pane files until they hold the kept artifacts, and no older one", { skip: process.platform === "win32" }, async () => {
  const dir = freshDir();
  let clock = Date.now() - 30_000;
  const first = new TuiArtifactStore({ dir, now: () => clock++ });
  await first.present(metric("old"), "old-pane");
  await first.flush();
  const [oldName] = await readdir(dir);
  for (let i = 0; i < 3; i++) await first.present(metric(`new${i}`), "new-pane");
  await first.flush();
  const old = new Date(Date.now() - 60_000);
  await utimes(join(dir, oldName), old, old);
  // The old pane's file becomes a FIFO: reading it would block, so a load that reads it never ends.
  await rm(join(dir, oldName));
  execFileSync("mkfifo", [join(dir, oldName)]);
  await utimes(join(dir, oldName), old, old);
  const store = new TuiArtifactStore({ dir, max: 3 });
  try {
    const loaded = await Promise.race([store.load().then(() => true), new Promise((r) => setTimeout(() => r(false), 2000))]);
    assert.equal(loaded, true, "the older file was not read");
    assert.deepEqual(store.list().map((i) => i.artifact.title), ["new2", "new1", "new0"]);
  } finally {
    const fd = openSync(join(dir, oldName), constants.O_RDWR | constants.O_NONBLOCK);
    closeSync(fd);
  }
});

test("project members can update legacy artifacts after the original pane closes and Aya restarts", async () => {
  const dir = freshDir();
  const old = new TuiArtifactStore({dir});
  const first = (await old.present(metric("Migration"), "original")).stored.artifact;
  await old.flush();
  const members = [{id:"original"}, {id:"sibling"}];
  const projects = async () => [{slug:"one", tabs:members}, {slug:"two", tabs:[{id:"foreign"}]}];
  const migrated = new TuiArtifactStore({dir, projects});
  assert.equal((await migrated.forPane("sibling"))[0].artifact.id, first.id);
  members.shift();
  const second = await migrated.present(metric("Updated","2",first.id), "sibling");
  assert.equal(second.stored.artifact.revision, 2);
  assert.deepEqual(await migrated.forPane("foreign"), []);
  await assert.rejects(migrated.present(metric("Wrong","3",first.id), "foreign"), /another project/);
  await migrated.flush();
  const restarted = new TuiArtifactStore({dir, projects});
  await restarted.prune(new Set(["sibling","foreign"]), 0);
  assert.equal((await restarted.forPane("sibling"))[0].artifact.value,"2");
});

test("a new terminal has its project's artifacts before the saved projects list it", async () => {
  const tabs = [{id:"saved"}];
  const store = new TuiArtifactStore({projects: async () => [{slug:"one", tabs}, {slug:"two", tabs:[]}]});
  const first = (await store.present(metric("Earlier"), "saved")).stored.artifact;
  store.placePane("new", "one");
  assert.deepEqual((await store.forPane("new")).map(item => item.artifact.id), [first.id]);
  assert.equal((await store.present(metric("From the new terminal"), "new")).stored.projectSlug, "one");
  assert.equal((await store.forPane("saved")).length, 2);
  // Once the saved projects list the pane, they decide.
  store.placePane("saved", "two");
  assert.equal(await store.projectOf("saved"), "one");
});
