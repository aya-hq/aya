// A saved role can fall behind the project's instructions: the agents are told who notices, who fixes the saved team
// and how to check that each pane read the change.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { teamProject } from "./helpers/team.mjs";

const { whoamiText, rolesWhoseWhoamiChanged } = await import("../dist-electron/team-whoami.js");
const { parseTeamFile } = await import("../dist-electron/team-definition.js");
const { teamGuide, handleTeamAuthorRequest } = await import("../dist-electron/team-author.js");
const { TeamStore, teamDir } = await import("../dist-electron/team-store.js");
const { handleTeamRequest } = await import("../dist-electron/team-control.js");
const { teamShow, formatTeamShow } = await import("../dist-electron/team-show.js");
const { AYA_CAPABILITIES } = await import("../dist-electron/capabilities.js");
const { olderRoleNote } = await import("../dist-test/team-view.js");

const file = ({ lead = "tester", persona = "Plays each persona by docs/personas.md." } = {}) => `# ux-review

## Role: tester
Sends to: implementer (findings)
Must not: edit code
${persona}

## Role: implementer
Sends to: tester (the commit to check)
Must not: skip a report
Fixes findings.

## Role: designer
Sends to: implementer (screens)
Must not: write code
Draws screens.
${lead ? `\n## Lead\n${lead}\n` : ""}
## Protocol
Findings are hypotheses.
`;
const whoami = (id, options) => {
  const team = parseTeamFile("ux-review", file(options));
  return whoamiText(team, team.roles.find((r) => r.id === id));
};

const CONTRADICTION = /^if your role or the protocol contradicts the project's instructions, do not choose between them yourself; (.*)$/m;
test("whoami | the lead asks the user about a contradiction; any other role tells the lead, or the user when it cannot", () => {
  assert.match(whoami("tester").match(CONTRADICTION)[1], /^ask the user which one holds/);
  for (const [id, options] of [["implementer", {}], ["designer", {}], ["implementer", { lead: null }]]) {
    assert.match(whoami(id, options).match(CONTRADICTION)[1], /^tell the lead \(aya team show names it\) with aya team send, or the user if there is no lead or you do not send to it\.$/, id);
  }
});

test("save | a new lead changes whoami only for the old and the new lead", () => {
  const team = (lead) => parseTeamFile("ux-review", file({ lead }));
  assert.deepEqual(rolesWhoseWhoamiChanged(team("tester"), team("implementer")), ["tester", "implementer"]);
  assert.deepEqual(rolesWhoseWhoamiChanged(team(null), team("tester")), ["tester"]);
});

test("whoami | every role is told to read the project's instructions again", () => {
  for (const id of ["tester", "implementer", "designer"]) {
    assert.match(whoami(id), /read the project's instructions again too \(AGENTS\.md, CLAUDE\.md and any project file your role or the protocol names\)/, id);
  }
});

test("whoami | only the lead is told to keep the saved team in line, and each command it names", () => {
  const lead = whoami("tester");
  assert.match(lead, /When the project's instructions change, check every role and the protocol against them/);
  assert.match(lead, /A message lasts only as long as that agent's context/);
  assert.match(lead, /the user's yes/);
  assert.match(lead, /edit a copy of \.aya\/teams\/ux-review\.md/);
  assert.match(lead, /if aya team show says that file differs or is gone, ask the user first/, "a save from it would drop what the team runs");
  assert.match(lead, /aya team save --replace/);
  assert.match(lead, /aya team show/);
  for (const id of ["implementer", "designer"]) assert.doesNotMatch(whoami(id), /aya team save/, id);
  assert.doesNotMatch(whoami("tester", { lead: null }), /aya team save/);
});

test("guide | a role points at the project's rules instead of copying them", () => {
  const guide = teamGuide(undefined, []);
  assert.match(guide, /name the project file that holds a rule, never copy the rule/i);
});

async function savedTeam() {
  const t = teamProject("aya-role-contract-", { teamFile: file(), tabs: [{ id: "pane-t" }, { id: "pane-i" }] });
  const store = new TeamStore(teamDir(t.teamHome, "game", "ux-review"));
  await store.assign("tester", "pane-t");
  await store.assign("implementer", "pane-i");
  const deps = { teamHome: t.teamHome, listProjects: async () => [t.project], assignments: () => store.assignments(), deliver: async () => null, holdReason: async () => null, headCommit: async () => null };
  const save = async (text) => (await handleTeamAuthorRequest({ type: "team-save", text, replace: true }, "pane-t", deps, async () => {})).output;
  const show = () => teamShow({ type: "team-show" }, "pane-t", deps);
  const unread = async () => (await show()).roles.filter((r) => r.unreadSince).map((r) => r.id);
  const read = (pane) => handleTeamRequest({ type: "team-whoami" }, pane, deps);
  return { ...t, store, save, show, unread, read };
}

const STALE = file({ persona: "Plays each persona with the search box." });

test("show | names each role whose pane has not read its change, until it runs whoami", async () => {
  const t = await savedTeam();
  try {
    assert.deepEqual(await t.unread(), [], "nothing saved over it yet");
    assert.doesNotMatch(formatTeamShow(await t.show()), /not read/);

    await t.save(STALE);
    assert.deepEqual(await t.unread(), ["tester"]);
    const text = formatTeamShow(await t.show());
    assert.match(text, /role tester \(lead, you\)\n {2}not read {2}changed at \d\d:\d\d; its pane has not run aya team whoami since\n/);
    assert.equal(text.match(/not read {2}changed/g).length, 1, "the unchanged roles carry no mark");

    await t.read("pane-i");
    assert.deepEqual(await t.unread(), ["tester"], "another role's whoami does not confirm it");
    await t.read("pane-t");
    assert.deepEqual(await t.unread(), []);
  } finally {
    t.cleanup();
  }
});

test("show | a protocol change is unread by every role with a pane, and a role without one has nobody to read it", async () => {
  const t = await savedTeam();
  try {
    await t.save(file().replace("Findings are hypotheses.", "Follow docs/personas.md."));
    assert.deepEqual(await t.unread(), ["tester", "implementer"], "designer has no pane");
    await t.store.releasePane("pane-i");
    assert.deepEqual(await t.unread(), ["tester"], "a released pane leaves nobody to wait for");
  } finally {
    t.cleanup();
  }
});

test("save | says how to check that the changed roles were read, only when one changed", async () => {
  const t = await savedTeam();
  try {
    assert.match(await t.save(STALE), /aya team whoami changed for tester: .*\ncheck that they did: aya team show ux-review names each role whose pane has not run it since\n/);
    assert.doesNotMatch(await t.save(STALE), /aya team show/);
  } finally {
    t.cleanup();
  }
});

test("docs | the note docs/teams.md quotes is the one the window shows, and each --json field it and aya capabilities name is there", async () => {
  const docs = readFileSync(new URL("../docs/teams.md", import.meta.url), "utf8").replace(/\s+/g, " ");
  const at = new Date().toISOString();
  assert.ok(docs.includes(`the role's row says "${olderRoleNote(at).replace(/\d\d:\d\d/, "HH:MM")}"`));
  const { notes } = AYA_CAPABILITIES.find((c) => c.command === "team show");
  const t = await savedTeam();
  try {
    const [role] = (await t.show()).roles;
    for (const field of ["unreadSince", "changedFiles"]) {
      assert.ok(field in role, field);
      assert.ok(docs.includes(`\`${field}\` in \`--json\``), `docs: ${field}`);
      assert.ok(notes.some((n) => n.includes(field)), `capabilities: ${field}`);
    }
  } finally {
    t.cleanup();
  }
});
