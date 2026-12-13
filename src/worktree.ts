// Pure helpers for the per-terminal worktree binding. A terminal can run in a
// git worktree (a cwd other than the project's own directory); this file is the
// single source for turning that binding into a persisted WorkingTab and back,
// so no persist path (launch / rename / reorder / close) can silently drop it.

import type { ProjectConfig, TerminalState, WorkingTab, Worktree } from "./types";

export function worktreeName(path: string): string {
  return path.replace(/\/+$/, "").split("/").pop() || path;
}

export function groupTerminalsByWorktree(
  worktrees: readonly Worktree[],
  terminals: readonly TerminalState[],
  liveCwds: Readonly<Record<string, string>>,
) {
  const groups = worktrees.map(worktree => ({ worktree, terminals: [] as TerminalState[] }));
  const fallback = groups.find(group => group.worktree.isMain) ?? groups[0];
  // Match complete directory segments, longest first for nested checkouts.
  const roots = groups
    .filter(({ worktree }) => !worktree.bare && !worktree.prunable)
    .map(group => ({ group, path: group.worktree.path.replace(/\/+$/, "") }))
    .sort((a, b) => b.path.length - a.path.length);
  for (const terminal of terminals) {
    const cwd = (liveCwds[terminal.id] ?? terminal.cwd).replace(/\/+$/, "");
    const match = roots.find(({ path }) => cwd === path || cwd.startsWith(path + "/"));
    (match?.group ?? fallback)?.terminals.push(terminal);
  }
  // Keep the first terminal first on screen, preserving the other checkouts' order.
  const first = groups.findIndex(group => group.terminals[0] === terminals[0]);
  if (first > 0) groups.unshift(...groups.splice(first, 1));
  return groups;
}

/** The project's canonical base directory - the cwd a plain (non-worktree) tab
 *  runs in. Remote projects live at their remote directory. */
export function projectBaseCwd(project: ProjectConfig): string {
  return project.remote ? project.remote.directory : project.directory;
}

/** The checkout the git surface (branch / dirty / diff / GitHub link) should
 *  describe: the active terminal's worktree cwd when that tab is bound to one,
 *  otherwise the project's own base directory. A plain tab spawns in the base
 *  cwd, so this is a no-op for it - but a tab running in a worktree would
 *  otherwise report the main checkout's branch and its (usually empty) diff. */
export function gitContextCwd(
  baseCwd: string,
  terminalCwd: string | null | undefined,
): string {
  return terminalCwd && terminalCwd !== baseCwd ? terminalCwd : baseCwd;
}

/** Map a live terminal back to its persisted WorkingTab. Keeps the worktree cwd
 *  binding only when it differs from the project's own directory, so an ordinary
 *  main-dir tab stays cwd-free (and keeps following the project if its directory
 *  ever moves). The agent session id rides along so a restore can resume that
 *  exact conversation. */
export function tabFromTerminal(t: TerminalState, baseCwd: string): WorkingTab {
  return {
    id: t.id,
    presetId: t.presetId,
    name: t.name,
    ...(t.cwd && t.cwd !== baseCwd ? { cwd: t.cwd } : {}),
    ...(t.sessionId ? { sessionId: t.sessionId } : {}),
    ...(t.sharedDir ? { sharedDir: true as const } : {}),
    ...(t.interfaceMode ? { interfaceMode: t.interfaceMode } : {}),
    ...(t.teamLaunch ? { teamLaunch: true } : {}),
    ...(t.sshTarget ? { sshTarget: t.sshTarget } : {}),
    ...(t.initialBoardCard ? { initialBoardCard: t.initialBoardCard } : {}),
  };
}
