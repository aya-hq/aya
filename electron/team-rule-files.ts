// A role should name the project file that holds its rules, not copy them. When that file changes the role's text
// does not, so Aya compares the file with the role's last `aya team whoami`, which tells the agent to read it again.

import { promises as fs } from "node:fs";
import * as path from "node:path";
import { real, within } from "./team-files";
import type { TeamStore } from "./team-store";
import type { ProjectConfig, TeamDefinition } from "./types";

const NAMED_FILE = /[^\s"'`()<>[\],;:|*]+\.md\b/gi;

/** The Markdown files `text` names that exist in the project, by their path in it, with when each last changed. */
async function namedFiles(directory: string, text: string): Promise<Map<string, number>> {
  const files = new Map<string, number>();
  const root = await real(directory);
  for (const [name] of text.matchAll(NAMED_FILE)) {
    const file = path.resolve(directory, name);
    if (!within(await real(file), root)) continue;
    const stat = await fs.stat(file).catch(() => null);
    if (stat?.isFile()) files.set(path.relative(directory, file), stat.mtimeMs);
  }
  return files;
}

/** Per role with a pane: the files its text or the protocol names that changed since the role last ran whoami. */
export async function changedRuleFiles(project: ProjectConfig, team: TeamDefinition, store: TeamStore): Promise<Record<string, string[]>> {
  const [read, assignments] = await Promise.all([store.whoamiTimes(), store.assignments()]);
  const changed: Record<string, string[]> = {};
  for (const role of team.roles) {
    if (!(role.id in assignments) || !(role.id in read)) continue;
    const text = [role.responsibilities, role.mustNot, ...role.sendsTo.map((s) => s.what), team.protocol].join("\n");
    const files = [...(await namedFiles(project.directory, text))].filter(([, at]) => at > Date.parse(read[role.id]));
    if (files.length) changed[role.id] = files.map(([file]) => file);
  }
  return changed;
}

/** The changed files as a lead round's section, one line; null when there are none. */
export function rulesSection(changed: Record<string, string[]>): string | null {
  const roles = Object.keys(changed);
  const files = [...new Set(Object.values(changed).flat())];
  if (!files.length) return null;
  const items = files.map((file) => `${file} (${roles.filter((role) => changed[role].includes(file)).join(", ")})`);
  return `Changed since these roles last read them: ${items.join("; ")}. Check that the saved roles still agree with each file, and have each role run aya team whoami again.`;
}
