// What Aya says of a role that has not run whoami since its role, or a rule file it names, changed. Table: what the
// role's pane has read x the team's state x what happens next. aya team show (data and text), the Teams window's list
// and the lead's round must all say the same, and only what docs/teams.md says ("Whose whoami counts").

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { teamProject } from "./helpers/team.mjs";

const { TeamStore, teamDir } = await import("../dist-electron/team-store.js");
const { TeamRunner } = await import("../dist-electron/team-runner.js");
const { assignRole, listTeams, releasePaneEverywhere, saveTeam } = await import("../dist-electron/team-admin.js");
const { parseTeamFile } = await import("../dist-electron/team-definition.js");
const { teamShow, formatTeamShow } = await import("../dist-electron/team-show.js");
const { handleTeamRequest } = await import("../dist-electron/team-control.js");

const DOC = "docs/personas.md";
const MINUTE = 60_000;
const text = ({ tester = `Plays by ${DOC}.`, implementer = "Fixes findings." } = {}) => `# ux-review

## Role: tester
Sends to: implementer (findings)
Must not: edit code
${tester}

## Role: implementer
Sends to: tester (the commit to check)
Must not: skip a report
${implementer}

## Lead
implementer

## Cadence
implementer every 1 min
`;

const SECOND_TEAM = "# docs\n\n## Role: writer\nMust not: guess\nWrites.\n\n## Role: editor\nMust not: rewrite\nEdits.\n\n## Lead\nwriter\n";

async function world(teamState) {
  const t = teamProject("aya-read-states-", { teamFile: text(), tabs: [{ id: "pane-t" }, { id: "pane-i" }, { id: "pane-new" }] });
  const dir = teamDir(t.teamHome, "game", "ux-review");
  const w = { ...t, pane: "pane-t", said: {}, now: Date.now(), typed: [] };
  const store = () => new TeamStore(dir);
  await store().assign("tester", "pane-t");
  await store().assign("implementer", "pane-i");
  // Each step is later than the one before by more than the millisecond the times are kept in.
  let clock = Date.now() - MINUTE;
  const later = () => new Date((clock += 1000));
  const deps = {
    teamHome: t.teamHome,
    listProjects: async () => [t.project],
    deliver: async (pane, line) => void w.typed.push({ pane, line }),
    holdReason: async () => null,
    headCommit: async () => null,
  };
  const relaunch = async () => {
    w.runner?.stopAll();
    w.runner = new TeamRunner(deps, (fn) => ((w.tick = fn), () => {}), () => w.now);
    await w.runner.restore();
  };
  if (teamState !== "never started") await store().setPaused(teamState === "paused");
  await relaunch();
  Object.assign(w, {
    store,
    relaunch,
    later,
    pick: (role, pane) => assignRole(t.teamHome, t.project, "ux-review", role, pane),
    close: (pane) => releasePaneEverywhere(t.teamHome, t.project, pane),
    whoami: async (pane) => {
      const role = await store().roleOf(pane);
      const { output } = await handleTeamRequest({ type: "team-whoami" }, pane, deps);
      assert.match(output, new RegExp(`you +${role}\\b`));
      await store().noteWhoami(role, later().toISOString(), pane);
    },
    save: async (parts) => {
      w.said = { ...w.said, ...parts };
      const changed = await saveTeam(t.teamHome, t.project, parseTeamFile("ux-review", text(w.said)), { fromWindow: true });
      if (changed.length) await store().noteRolesChanged(changed, later().toISOString());
    },
    write: (at = later()) => {
      const path = join(t.directory, DOC);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, "rules");
      utimesSync(path, at, at);
    },
    show: () => teamShow({ type: "team-show" }, "pane-i", deps),
    list: async () => (await listTeams(t.teamHome, t.project)).find((x) => x.name === "ux-review"),
    round: async () => {
      w.typed.length = 0;
      w.now += 2 * MINUTE;
      await w.tick?.();
      return w.typed.filter((x) => /Round \d+/i.test(x.line));
    },
  });
  return w;
}

// `saved`: not run whoami since a Save changed the role; `rules`: not since the rule file changed; `ran`: this pane has run it.
const READ = {
  "read everything": { reach: async () => {}, saved: false, rules: false, ran: true },
  "never ran whoami": { fresh: true, reach: async () => {}, saved: false, rules: false, ran: false },
  "a Save unread": { reach: (w) => w.save({ tester: `Plays each round by ${DOC}.` }), saved: true, rules: false, ran: true },
  "a rule file unread": { reach: async (w) => w.write(), saved: false, rules: true, ran: true },
  "both unread": { reach: async (w) => (await w.save({ tester: `Plays each round by ${DOC}.` }), w.write()), saved: true, rules: true, ran: true },
};

const same = ({ saved, rules }) => ({ saved, rules });
const neither = () => ({ saved: false, rules: false });
const HAPPENS = {
  nothing: [async () => {}, same],
  "its pane runs whoami": [(w) => w.whoami("pane-t"), neither],
  "another role's pane runs whoami": [(w) => w.whoami("pane-i"), same],
  "a Save changes its role": [(w) => w.save({ tester: `Plays twice by ${DOC}.` }), (s) => ({ ...same(s), saved: true })],
  "a Save changes only the other role": [(w) => w.save({ implementer: "Fixes each finding." }), same],
  "a Save of the same text": [(w) => w.save({}), same],
  "a Save stops naming the file": [(w) => w.save({ tester: "Plays." }), () => ({ saved: true, rules: false })],
  "the rule file changes": [async (w) => w.write(), (s) => ({ saved: s.saved, rules: s.ran })],
  "the rule file changes, then its pane runs whoami": [async (w) => (w.write(), w.whoami("pane-t")), neither],
  "its pane runs whoami, then the rule file changes": [async (w) => (await w.whoami("pane-t"), w.write()), () => ({ saved: false, rules: true })],
  "the rule file is deleted": [async (w) => rmSync(join(w.directory, DOC), { force: true }), (s) => ({ saved: s.saved, rules: false })],
  "its pane closes": [(w) => w.close("pane-t"), neither],
  "it is given another pane": [(w) => w.pick("tester", "pane-new"), neither],
  "it is given another pane, then the rule file changes": [async (w) => (await w.pick("tester", "pane-new"), w.write()), neither],
  "it is given another pane, then a Save changes its role": [async (w) => (await w.pick("tester", "pane-new"), w.save({ tester: `Plays twice by ${DOC}.` })), () => ({ saved: true, rules: false })],
  "another pane takes it, runs whoami, then the rule file changes": [async (w) => (await w.pick("tester", "pane-new"), await w.whoami("pane-new"), w.write()), () => ({ saved: false, rules: true })],
  "the pane it has is picked again": [(w) => w.pick("tester", "pane-t"), same],
  "its pane is given up and given back": [async (w) => (await w.pick("tester", null), w.pick("tester", "pane-t")), neither],
  "the two roles swap panes": [async (w) => (await w.pick("implementer", "pane-t"), w.pick("tester", "pane-i")), neither],
  // Its request was read before the pick, its time written after.
  "it is given another pane while the old one's whoami is under way, then the rule file changes": [async (w) => (await w.pick("tester", "pane-new"), await w.store().noteWhoami("tester", w.later().toISOString(), "pane-t"), w.write()), neither],
  "it is given another pane while the old one's whoami is under way, then a Save changes its role": [async (w) => (await w.pick("tester", "pane-new"), await w.save({ tester: `Plays twice by ${DOC}.` }), w.store().noteWhoami("tester", w.later().toISOString(), "pane-t")), () => ({ saved: true, rules: false })],
  "the team is paused": [(w) => w.store().setPaused(true), same, "paused"],
  "the team is resumed": [(w) => w.store().setPaused(false), same, "running"],
  "Aya is relaunched": [(w) => w.relaunch(), same],
};

for (const teamState of ["never started", "running", "paused"]) {
  for (const [read, state] of Object.entries(READ)) {
    for (const [event, [happen, then, becomes = teamState]] of Object.entries(HAPPENS)) {
      test(`${teamState} | ${read} | ${event}`, async () => {
        const w = await world(teamState);
        try {
          w.write();
          await w.whoami("pane-i");
          if (!state.fresh) await w.whoami("pane-t");
          await state.reach(w);
          await happen(w);
          if (becomes !== teamState) await w.relaunch();
          const { saved, rules } = then(state);

          const show = await w.show();
          const tester = show.roles.find((r) => r.id === "tester");
          assert.deepEqual({ saved: tester.unreadSince !== null, rules: tester.changedFiles }, { saved, rules: rules ? [DOC] : [] }, "aya team show --json");
          const block = formatTeamShow(show).split(/\n\n/).find((b) => b.startsWith("role tester"));
          assert.equal(/changed at \d\d:\d\d; its pane has not run aya team whoami since/.test(block), saved, "aya team show");
          assert.equal(block.includes(`${DOC} changed since its pane last ran aya team whoami`), rules, "aya team show");
          const listed = await w.list();
          assert.deepEqual({ saved: "tester" in listed.olderRoles, rules: listed.changedRules.tester ?? [] }, { saved, rules: rules ? [DOC] : [] }, "the Teams window");

          const panes = await w.store().assignments();
          if (panes.implementer === "pane-i") assert.equal((await w.store().rolesRead())["pane-i"], "implementer", "the other pane's reading stays its own");
          const rounds = await w.round();
          const lead = await w.store().paneOf("implementer");
          assert.deepEqual(rounds.map((r) => r.pane), becomes === "running" ? [lead] : [], "only the lead of a running team gets a round");
          if (rounds.length) assert.equal(rounds[0].line.includes(`${DOC} (tester)`), rules, "the lead's round");
        } finally {
          w.runner.stopAll();
          w.cleanup();
        }
      });
    }
  }
}

test("a pane that leaves for another team takes no reading with it, and its old role starts over", async () => {
  const w = await world("running");
  try {
    mkdirSync(join(w.teamHome, "teams", "game", "docs"), { recursive: true });
    writeFileSync(join(w.teamHome, "teams", "game", "docs", "saved.md"), SECOND_TEAM);
    writeFileSync(join(w.directory, ".aya", "teams", "docs.md"), SECOND_TEAM);
    await w.whoami("pane-t");
    w.write();
    assert.deepEqual((await w.list()).changedRules, { tester: [DOC] });
    await assignRole(w.teamHome, w.project, "docs", "writer", "pane-t");
    assert.equal(await w.store().paneOf("tester"), null, "one role per pane, across teams");
    assert.deepEqual((await w.list()).changedRules, {});
    await w.pick("tester", "pane-t");
    assert.equal(await new TeamStore(teamDir(w.teamHome, "game", "docs")).paneOf("writer"), null);
    assert.deepEqual((await w.list()).changedRules, {}, "it has not run whoami in this role since it came back");
    assert.deepEqual(await w.store().rolesRead(), {});
  } finally {
    w.runner.stopAll();
    w.cleanup();
  }
});

test("a pick that could not be saved leaves the role's pane its marks", async () => {
  const w = await world("running");
  const file = join(teamDir(w.teamHome, "game", "ux-review"), "assignments.json");
  try {
    await w.whoami("pane-t");
    await w.save({ tester: `Plays twice by ${DOC}.` });
    w.write();
    const saved = readFileSync(file, "utf8");
    // A directory in the file's place: the write fails, and the old picks come back after it.
    const store = w.store();
    const paneOf = store.assignments.bind(store);
    store.assignments = async () => {
      const now = await paneOf();
      rmSync(file, { recursive: true, force: true });
      mkdirSync(join(file, "in-the-way"), { recursive: true });
      return { ...JSON.parse(saved), ...now };
    };
    await assert.rejects(store.assign("tester", "pane-new"));
    rmSync(file, { recursive: true });
    writeFileSync(file, saved);
    const { olderRoles, changedRules } = await w.list();
    assert.deepEqual([Object.keys(olderRoles), changedRules], [["tester"], { tester: [DOC] }]);
  } finally {
    w.runner.stopAll();
    w.cleanup();
  }
});
