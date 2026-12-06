// A Pause that comes while Start, Resume or a new pane's introduce is typing stops there, as it does for a send
// or a round: nothing more is pasted and no clock is armed on the paused team.

import { test } from "node:test";
import assert from "node:assert/strict";
import { teamProject } from "./helpers/team.mjs";

const { TeamRunner } = await import("../dist-electron/team-runner.js");
const { TeamStore, teamDir } = await import("../dist-electron/team-store.js");
const { PaneHeldError } = await import("../dist-electron/team-control.js");

const TEAM = `# ux-review

## Role: leader
Sends to: implementer (the next step)
Must not: edit code

## Role: implementer
Sends to: leader (what changed)
Must not: skip the tests

## Role: benchmarker
Sends to: leader (node counts)
Must not: change the solver

## Lead
leader
`;
const PANES = { leader: "pane-l", implementer: "pane-i", benchmarker: "pane-b" };
const TASK = "measure the hard puzzles";

async function world() {
  const t = teamProject("aya-pause-start-", { teamFile: TEAM, tabs: Object.values(PANES).map((id) => ({ id })) });
  const store = new TeamStore(teamDir(t.teamHome, "game", "ux-review"));
  for (const [role, pane] of Object.entries(PANES)) await store.assign(role, pane);
  const w = { typed: [], onPaste: null, clocks: 0 };
  const deps = {
    teamHome: t.teamHome,
    listProjects: async () => [t.project],
    // As main's deliver: a Pause that came while the paste waited for the pane's lock types nothing.
    deliver: async (pane, text, cancelled) => {
      const hook = w.onPaste;
      if (hook && hook(text)) {
        w.onPaste = null;
        await runner.pause("game", "ux-review");
      }
      if (cancelled?.()) throw new PaneHeldError("the team was paused or changed before it was typed; nothing typed", false);
      w.typed.push({ pane, text });
    },
    headCommit: async () => null,
    holdReason: async () => null,
  };
  const schedule = () => {
    w.clocks += 1;
    return () => (w.clocks -= 1);
  };
  const runner = new TeamRunner(deps, schedule, Date.now, () => {});
  return { ...t, store, w, runner, deps, cleanup: () => (runner.stopAll(), t.cleanup()) };
}

const pauseTest = (name, fn) =>
  test(name, async () => {
    const t = await world();
    try {
      await fn(t);
    } finally {
      t.cleanup();
    }
  });

const tests = (w) => w.typed.filter((x) => x.text.includes("Delivery test"));
const tasks = (w) => w.typed.filter((x) => x.text.includes(TASK));

// Started, paused, and owing the task; `logged`: a Start that went down after logging it, before typing it.
const owing = (logged) => async (w) => {
  await w.runner.start("game", "ux-review");
  await w.runner.pause("game", "ux-review");
  await w.store.setPendingTask({ to: "implementer", text: TASK, after: logged ? (await w.store.log()).at(-1).id : undefined });
  if (logged) await w.store.append({ from: "user", to: "implementer", commit: null, text: TASK, delivered: false });
};
const resume = (w) => w.runner.resume("game", "ux-review");
// Per action: what comes before it, and the action the Pause lands in.
const ACTIONS = {
  "Start with a task": [null, (w) => w.runner.start("game", "ux-review", { text: TASK, to: "implementer" })],
  "Start without a task": [null, (w) => w.runner.start("game", "ux-review")],
  "Resume owing a task": [owing(false), resume],
  "Resume owing a logged task": [owing(true), resume],
  "introduce on a running team": [(w) => w.runner.start("game", "ux-review"), (w) => w.runner.introduce("game", "ux-review", "benchmarker")],
};

// Where the Pause lands; Start and Resume write their own unpause first, and one that lands during that write counts.
const PAUSE_DURING = {
  "the first paste": (t) => (t.w.onPaste = () => true),
  "the unpause write": (t) => {
    const setPaused = TeamStore.prototype.setPaused;
    TeamStore.prototype.setPaused = function (...args) {
      TeamStore.prototype.setPaused = setPaused;
      return [setPaused.apply(this, args), t.runner.pause("game", "ux-review")][0];
    };
  },
};

for (const [during, pauseThere] of Object.entries(PAUSE_DURING)) for (const [action, [before, act]] of Object.entries(ACTIONS)) {
  if (during === "the unpause write" && action.startsWith("introduce")) continue; // introduce writes no unpause
  pauseTest(`Pause during ${during} | ${action} -> one paste at most, nothing after it, no clock, the task still owed`, async (t) => {
    await before?.(t);
    t.w.typed.length = 0;
    pauseThere(t);
    await act(t);
    assert.deepEqual(t.w.typed, [], "the Pause came before the first paste went: nothing typed");
    assert.equal(t.w.clocks, 0, "no clock runs on the paused team");
    assert.equal((await t.store.state()).paused, true);
    if (action !== "Start without a task" && action !== "introduce on a running team") {
      assert.equal(tasks(t.w).length, 0, "the task was not typed");
      await t.runner.resume("game", "ux-review");
      await t.runner.redeliverWaiting();
      assert.equal(tasks(t.w).length, 1, "after Resume the task is typed, once");
    }
  });
}

pauseTest("Pause during the second delivery test of a Start with a task -> the third test and the task are not typed; Resume types the task once", async (t) => {
  let pastes = 0;
  t.w.onPaste = () => ++pastes === 2;
  await t.runner.start("game", "ux-review", { text: TASK, to: "implementer" });
  assert.equal(tests(t.w).length, 1, "only the test pasted before the Pause");
  assert.equal(tasks(t.w).length, 0);
  assert.equal(t.w.clocks, 0);
  await t.runner.resume("game", "ux-review");
  await t.runner.redeliverWaiting();
  assert.equal(tasks(t.w).length, 1);
  assert.equal(t.w.clocks, 1, "Resume runs the clock");
});

pauseTest("no Pause | Start with a task -> every test and the task typed, one clock", async (t) => {
  await t.runner.start("game", "ux-review", { text: TASK, to: "implementer" });
  assert.equal(tests(t.w).length, 3);
  assert.equal(tasks(t.w).length, 1);
  assert.equal(t.w.clocks, 1);
});

