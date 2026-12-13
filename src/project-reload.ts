// Pure merge for hot-reloading project configs edited outside the app (#4).
// Extracted from App.tsx's config-changed handler so the conflict semantics
// can be tested without React (same pattern as pty-event-reducer).
//
// The one UX rule behind every branch here (maintainer decision on #4):
// editing a file must never unexpectedly kill running terminals. Live
// TerminalStates are therefore never removed by a reload - the sidebar renders
// from the terminals map, so a tab deleted on disk keeps its live row until
// the user closes it.

import type { ProjectConfig, TerminalState } from "./types";
import { compactDir } from "./project-path";

/** Disk wins for every project it still contains; a project missing from disk
 *  survives only while it is open (it becomes "unsaved" - the next in-app save
 *  recreates the file). Closed projects missing from disk drop off the list.
 *  Disk order is kept; open survivors append in their current order. */
export function mergeProjectsFromDisk(
  disk: ProjectConfig[],
  current: ProjectConfig[],
  openSlugs: ReadonlySet<string>,
): ProjectConfig[] {
  const diskSlugs = new Set(disk.map((p) => p.slug));
  const survivors = current.filter(
    (p) => !diskSlugs.has(p.slug) && openSlugs.has(p.slug),
  );
  return [...disk, ...survivors];
}

/** TerminalState entries for tabs that exist in an (open) project's config but
 *  not in the terminals map yet - i.e. tabs added by an external edit. They
 *  start as "idle" and WITHOUT a PTY: the process spawns only when the pane
 *  becomes visible / the user activates it (decision 2 on #4). Existing
 *  entries are never touched here - removal/cwd conflicts are resolved by
 *  keeping the live terminal as-is (decisions 1 and 3). */
export function terminalsForNewTabs(
  project: ProjectConfig,
  existing: Readonly<Record<string, TerminalState>>,
): TerminalState[] {
  return project.tabs
    .filter((tab) => !existing[tab.id])
    .map((tab) => ({
      id: tab.id,
      projectSlug: project.slug,
      presetId: tab.presetId,
      name: tab.name,
      cwd: tab.cwd ?? project.directory,
      status: "idle" as const,
      bell: false,
      exitCode: null,
      spawnDeferred: true,
      ...(tab.sessionId ? { sessionId: tab.sessionId } : {}),
      ...(tab.sharedDir ? { sharedDir: true as const } : {}),
      ...(tab.interfaceMode ? { interfaceMode: tab.interfaceMode } : {}),
      ...(tab.teamLaunch ? { teamLaunch: true } : {}),
      ...(tab.initialBoardCard ? { initialBoardCard: tab.initialBoardCard } : {}),
    }));
}

/** One-call application of an external edit to the terminals map: per-tab
 *  non-destructive updates plus entries for newly-added tabs, across all OPEN
 *  projects. Pure and reference-stable (same map back when nothing changed),
 *  so the App handler stays a single line instead of a clone-tracking loop. */
export function applyExternalProjectEdits(
  terminals: Readonly<Record<string, TerminalState>>,
  projects: ProjectConfig[],
  openSlugs: ReadonlySet<string>,
): Record<string, TerminalState> {
  let next = terminals as Record<string, TerminalState>;
  for (const project of projects) {
    if (!openSlugs.has(project.slug)) continue;
    next = withTabUpdatesFromDisk(next, project);
    const added = terminalsForNewTabs(project, next);
    if (added.length === 0) continue;
    if (next === terminals) next = { ...terminals };
    for (const t of added) next[t.id] = t;
  }
  return next;
}

/** Apply non-destructive per-tab updates from disk to live terminals: an
 *  external rename (or preset change) shows up immediately, but status,
 *  exitCode, cwd and the PTY itself stay untouched. Returns the same reference
 *  when nothing changed so React can skip the re-render. */
export function withTabUpdatesFromDisk(
  terminals: Readonly<Record<string, TerminalState>>,
  project: ProjectConfig,
): Record<string, TerminalState> {
  let next: Record<string, TerminalState> | null = null;
  for (const tab of project.tabs) {
    const t = terminals[tab.id];
    if (!t || t.projectSlug !== project.slug) continue;
    if (t.name === tab.name && t.presetId === tab.presetId) continue;
    if (!next) next = { ...terminals };
    next[tab.id] = { ...t, name: tab.name, presetId: tab.presetId };
  }
  return next ?? (terminals as Record<string, TerminalState>);
}

/** Projects shown in the recent-projects dropdown: closed projects and already-open
 *  projects (selecting an open project switches to its tab), filtered by name or path. */
/** How many of the most recently opened projects head the unfiltered menu. */
export const RECENT_MENU_PINNED = 3;

/** How well `text` matches `q` (both lower case): 0 is no match, higher is better. Whole text,
 *  then its start, then a word's start, then anywhere, then the letters in order (a fuzzy match). */
export function matchScore(text: string, q: string): number {
  if (!q || !text) return 0;
  if (text === q) return 6;
  if (text.startsWith(q)) return 5;
  const at = text.indexOf(q);
  if (at > 0 && /[^a-z0-9]/.test(text[at - 1])) return 4;
  if (at > 0) return 3;
  let i = 0;
  for (const ch of text) if (ch === q[i] && ++i === q.length) return 1;
  return 0;
}

/** Best match of `q` over a project's name (weighted first) and its other text, 0 when none. */
export function projectMatchScore(name: string, others: (string | undefined)[], q: string): number {
  const nameScore = matchScore(name.toLowerCase(), q);
  // Fuzzy matches only count on the name: on paths they match almost anything.
  const otherScore = Math.max(0, ...others.map(v => {
    const s = v ? matchScore(v.toLowerCase(), q) : 0;
    return s > 1 ? s : 0;
  }));
  return nameScore > 0 ? nameScore * 10 : otherScore;
}

/** The recent-projects menu: without a filter, the three most recently opened projects, then the
 *  other local ones, then the remote ones (each by name); with one, the matching projects, local
 *  before remote, best match first. `recent` lists slugs, most recently opened first. */
export function recentMenuProjects(
  closedProjects: ProjectConfig[],
  openProjects: ProjectConfig[],
  filter: string,
  homeDir: string,
  recent: string[] = [],
): ProjectConfig[] {
  const all = [...closedProjects, ...openProjects];
  const rank = new Map(recent.map((slug, i) => [slug, i]));
  const recency = (p: ProjectConfig) => rank.get(p.slug) ?? Number.MAX_SAFE_INTEGER;
  const byRecencyThenName = (a: ProjectConfig, b: ProjectConfig) =>
    recency(a) - recency(b) || a.name.localeCompare(b.name);
  const q = filter.trim().toLowerCase();
  if (q.length === 0) {
    const pinned = all.filter(p => rank.has(p.slug)).sort(byRecencyThenName).slice(0, RECENT_MENU_PINNED);
    const rest = all.filter(p => !pinned.includes(p))
      .sort((a, b) => Number(!!a.remote) - Number(!!b.remote) || a.name.localeCompare(b.name));
    return [...pinned, ...rest];
  }
  const scored = all.map(p => ({
    p,
    score: projectMatchScore(p.name, [
      compactDir(p.directory, homeDir), p.directory,
      p.remote?.label, p.remote?.sshTarget, p.remote?.directory, p.remote ? undefined : "local",
    ], q),
  })).filter(x => x.score > 0);
  scored.sort((a, b) => Number(!!a.p.remote) - Number(!!b.p.remote) || b.score - a.score ||
    byRecencyThenName(a.p, b.p));
  return scored.map(x => x.p);
}
