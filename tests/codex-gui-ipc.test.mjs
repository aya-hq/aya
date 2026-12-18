// The Conversation GUI's IPC (electron/codex-gui-ipc.ts) as the renderer calls it: every action with the payload the
// renderer sends, against a stand-in Electron and the fake Codex, with AYA_HOME in a temp directory.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = mkdtempSync(join(tmpdir(), "aya-gui-ipc-"));
const cwd = mkdtempSync(join(tmpdir(), "aya-gui-ipc-cwd-"));
writeFileSync(join(cwd, "notes.txt"), "hello file");
test.after(() => [root, cwd].forEach((dir) => rmSync(dir, { recursive: true, force: true })));
Object.assign(process.env, { AYA_HOME: root, AYA_E2E_RUN: "1", AYA_E2E_CODEX_BIN: resolve("tests/helpers/fake-codex-gui.cjs") });

const require = createRequire(import.meta.url);
const Module = require("node:module");
const handlers = new Map();
const quit = [];
const electron = {
  app: { on: (name, fn) => name === "before-quit" && quit.push(fn) },
  BrowserWindow: { fromWebContents: () => null },
  clipboard: { readImage: () => ({ isEmpty: () => true }) },
  ipcMain: { handle: (channel, fn) => handlers.set(channel, fn), on() {} },
  protocol: { handle() {} },
};
const load = Module._load;
Module._load = function (request, ...rest) { return request === "electron" ? electron : load.call(this, request, ...rest); };
const opened = [];
const { guiPanePid, isGuiSessionBusy, registerCodexGuiIpc } = require("../dist-electron/codex-gui-ipc.js");
/** What main tells a connecting pane's agent (pane-brief guiStart); a test swaps it in and puts it back. */
let startup = async () => null;
registerCodexGuiIpc(async (url) => void opened.push(url), () => null, undefined, (paneId, binding) => startup(paneId, binding));
Module._load = load;
// The fake agents stop as on a quit.
test.after(() => quit.forEach((fn) => fn({ defaultPrevented: false })));

const frame = {};
const events = [];
const sender = { id: 1, mainFrame: frame, on() {}, once() {}, send: (_channel, id, payload) => events.push({ id, ...payload }), isDestroyed: () => false };
const called = new Set();
const call = (id, action, value) => (called.add(action), handlers.get("codex-gui")({ senderFrame: frame, sender }, id, action, value));
/** What the action answers: its result, or the message it was refused with. */
const answer = (id, action, value) => call(id, action, value).then((result) => ({ result }), (error) => ({ error: error.message }));
const artifact = { id: "none", revision: undefined };

test("a pane that has not connected: what each action answers", async () => {
  const id = "idle";
  const disconnected = { error: "Panel is disconnected" };
  for (const [action, value, expected] of [
    ["load", { cwd, configDir: undefined, agent: "codex" }, { result: null }],
    ["history", { historyPage: true, query: "", offset: 0 }, disconnected],
    ["persist", { messages: [] }, { error: "Conversation has not connected yet" }],
    ["switch-conversation", { conversationId: undefined, view: null }, disconnected],
    ["artifact-search", "", { result: [] }],
    ["artifact-content", artifact, { error: "Artifact is no longer available" }],
    ["artifact-preview", artifact, { error: "This artifact has no widget preview" }],
    ["open-artifact", artifact, { error: "This artifact has no browser preview" }],
    ["open-artifact-browser", artifact, { error: "This artifact has no browser preview" }],
    ["save-artifact", artifact, { error: "Artifact is no longer available" }],
    ["diff-turn", {}, disconnected],
    ["diff-commits", { since: null }, disconnected],
    ["diff-commit", { sha: "abc" }, disconnected],
    ["servers", undefined, disconnected],
    ["stop-server", 1, disconnected],
    ["open-server", 4321, disconnected],
    ["models", undefined, disconnected],
    ["skills", undefined, disconnected],
    ["prompt-suggestions", true, disconnected],
    ["steer", "more", disconnected],
    ["set-permission-mode", "supervised", disconnected],
    ["pick-attachments", undefined, disconnected],
    ["adopt-attachments", { from: "other", ids: [] }, disconnected],
    ["paste-image", undefined, disconnected],
    ["paste-text", { text: "a" }, disconnected],
    ["attach-image-data", { name: "a.png", data: "" }, disconnected],
    ["attach-image-url", "https://example.com/a.png", disconnected],
    ["workspace-files", undefined, disconnected],
    ["harness-commands", undefined, disconnected],
    ["send", { text: "hello", attachmentIds: [] }, disconnected],
    ["edit-from-here", { phase: "check", target: { codexTurn: "turn" } }, disconnected],
    ["interrupt", undefined, disconnected],
    ["stop-subagent", "agent", disconnected],
    ["list-subagents", undefined, disconnected],
    ["subagent-context", "agent", disconnected],
    ["message-subagent", { id: "agent", text: "hello" }, disconnected],
    ["read-linked-file", "notes.txt", disconnected],
    ["image", "x.png", disconnected],
    ["command", { name: "compact", argument: "" }, disconnected],
    ["respond", { id: "r", value: { decision: "accept" } }, disconnected],
    ["detach-for-terminal", undefined, { result: { threadId: undefined } }],
    ["close", undefined, { result: undefined }],
    ["retain-pane", undefined, { result: undefined }],
    ["dispose-pane", undefined, { result: undefined }],
    ["adopt-terminal-session", { cwd, configDir: undefined, command: "codex", agent: "codex", sessionId: undefined }, { result: { resumed: false } }],
    ["dispose-pane", undefined, { result: undefined }],
  ]) assert.deepEqual(await answer(id, action, value), expected, action);
});

test("a connected pane: what each action answers", async () => {
  const id = "live";
  const connection = await call(id, "connect", { cwd, configDir: undefined, agent: "codex", unsafeMode: false, permissionMode: undefined, promptSuggestions: false });
  assert.deepEqual({ ...connection, threadId: typeof connection.threadId }, { threadId: "string", model: "fake-codex", permissionMode: "auto-accept-edits", unsafeMode: false, attachmentIds: [] });
  const pasted = await call(id, "paste-text", { text: "first\nsecond" });
  assert.deepEqual({ ...pasted, id: typeof pasted.id }, { id: "string", name: `pasted-text-${pasted.id.slice(0, 4)}.txt (2 lines)`, path: join(root, "gui-attachments", `${pasted.id}.txt`), image: false });
  assert.equal(readFileSync(pasted.path, "utf8"), "first\nsecond");
  for (const [action, value, expected] of [
    ["connect", { cwd, agent: "codex" }, { error: "Panel already connected" }],
    ["load", { cwd, agent: "codex" }, { error: "Close the current connection before loading another conversation" }],
    ["adopt-terminal-session", { cwd, agent: "codex" }, { error: "Close the current connection before switching" }],
    ["skills", undefined, { result: [{ name: "fake-deploy", description: "Deploy to staging" }, { name: "lint-fix", description: "Fix lint errors" }] }],
    ["prompt-suggestions", true, { result: undefined }],
    ["servers", undefined, { result: [] }],
    ["stop-server", 0, { error: "Invalid process id" }],
    ["open-server", 4321, { result: undefined }],
    ["open-server", 0, { error: "Invalid port" }],
    ["steer", "more", { error: "There is no active turn to steer" }],
    ["set-permission-mode", "supervised", { result: { permissionMode: "supervised" } }],
    ["set-permission-mode", "plan", { error: "This agent cannot change its permission mode in the conversation" }],
    ["pick-attachments", undefined, { error: "Window is closed" }],
    ["paste-image", undefined, { result: null }],
    ["paste-text", { text: "" }, { error: "Pasted text must be between 1 byte and 8 MiB" }],
    ["adopt-attachments", { from: id, ids: [pasted.id] }, { result: [pasted] }],
    ["adopt-attachments", { from: id, ids: ["gone"] }, { error: "The attached files are no longer available" }],
    ["send", { text: "hello", attachmentIds: [pasted.id], model: undefined, effort: undefined }, { result: { rewind: { codexTurn: "turn" } } }],
    ["send", { text: "hello", attachmentIds: ["gone"] }, { error: "Please reattach this file after reconnecting" }],
    ["interrupt", undefined, { result: undefined }],
    ["stop-subagent", "agent", { error: "This subagent is not running" }],
    ["list-subagents", undefined, { result: { version: 0, agents: [] } }],
    ["subagent-context", "agent", { result: null }],
    ["message-subagent", { id: "agent", text: "hello" }, { error: "This subagent no longer has an active turn" }],
    ["read-linked-file", "notes.txt", { result: { path: "notes.txt", line: 1, firstLine: 1, totalLines: 1, lines: ["hello file"] } }],
    ["command", { name: "help", argument: "" }, { error: "Unsupported command /help. Use /goal, /btw or /compact. Other CLI commands remain available in Terminal mode." }],
    ["respond", { id: "r", value: { decision: "accept" } }, { error: "This request has already ended" }],
    ["edit-from-here", { phase: "check", target: {} }, { error: "This message cannot be edited: Codex did not report its turn" }],
    ["diff-turn", { start: undefined, end: undefined }, { error: "This folder is not in a git repository." }],
    ["diff-commits", { since: null }, { error: "This folder is not in a git repository." }],
    ["diff-commit", { sha: "abc" }, { error: "This folder is not in a git repository." }],
    ["artifact-search", "anything", { result: [] }],
    ["persist", { messages: [{ type: "user", text: "hello" }] }, { result: { revision: 1 } }],
    ["persist", { prompt: "draft" }, { result: { revision: 2 } }],
    ["history", { historyPage: true, query: "native", offset: 0 }, { result: { rows: [{ id: "codex:native-history", title: "Native CLI conversation", updatedAt: 1234567890000, current: false }], hasMore: false } }],
    ["history", { historyPage: true, query: "nothing like it", offset: 0, view: { prompt: "draft" } }, { result: { rows: [], hasMore: false } }],
    ["nope", undefined, { error: "Unknown GUI action" }],
  ]) assert.deepEqual(await answer(id, action, value), expected, `${action} ${JSON.stringify(value)}`);
  assert.deepEqual(opened, ["http://localhost:4321/"]);
  assert.match(events.find((event) => event.id === id && event.method === "fixture/turn").params.input[0].text, /^hello\n\nAttached files \(selected by the user\):\n".*\.txt"$/);
  assert.equal((await call(id, "models")).data[0].id, "fake-codex");
  const again = await call(id, "reconnect", { view: { prompt: "draft" }, unsafeMode: false, permissionMode: "supervised", promptSuggestions: false });
  assert.deepEqual({ ...again, threadId: typeof again.threadId }, { threadId: "string", model: "fake-codex", permissionMode: "supervised", unsafeMode: false, attachmentIds: [pasted.id] });
  const detached = await call(id, "detach-for-terminal", { prompt: "draft" });
  assert.equal(typeof detached.threadId, "string");
  assert.deepEqual(await answer(id, "models"), { error: "Panel is disconnected" });
});

test("a steer sent right after a send goes into the turn that send starts, not before it", async () => {
  const id = "steer-early";
  await call(id, "connect", { cwd, configDir: undefined, agent: "codex", unsafeMode: false, permissionMode: undefined, promptSuggestions: false });
  const sending = call(id, "send", { text: "wait", attachmentIds: [] });
  assert.equal(isGuiSessionBusy(id), true, "busy for Quit while the send's snapshots are taken");
  assert.deepEqual(await answer(id, "steer", "more"), { result: { turnId: "turn" } });
  await sending;
  await call(id, "interrupt");
});

test("a command sent right after a send sees the turn that send starts, not the idle session before it", async () => {
  const id = "command-early";
  await call(id, "connect", { cwd, configDir: undefined, agent: "codex", unsafeMode: false, permissionMode: undefined, promptSuggestions: false });
  const sending = call(id, "send", { text: "wait", attachmentIds: [] });
  // Before the fix /btw ran while the send was still taking its snapshots, took the idle path and answered from the
  // previous turn instead of forking the running one.
  const side = await answer(id, "command", { name: "btw", argument: "what are you doing?" });
  assert.equal(side.result?.text, "A forked side answer");
  await sending;
  await call(id, "interrupt");
});

test("a restart right after a send: the turn that send starts never reaches the pane the restart ended", async () => {
  const id = "restart-early";
  await call(id, "connect", { cwd, configDir: undefined, agent: "codex", unsafeMode: false, permissionMode: undefined, promptSuggestions: false });
  const from = events.length;
  const sending = call(id, "send", { text: "wait", attachmentIds: [] });
  // The pane has ended the session (Stop showed at once); the send is still taking its snapshots.
  await call(id, "reconnect", { stopCurrentTurn: true, view: { messages: [{ type: "user", text: "wait" }] } });
  await sending;
  const seen = events.slice(from).filter((e) => e.id === id).map((e) => e.method);
  assert.equal(seen.includes("turn/started"), false, `events after the restart began: ${seen.join(", ")}`);
  await call(id, "close");
});

test("only an explicit restart can replace a running session and resumes the same thread", async () => {
  const id = "restart-running";
  const first = await call(id, "connect", { cwd, agent: "codex" });
  await call(id, "send", { text: "wait", attachmentIds: [] });
  assert.deepEqual(await answer(id, "reconnect", {}), { error: "Stop the current turn before reconnecting" });
  assert.equal(isGuiSessionBusy(id), true);
  const resumed = await call(id, "reconnect", { stopCurrentTurn: true, view: { messages: [{ type: "user", text: "wait" }] } });
  assert.equal(resumed.threadId, first.threadId);
  assert.equal(isGuiSessionBusy(id), false);
});

test("a connected pane switched to another conversation is closed; close and retain keep their answers", async () => {
  await call("switch", "connect", { cwd, agent: "codex" });
  assert.deepEqual(await answer("switch", "switch-conversation", { conversationId: undefined, view: { prompt: "draft" } }), { result: undefined });
  assert.deepEqual(await answer("switch", "history", { historyPage: true }), { error: "Panel is disconnected" });
  await call("closed", "connect", { cwd, agent: "codex" });
  assert.deepEqual(await answer("closed", "close", { prompt: "draft" }), { result: undefined });
  assert.deepEqual(await answer("closed", "models"), { error: "Panel is disconnected" });
  await call("kept", "connect", { cwd, agent: "codex" });
  assert.deepEqual(await answer("kept", "retain-pane", { prompt: "draft" }), { result: undefined });
  assert.deepEqual(await answer("kept", "dispose-pane"), { result: undefined });
  assert.deepEqual(await answer("kept", "retain-for-recovery"), { result: undefined });
});

test("a payload of the wrong shape is refused with a plain error before its action runs", async () => {
  await call("shape", "connect", { cwd, agent: "codex" });
  const attachmentsDir = join(root, "gui-attachments");
  const files = () => existsSync(attachmentsDir) ? readdirSync(attachmentsDir).length : 0;
  const before = files();
  for (const [action, value] of [
    ["connect", undefined],
    ["reconnect", { stopCurrentTurn: "true" }],
    ["load", { cwd: 1 }],
    ["history", { query: "x" }],
    ["persist", "view"],
    ["adopt-terminal-session", { agent: "codex" }],
    ["artifact-content", "none"],
    ["diff-commit", {}],
    ["stop-server", "1"],
    ["open-server", "4321"],
    ["models", "all"],
    ["prompt-suggestions", "yes"],
    ["steer", 5],
    ["adopt-attachments", { from: "shape", ids: "all" }],
    ["paste-text", { text: 5 }],
    ["send", "hello"],
    ["send", { text: "hello", attachmentIds: [1] }],
    ["edit-from-here", { phase: "check" }],
    ["command", { name: "compact" }],
    ["respond", { id: "r" }],
  ]) assert.deepEqual(await answer("shape", action, value), { error: `Invalid payload for the GUI action ${action}` }, `${action} ${JSON.stringify(value)}`);
  assert.deepEqual(await answer("shape", 7), { error: "Unknown GUI action" });
  assert.equal(files(), before);
  assert.equal(events.some((event) => event.id === "shape" && event.method === "fixture/turn"), false);
});

test("an answer of the wrong shape leaves the agent's question waiting", async () => {
  await call("ask", "connect", { cwd, agent: "codex" });
  await call("ask", "send", { text: "question" });
  while (!events.some((event) => event.method === "item/tool/requestUserInput")) await new Promise((resolve) => setTimeout(resolve, 5));
  for (const value of [{ answers: { choice: 42 } }, { answers: ["A"] }, { decision: 1 }, { note: 5 }]) {
    assert.deepEqual(await answer("ask", "respond", { id: "question", value }), { error: "Invalid payload for the GUI action respond" }, JSON.stringify(value));
  }
  assert.deepEqual(await answer("ask", "respond", { id: "question", value: { answers: { choice: "A" } } }), { result: undefined });
  assert.deepEqual(await answer("ask", "respond", { id: "question", value: { answers: { choice: "A" } } }), { error: "This request has already ended" });
});

test("every action of the shared map is one main answers, and each is pinned above", async () => {
  const { GUI_ACTIONS } = require("../shared/gui-actions.cjs");
  called.delete("nope");
  called.delete(7);
  assert.deepEqual([...called].sort(), [...GUI_ACTIONS].sort());
});

test("a Stop sent with a message still on its way reaches the turn it starts: Pi sees the prompt before the abort", async () => {
  process.env.AYA_E2E_PI_BIN = resolve("tests/helpers/fake-pi-gui.cjs");
  await call("stop-while-sending", "connect", { cwd, agent: "pi" });
  // Pi is sent the model first, so the prompt goes out only after an awaited reply.
  await Promise.all([call("stop-while-sending", "send", { text: "wait", attachmentIds: [], model: "fake-pro" }), call("stop-while-sending", "interrupt")]);
  const ended = () => events.some((event) => event.id === "stop-while-sending" && event.method === "turn/completed");
  for (let tries = 0; tries < 300 && !ended(); tries++) await new Promise((wake) => setTimeout(wake, 10));
  const order = events.filter((event) => event.id === "stop-while-sending" && ["fixture/turn", "turn/completed"].includes(event.method)).map((event) => event.method);
  assert.deepEqual(order, ["fixture/turn", "turn/completed"]);
});

test("every connect (a first open, the header's Reconnect, a Restart) asks main what the agent is told and records it only once connected", async () => {
  const id = "told";
  const asked = [];
  const recorded = [];
  startup = async (paneId, binding) => (asked.push({ paneId, ...binding }), { instructions: "ROLE NOTE", pane: null, connected: async (thread) => void recorded.push(paneId, thread) });
  try {
    const from = events.length;
    const { threadId } = await call(id, "connect", { cwd, agent: "codex" });
    assert.deepEqual(asked, [{ paneId: id, cwd, agent: "codex", resumes: false, window: undefined }]);
    // The record names the thread the agent opened: a Codex record follows the thread.
    assert.ok(threadId);
    assert.deepEqual(recorded, [id, threadId]);
    assert.equal(guiPanePid(id), undefined, "a Codex app-server cannot speak as a pane");
    const config = events.slice(from).find((e) => e.id === id && e.method === "fixture/config");
    assert.match(config.params.developerInstructions, /Aya GUI[\s\S]*\n\nROLE NOTE$/);
    await call(id, "reconnect", { view: { messages: [{ type: "user", text: "hi" }] } });
    assert.deepEqual(asked.at(-1), { paneId: id, cwd, agent: "codex", resumes: true, window: undefined });
    assert.deepEqual(recorded, [id, threadId, id, threadId]);
  } finally {
    startup = async () => null;
    await call(id, "close");
  }
});

test("a connect that fails records nothing; a startup lookup that fails still connects, telling the agent nothing", async () => {
  const recorded = [];
  startup = async () => ({ instructions: "ROLE NOTE", pane: null, connected: async () => void recorded.push("failed") });
  try {
    assert.match((await answer("told-fail", "connect", { cwd: join(cwd, "missing"), agent: "codex" })).error, /ENOENT|no such file/);
    assert.deepEqual(recorded, []);
    startup = async () => { throw new Error("projects unreadable"); };
    const from = events.length;
    await call("told-none", "connect", { cwd, agent: "codex" });
    const config = events.slice(from).find((e) => e.id === "told-none" && e.method === "fixture/config");
    assert.doesNotMatch(config.params.developerInstructions, /ROLE NOTE/);
  } finally {
    startup = async () => null;
    await call("told-none", "close");
  }
});

test("a stopped Claude drops its pane identity until reconnect and a reply clears the question", async () => {
  const { isGuiPaneConnected, isGuiPaneStopped } = require("../dist-electron/codex-gui-ipc.js");
  const { recordAgentStatus, openQuestionAt } = require("../dist-electron/agent-status.js");
  const id = "agent-exit";
  process.env.AYA_E2E_CLAUDE_BIN = resolve("tests/helpers/fake-claude-gui.cjs");
  startup = async () => ({ instructions: "", pane: { ptyId: id }, connected: async () => {} });
  try {
    await call(id, "connect", { cwd, agent: "claude" });
    recordAgentStatus(id, "waiting", Date.now(), "Which option?");
    assert.ok(openQuestionAt(id));
    await call(id, "send", { text: "suggest", attachmentIds: [] });
    assert.equal(openQuestionAt(id), null);
    const pid = guiPanePid(id);
    assert.ok(pid > 1);
    process.kill(pid, "SIGTERM");
    for (let tries = 0; tries < 300 && !isGuiPaneStopped(id); tries++) await new Promise((wake) => setTimeout(wake, 10));
    assert.equal(isGuiPaneStopped(id), true);
    assert.equal(isGuiPaneConnected(id), false);
    assert.equal(guiPanePid(id), undefined);
    await call(id, "reconnect", { view: { messages: [] } });
    assert.equal(isGuiPaneConnected(id), true);
    assert.equal(isGuiPaneStopped(id), false);
    assert.ok(guiPanePid(id) > 1);
  } finally {
    startup = async () => null;
    await call(id, "close");
  }
});

test("a message answers the pane's open question only if the user wrote it after the question, in the pane's own Conversation", async () => {
  const { recordAgentStatus, openQuestionAt } = require("../dist-electron/agent-status.js");
  const id = "asked";
  const ask = () => { recordAgentStatus(id, "waiting", Date.now(), "Which option?"); return openQuestionAt(id); };
  const send = (writtenAt) => call(id, "send", { text: "go on", attachmentIds: [], ...(writtenAt === undefined ? {} : { writtenAt }) });
  const turnOver = async () => { for (let tries = 0; tries < 300 && isGuiSessionBusy(id); tries++) await new Promise((wake) => setTimeout(wake, 10)); };
  startup = async () => null;
  try {
    // A Conversation whose pane main could not verify answers nothing for the pane.
    await call(id, "connect", { cwd, agent: "codex" });
    ask();
    await send();
    assert.ok(openQuestionAt(id));
    await turnOver();
    await call(id, "close");
    startup = async () => ({ instructions: "", pane: null, connected: async () => {} });
    await call(id, "connect", { cwd, agent: "codex" });
    const asked = ask();
    // Queued before the question, or automatic ("continue" after a usage limit): the question stays open.
    await send(asked - 1);
    assert.equal(openQuestionAt(id), asked);
    await turnOver();
    await send(0);
    assert.equal(openQuestionAt(id), asked);
    await turnOver();
    // Written after it: answered.
    await send(asked + 1);
    assert.equal(openQuestionAt(id), null);
    await turnOver();
  } finally {
    startup = async () => null;
    recordAgentStatus(id, "clear", Date.now());
    await call(id, "close");
  }
});

test("a pane id is matched whole: a Conversation for \"other:review\" lends no pid to \"review\"", async () => {
  const id = "other:review";
  process.env.AYA_E2E_CLAUDE_BIN = resolve("tests/helpers/fake-claude-gui.cjs");
  startup = async () => ({ instructions: "", pane: { ptyId: id }, connected: async () => {} });
  try {
    await call(id, "connect", { cwd, agent: "claude" });
    assert.ok(guiPanePid(id) > 1);
    assert.equal(guiPanePid("review"), undefined);
    assert.equal(isGuiSessionBusy("review"), false);
  } finally {
    startup = async () => null;
    await call(id, "close");
  }
});
