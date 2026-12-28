// A role should name the project file that holds its rules, not copy them. When that file changes the role's text
// does not, so Aya compares the file with the role's last `aya team whoami`, which tells the agent to read it again.

import { promises as fs } from "node:fs";
import * as path from "node:path";
import { real, within } from "./team-files";
import type { TeamStore } from "./team-store";
import type { ProjectConfig, TeamDefinition } from "./types";

const BETWEEN_NAMES = /[\s"'`()<>[\],;:|*]+/;
/** What may follow the name: the sentence's punctuation, or a link's section. */
const AFTER_NAME = /^(\W*|#.*)$/;

/** The Markdown files `text` names. Split, not matched: a match over one long word is quadratic in Aya's main process. */
function namedFiles(text: string): string[] {
  return text.split(BETWEEN_NAMES).flatMap((word) => {
    const end = word.toLowerCase().lastIndexOf(".md") + ".md".length;
    // "@docs/rules.md" is how an agent CLI imports the file.
    return end >= ".md".length && AFTER_NAME.test(word.slice(end)) ? [word.slice(0, end).replace(/^@/, "")] : [];
  });
}

/** When the project's file last changed, in the whole milliseconds a whoami is recorded in; null for anything else. */
async function changedAt(root: string, file: string): Promise<number | null> {
  if (!within(await real(file), root)) return null;
  const stat = await fs.stat(file).catch(() => null);
  return stat?.isFile() ? Math.floor(stat.mtimeMs) : null;
}

/** Per role with a pane: the files its text or the protocol names that changed since the role last ran whoami. */
export async function changedRuleFiles(project: ProjectConfig, team: TeamDefinition, store: TeamStore): Promise<Record<string, string[]>> {
  const [read, root] = await Promise.all([store.whoamiTimes(), real(project.directory)]);
  const shared = namedFiles(team.protocol);
  const times = new Map<string, number | null>();
  const changed: Record<string, string[]> = {};
  for (const role of team.roles) {
    if (!(role.id in read)) continue;
    const own = namedFiles([role.responsibilities, role.mustNot, ...role.sendsTo.map((s) => s.what)].join("\n"));
    const names = new Set([...own, ...shared].map((name) => path.relative(project.directory, path.resolve(project.directory, name))));
    for (const name of names) {
      if (!times.has(name)) times.set(name, await changedAt(root, path.resolve(project.directory, name)));
      if ((times.get(name) ?? 0) > Date.parse(read[role.id])) (changed[role.id] ??= []).push(name);
    }
  }
  return changed;
}

/** The changed files as a lead round's section, one line; null when there are none. */
export function rulesSection(changed: Record<string, string[]>): string | null {
  const roles = Object.keys(changed);
  const files = [...new Set(Object.values(changed).flat())];
  if (!files.length) return null;
  const items = files.map((file) => `${file} (${roles.filter((role) => changed[role].includes(file)).join(", ")})`);
  return `Changed since these roles last ran aya team whoami: ${items.join("; ")}. Check that the saved roles still agree with each file, and have each role run it again.`;
}
