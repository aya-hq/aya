// What `aya team whoami` prints for a role. A Save compares it before and after: a role whose text changed is
// told to run whoami again, and its row says it works from an older role until it does.

import type { TeamDefinition, TeamRole } from "./types";
import type { TeamRunStatus } from "./team-records";
import { teamLiveGuidance } from "./team-live-guidance";

/** The saved role can fall behind the project's instructions. Only the lead's text depends on who leads: a new lead
 *  must not send every other role back to whoami. */
function keepInLine(team: TeamDefinition, role: TeamRole): string[] {
  const leads = team.lead === role.id;
  const tell = leads
    ? "ask the user which one holds"
    : "tell the lead (aya team show names it) with aya team send, or the user if there is no lead or you do not send to it";
  return [
    "read the project's instructions again too (AGENTS.md, CLAUDE.md and any project file your role or the protocol names): they may have changed since you last read them.",
    `if your role or the protocol contradicts the project's instructions, do not choose between them yourself; ${tell}.`,
    ...(leads
      ? [
          "you keep this team in line with the project. When the project's instructions change, check every role and the protocol against them: aya team show.",
          `A message lasts only as long as that agent's context, so put a lasting change in the saved team: edit a copy of .aya/teams/${team.name}.md (if aya team show says that file differs or is gone, ask the user first) and, with the user's yes, run aya team save --replace <file>.`,
        ]
      : []),
  ];
}

export function whoamiText(team: TeamDefinition, role: TeamRole, status?: TeamRunStatus): string {
  const sends = role.sendsTo.map((r) => (r.what ? `${r.to}: ${r.what}` : r.to));
  const lines = [
    `team      ${team.name}`,
    `you       ${role.id}`,
    ...(status ? teamLiveGuidance(team.name, status, role.id) : []),
    ...(sends.length ? sends.map((line, i) => `${i ? "         " : "sends to"}  ${line}`) : ["sends to  (nobody)"]),
    `must not  ${role.mustNot}`,
  ];
  if (team.lead === role.id) lines.push("", 'you lead this team: when the work is done or cannot go on, end it with: aya team pause "why"');
  lines.push("", 'give a role work with: aya team send <role> "text" (not aya team start). Start or resume only on the user\'s request; the role that paused a team can resume its own pause, but only the user can end a user pause.');
  lines.push("every role of the team, as it runs: aya team show");
  lines.push('wait on a teammate with: aya status waiting --on <role> "what you need" (plain aya status waiting asks the user)');
  lines.push("", ...keepInLine(team, role));
  if (role.responsibilities) lines.push("", role.responsibilities);
  if (team.protocol) lines.push("", "protocol", team.protocol);
  return `${lines.join("\n")}\n`;
}

/** Roles of `next` whose whoami differs from `before`'s (a role new in `next` counts); every role when `before` is null. */
export function rolesWhoseWhoamiChanged(before: TeamDefinition | null, next: TeamDefinition): string[] {
  return next.roles
    .filter((role) => {
      const was = before?.roles.find((r) => r.id === role.id);
      return !was || whoamiText(before!, was) !== whoamiText(next, role);
    })
    .map((r) => r.id);
}
