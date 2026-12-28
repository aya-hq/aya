// A role points at a project file that holds its rules. When that file changes, the role's text does not, so nothing
// else shows that the agent works by the old rules: Aya compares the file with the pane's last aya team whoami.
// Table: how the role names the file x what the file is x whether the pane read its role before or after the change.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { teamProject } from "./helpers/team.mjs";

const { changedRuleFiles, rulesSection } = await import("../dist-electron/team-rule-files.js");
const { parseTeamFile } = await import("../dist-electron/team-definition.js");
const { TeamStore, teamDir } = await import("../dist-electron/team-store.js");
const { TeamRunner } = await import("../dist-electron/team-runner.js");
const { listTeams } = await import("../dist-electron/team-admin.js");
const { teamShow, formatTeamShow } = await import("../dist-electron/team-show.js");
const { handleTeamRequest } = await import("../dist-electron/team-control.js");
const { SILENCE_FIRST_MS } = await import("../dist-electron/team-times.js");
const { changedRulesNote } = await import("../dist-test/team-view.js");

const MINUTE = 60_000;
const file = ({ persona = "Plays each persona by docs/personas.md.", mustNot = "edit code", protocol = "Findings are hypotheses." } = {}) => `# ux-review

## Role: tester
Sends to: implementer (findings)
Must not: ${mustNot}
${persona}

## Role: implementer
Sends to: tester (the commit to check)
Must not: skip a report
Fixes findings.

## Lead
implementer

## Cadence
implementer every 1 min

## Protocol
${protocol}
`;

/** Both roles read their role a minute ago; `write` puts a file in the project, changed `ago` ms ago. */
async function setup(options) {
  const t = teamProject("aya-rule-files-", { teamFile: file(options) });
  const store = new TeamStore(teamDir(t.teamHome, "game", "ux-review"));
  await store.assign("tester", "pane-t");
  await store.assign("implementer", "pane-i");
  const readAt = new Date(Date.now() - MINUTE).toISOString();
  for (const role of ["tester", "implementer"]) await store.noteWhoami(role, readAt);
  const write = (name, ago = 0) => {
    const path = join(t.directory, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, "rules");
    const at = new Date(Date.now() - ago);
    utimesSync(path, at, at);
  };
  const typed = [];
  const deps = {
    teamHome: t.teamHome,
    listProjects: async () => [t.project],
    assignments: () => store.assignments(),
    deliver: async (pane, text) => void typed.push({ pane, text }),
    holdReason: async () => null,
    headCommit: async () => null,
  };
  const changed = () => changedRuleFiles(t.project, parseTeamFile("ux-review", file(options)), store);
  return { ...t, store, write, typed, deps, changed };
}

const DOC = "docs/personas.md";
const NAMED = [
  { how: "in its responsibilities, ending a sentence", options: {}, roles: ["tester"] },
  { how: "in backticks", options: { persona: "Follow `docs/personas.md`, always." }, roles: ["tester"] },
  { how: "in parentheses, from the project's root", options: { persona: "Plays personas (./docs/personas.md)." }, roles: ["tester"] },
  { how: "as a link", options: { persona: "Plays [personas](docs/personas.md)." }, roles: ["tester"] },
  { how: "twice", options: { persona: "docs/personas.md first, then ./docs/personas.md again." }, roles: ["tester"] },
  { how: "in its must-not", options: { persona: "Plays.", mustNot: "break docs/personas.md" }, roles: ["tester"] },
  { how: "in the protocol every role shares", options: { persona: "Plays.", protocol: "Follow docs/personas.md." }, roles: ["tester", "implementer"] },
  { how: "nowhere", options: { persona: "Plays." }, roles: [] },
];
for (const { how, options, roles } of NAMED) {
  test(`rule files | named ${how}`, async () => {
    const t = await setup(options);
    try {
      assert.deepEqual(await t.changed(), {}, "no such file yet");
      t.write(DOC, 2 * MINUTE);
      assert.deepEqual(await t.changed(), {}, "older than the last whoami");
      t.write(DOC);
      assert.deepEqual(await t.changed(), Object.fromEntries(roles.map((r) => [r, [DOC]])));
    } finally {
      t.cleanup();
    }
  });
}

test("rule files | a role is clear once its pane runs whoami, and only that role", async () => {
  const t = await setup({ protocol: "Follow docs/personas.md." });
  try {
    t.write(DOC, 1000);
    assert.deepEqual(Object.keys(await t.changed()), ["tester", "implementer"]);
    await handleTeamRequest({ type: "team-whoami" }, "pane-t", t.deps);
    assert.deepEqual(Object.keys(await t.changed()), ["implementer"]);
  } finally {
    t.cleanup();
  }
});

test("rule files | a role without a pane, or one that never read its role, has no reading to be older", async () => {
  const t = await setup({ protocol: "Follow docs/personas.md." });
  try {
    t.write(DOC);
    await t.store.releasePane("pane-i");
    assert.deepEqual(Object.keys(await t.changed()), ["tester"]);
    const fresh = new TeamStore(teamDir(t.teamHome, "game", "other"));
    await fresh.assign("tester", "pane-t");
    assert.deepEqual(await changedRuleFiles(t.project, parseTeamFile("other", file().replace("# ux-review", "# other")), fresh), {});
  } finally {
    t.cleanup();
  }
});

test("rule files | only files inside the project count: no path out of it, no link out of it, no directory", async () => {
  const t = await setup({ persona: "See ../outside.md, docs/link.md, docs/dir.md and /etc/hosts.md." });
  try {
    writeFileSync(join(t.root, "outside.md"), "rules");
    mkdirSync(join(t.directory, "docs", "dir.md"), { recursive: true });
    symlinkSync(join(t.root, "outside.md"), join(t.directory, "docs", "link.md"));
    assert.deepEqual(await t.changed(), {});
    rmSync(join(t.directory, "docs", "link.md"));
    t.write("docs/link.md");
    assert.deepEqual(await t.changed(), { tester: ["docs/link.md"] }, "the same name as a file of the project counts");
  } finally {
    t.cleanup();
  }
});

test("rule files | a whoami in the same millisecond as the change counts as after it", async () => {
  const t = await setup();
  try {
    t.write(DOC);
    const path = join(t.directory, DOC);
    const ms = Date.now();
    utimesSync(path, (ms + 0.7) / 1000, (ms + 0.7) / 1000);
    await t.store.noteWhoami("tester", new Date(ms).toISOString());
    assert.deepEqual(await t.changed(), {});
  } finally {
    t.cleanup();
  }
});

test("rule files | a long word in a role does not hold up Aya's main process", async () => {
  const t = await setup({ persona: `Plays ${"x".repeat(200_000)} and ${".".repeat(200_000)}x by docs/personas.md!` });
  try {
    t.write(DOC);
    const from = process.cpuUsage().user;
    assert.deepEqual(await t.changed(), { tester: [DOC] });
    assert.ok(process.cpuUsage().user - from < 1_000_000, "under a second of CPU; a quadratic match takes many");
  } finally {
    t.cleanup();
  }
});

test("window | a file name cannot reorder the note's text", () => {
  assert.doesNotMatch(changedRulesNote(["docs/\u202egnp.md"]), /\u202e/);
});

test("a round the silence makes due names the changed file too", async () => {
  const t = await setup();
  const team = file().replace(/## Cadence\n.*\n\n/, "");
  let now = Date.now();
  let tick;
  const runner = new TeamRunner(t.deps, (fn) => ((tick = fn), () => {}), () => now);
  try {
    await t.store.saveDefinition(team);
    await runner.start("game", "ux-review");
    t.write(DOC);
    t.typed.length = 0;
    now += SILENCE_FIRST_MS + MINUTE;
    await tick();
    assert.deepEqual(t.typed.map((w) => w.pane), ["pane-i"]);
    assert.match(t.typed[0].text, /docs\/personas\.md \(tester\)/);
  } finally {
    runner.stopAll();
    t.cleanup();
  }
});

test("section | one line per changed file, naming who has not read it; nothing when none changed", () => {
  assert.equal(rulesSection({}), null);
  const text = rulesSection({ tester: ["docs/a.md", "docs/b.md"], implementer: ["docs/a.md"] });
  assert.match(text, /docs\/a\.md \(tester, implementer\); docs\/b\.md \(tester\)/);
  assert.match(text, /^Changed since these roles last ran aya team whoami: /, "Aya knows of the whoami, not of the reading");
  assert.doesNotMatch(text, /\n/);
});

test("the lead's next round, aya team show and the Teams window name the changed file until it is read; no role is interrupted", async () => {
  const t = await setup();
  let now = Date.now();
  let tick;
  const runner = new TeamRunner(t.deps, (fn) => ((tick = fn), () => {}), () => now);
  try {
    await runner.start("game", "ux-review");
    t.typed.length = 0;
    const round = async () => {
      now += 2 * MINUTE;
      t.typed.length = 0;
      await tick();
      return t.typed;
    };
    assert.doesNotMatch((await round())[0].text, /personas/);
    t.write(DOC);
    const typed = await round();
    assert.deepEqual(typed.map((w) => w.pane), ["pane-i"], "the lead alone");
    assert.match(typed[0].text, /docs\/personas\.md \(tester\)/);

    const show = () => teamShow({ type: "team-show" }, "pane-i", t.deps);
    assert.deepEqual((await show()).roles.map((r) => r.changedFiles), [[DOC], []]);
    assert.match(formatTeamShow(await show()), /role tester\n {2}not read {2}docs\/personas\.md changed since its pane last ran aya team whoami\n/);
    const [listed] = await listTeams(t.teamHome, t.project);
    assert.deepEqual(listed.changedRules, { tester: [DOC] });
    assert.match(changedRulesNote(listed.changedRules.tester), /^docs\/personas\.md changed since this agent last read its role\./);

    await handleTeamRequest({ type: "team-whoami" }, "pane-t", t.deps);
    assert.doesNotMatch((await round())[0].text, /personas/);
    assert.deepEqual((await show()).roles.map((r) => r.changedFiles), [[], []]);
  } finally {
    runner.stopAll();
    t.cleanup();
  }
});
