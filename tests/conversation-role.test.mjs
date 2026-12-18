// What a Conversation's agent is told about its team role, and what the Teams window says about it.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";

import { guiSupportedAgent } from "../dist-test/agentPreset.js";

// Agent statuses persist questions under AYA_HOME: never the user's.
const ayaHome = await mkdtemp(path.join(tmpdir(), "aya-conversation-role-home-"));
process.env.AYA_HOME = ayaHome;
after(() => rm(ayaHome, { recursive: true, force: true }));

const { briefText, teamNote } = await import("../dist-electron/agent-brief.js");
const { conversationAgent } = await import("../dist-electron/team-panes.js");
const { fileLaunchRecords, guiStart, roleNoteReport } = await import("../dist-electron/pane-brief.js");
const { agentWaitingSince, conversationAnswered, flushAgentStatuses, openQuestionAt, recordAgentStatus } = await import("../dist-electron/agent-status.js");

const PANE = "pane-1";
const TEAM = "crew";
const role = (name) => ({ team: TEAM, role: name });

async function withPane(preset, run) {
  const directory = await mkdtemp(path.join(tmpdir(), "aya-conversation-role-"));
  const state = { role: null, readable: true };
  const project = { slug: "p", name: "p", directory, tabs: [{ id: PANE, name: "Pane", presetId: "preset", interfaceMode: "gui" }] };
  const presets = [{ id: "preset", name: "Preset", ...preset }];
  const deps = {
    directory,
    ayaHome: directory,
    records: fileLaunchRecords(path.join(directory, "launches.json")),
    listProjects: async () => {
      if (!state.readable) throw new Error("projects cannot be read");
      return [project];
    },
    listPresets: async () => presets,
    paneRole: async () => state.role,
    running: async () => false,
    starts: async () => true,
    expand: (dir) => dir,
    shellEnv: async () => ({}),
  };
  const agent = guiSupportedAgent(presets[0]);
  const start = (resumes = false) => guiStart(PANE, { cwd: directory, agent, resumes }, deps);
  const report = async (running = false) => {
    const all = await roleNoteReport(project, TEAM, { [state.role.role]: PANE }, deps, { running, read: {} });
    return { note: all.roleNotes[state.role.role], restartable: all.restartable };
  };
  try {
    await run({ state, start, report, deps });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

test("Codex Conversation: the role record follows the thread, not the pane", () =>
  withPane({ agent: "codex", command: "codex" }, async ({ state, start, report }) => {
    await (await start()).connected("thread-b");
    state.role = role("reviewer");
    await (await start()).connected("thread-a");
    assert.equal((await report()).note.severity, "info");

    await (await start(true)).connected("thread-b");
    const older = await report();
    assert.equal(older.note.severity, "action");
    assert.match(older.note.text, /started before it had this role/);

    await (await start(true)).connected("thread-a");
    assert.equal((await report()).note.severity, "info");

    await (await start(true)).connected("thread-never-seen");
    assert.match((await report()).note.text, /cannot tell/);
  }));

test("Codex Conversation: Aya keeps the notes of the 50 most recently started threads; an older thread is unknown", () =>
  withPane({ agent: "codex", command: "codex" }, async ({ state, start, report }) => {
    state.role = role("reviewer");
    for (let n = 0; n <= 50; n++) await (await start()).connected(`thread-${n}`);
    await (await start(true)).connected("thread-0");
    assert.match((await report()).note.text, /cannot tell/);
    for (const kept of ["thread-1", "thread-50"]) {
      await (await start(true)).connected(kept);
      assert.equal((await report()).note.severity, "info", kept);
    }
  }));

test("Codex Conversation: neither the note nor the window names a command Aya refuses there", () =>
  withPane({ agent: "codex", command: "codex" }, async ({ state, start, report }) => {
    state.role = role("reviewer");
    const told = await start();
    assert.match(told.instructions, /reviewer/);
    assert.doesNotMatch(told.instructions, /`aya team/);
    // Without a pane identity `aya status` finds a tab by folder: the brief must not promise its own.
    assert.doesNotMatch(told.instructions, /status on your tab/);
    assert.equal(told.pane, null);
    await told.connected("thread-a");
    const { note, restartable } = await report();
    assert.doesNotMatch(note.text, /`aya team/);
    assert.match(note.text, /switch this pane to Terminal/);
    assert.deepEqual(restartable, []);
  }));

test("Codex Conversation: a running pane without a record says its role is unknown; a stopped one says nothing yet", () =>
  withPane({ agent: "codex", command: "codex" }, async ({ state, report, deps }) => {
    state.role = role("reviewer");
    assert.equal((await report()).note, null);
    deps.running = async () => true;
    const { note, restartable } = await report();
    assert.match(note.text, /cannot tell whether this conversation got its role/);
    assert.match(note.text, /switch this pane to Terminal/);
    assert.deepEqual(restartable, []);
  }));

test("Antigravity Conversation: the window sends the user to Terminal instead of promising the role at Start", () =>
  withPane({ agent: "antigravity", command: "agy" }, async ({ state, report }) => {
    state.role = role("reviewer");
    const { note, restartable } = await report();
    assert.equal(note.severity, "action");
    assert.match(note.text, /Switch this pane to Terminal/);
    assert.doesNotMatch(note.text, /No action is needed/);
    assert.deepEqual(restartable, []);
  }));

for (const agent of ["claude", "pi"]) {
  test(`${agent} Conversation: a role changed while the team is stopped offers Restart, not the next Start`, () =>
    withPane({ agent, command: agent }, async ({ state, start, report }) => {
      state.role = role("writer");
      await (await start()).connected();
      state.role = role("reviewer");
      const { note, restartable } = await report();
      assert.equal(note.severity, "action");
      assert.match(note.text, /click Restart/);
      assert.doesNotMatch(note.text, /at the next Start/);
      assert.deepEqual(restartable, ["reviewer"]);
    }));

  test(`${agent} Conversation: the agent is told to read its inbox, and not to present outside the conversation`, () =>
    withPane({ agent, command: agent, agentBrief: true }, async ({ state, start, report }) => {
      state.role = role("reviewer");
      const told = await start();
      assert.match(told.instructions, /`aya team inbox`/);
      assert.doesNotMatch(told.instructions, /`aya present`/);
      await told.connected();
      assert.equal((await report()).note, null);
    }));
}

test("a terminal keeps its own wording", () => {
  assert.match(briefText(false), /`aya present`/);
  assert.doesNotMatch(teamNote(TEAM, "reviewer"), /does not type teammates' messages/);
});

test("a custom preset that runs claude gets its role and identity in a Conversation", () =>
  withPane({ agent: "custom", command: "claude" }, async ({ state, start }) => {
    state.role = role("reviewer");
    const told = await start();
    assert.match(told.instructions, /reviewer/);
    assert.equal(told.pane.ptyId, PANE);
  }));

test("main and the renderer name the same agent for a Conversation's preset", () => {
  const presets = [
    { agent: "custom", command: "claude" },
    { agent: "custom", command: "codex" },
    { agent: "custom", command: "pi" },
    { agent: "claude", command: "my-wrapper" },
    { command: "claude --model opus" },
    { command: "CODEX_HOME=/tmp/codex codex" },
    { agent: "custom", command: 'claude --model "opus"' },
    { command: "pi --provider 'anthropic'" },
    { command: "agy" },
    { agent: "custom", command: "agy --resume" },
    { command: "claude-wrapper" },
    { command: "my-claude" },
  ];
  const conversations = ["claude", "codex", "pi", "antigravity"];
  for (const preset of presets) {
    const agent = conversationAgent({ id: "x", name: "x", ...preset });
    assert.equal(conversations.includes(agent) ? agent : null, guiSupportedAgent(preset), JSON.stringify(preset));
  }
});

test("a Conversation speaks for a pane only from the window that shows the pane's project", () =>
  withPane({ agent: "claude", command: "claude" }, async ({ state, deps }) => {
    state.role = role("reviewer");
    const from = (window) => guiStart(PANE, { cwd: deps.expand(deps.directory), agent: "claude", resumes: false, window }, deps);
    deps.windowsOf = () => [2];
    assert.equal(await from(1), null);
    assert.equal((await from(2)).pane.ptyId, PANE);
    // A move: the old and the new window both show the project until the move settles.
    deps.windowsOf = () => [1, 2];
    assert.equal((await from(2)).pane.ptyId, PANE);
    // Not known yet (a window still loading its projects): the other checks decide.
    deps.windowsOf = () => [];
    assert.equal((await from(1)).pane.ptyId, PANE);
  }));

test("a start that cannot read the projects leaves no claim that the agent has its role", () =>
  withPane({ agent: "claude", command: "claude" }, async ({ state, start, report }) => {
    state.role = role("reviewer");
    await (await start()).connected();
    assert.equal((await report()).note, null);
    state.readable = false;
    const told = await start();
    assert.equal(told.instructions, "");
    assert.equal(told.pane, null);
    await told.connected();
    assert.match((await report()).note.text, /cannot tell/);
  }));

test("a message in the Conversation answers the open question, never a newer one", async () => {
  const pane = "conversation-question";
  recordAgentStatus(pane, "waiting", 1_000, "Which branch?");
  const asked = openQuestionAt(pane);
  recordAgentStatus(pane, "waiting", 2_000, "And which tag?");
  assert.equal(conversationAnswered(pane, asked), false);
  assert.equal(agentWaitingSince(pane), 2_000);
  assert.equal(conversationAnswered(pane, openQuestionAt(pane)), true);
  assert.equal(agentWaitingSince(pane), null);
  await flushAgentStatuses();
});
