// The "tree" layout's pure parts: which projects show expanded, what a terminal's branch label says, and which of a
// collapsed project's terminals its row summarises.
import type { CheckoutBranch } from "../shared/ipc-types";

/** Expanded slugs as saved; anything unreadable is no project expanded. */
export function parseExpanded(raw: string | null | undefined): string[] {
  try {
    const value: unknown = JSON.parse(raw ?? "[]");
    return Array.isArray(value) ? value.filter((slug): slug is string => typeof slug === "string") : [];
  } catch { return []; }
}

/** The active project always shows expanded; the others as the user left them. */
export function isExpanded(slug: string, expanded: readonly string[], activeSlug: string | null): boolean {
  return slug === activeSlug || expanded.includes(slug);
}

export interface BranchLabel { text: string; detached: boolean; worktree: boolean; title: string }

/** A terminal's label: its branch when that is not the repository's default branch, or a detached HEAD's short SHA.
 *  On the default branch, or outside a repository, there is none. */
export function branchLabel(info: CheckoutBranch | undefined): BranchLabel | null {
  if (!info) return null;
  if (info.detached) return { text: info.detached, detached: true, worktree: info.worktree, title: `Detached HEAD at ${info.detached}` };
  if (!info.branch) return null;
  const defaults = info.defaultBranch ? [info.defaultBranch] : ["main", "master"];
  if (defaults.includes(info.branch)) return null;
  return { text: info.branch, detached: false, worktree: info.worktree, title: `${info.worktree ? "Worktree on branch" : "Branch"} ${info.branch}` };
}

/** The statuses a collapsed project's row shows: the terminals that want attention or are at work, most urgent first. */
export function attentionKinds(kinds: readonly string[]): string[] {
  const order = ["error", "waiting", "disconnected", "working"];
  return kinds.filter(kind => order.includes(kind)).sort((a, b) => order.indexOf(a) - order.indexOf(b));
}
