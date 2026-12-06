import { createPollingTask } from "../polling-task";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Dispatch, RefObject, SetStateAction } from "react";
import { mergeGitInfo, type GitInfo } from "../project-helpers";
import { GIT_STATUS_POLL_INTERVAL_MS } from "../ui-timing";
import { PRESET_ID_BOARD } from "../preset-ids";
import { gitContextCwd } from "../worktree";
import type { GitHubLink, ProjectConfig, TerminalState, WorktreeStatus } from "../types";

const NO_WORKTREES: WorktreeStatus[] = [];

interface GitStatusOptions {
  projects: ProjectConfig[];
  activeProjectId: string | null;
  projectFallbacks: Record<string, string>;
  activeTerminal: TerminalState | null;
  activeTabId: string | null;
  projectTerminals: readonly TerminalState[];
  trackWorktreeTerminals: boolean;
  projectsRef: RefObject<ProjectConfig[]>;
  activeProjectIdRef: RefObject<string | null>;
  findProject: (projects: ProjectConfig[], slug: string) => ProjectConfig | null;
  pollVisible: (refresh: () => void, intervalMs: number) => () => void;
  samePollPayload: <T>(prev: T, next: T) => boolean;
}

const EMPTY_CWDS: Readonly<Record<string, string>> = {};

export function useGitStatus({
  projects,
  activeProjectId,
  projectFallbacks,
  activeTerminal,
  activeTabId,
  projectTerminals,
  trackWorktreeTerminals,
  projectsRef,
  activeProjectIdRef,
  findProject,
  pollVisible,
  samePollPayload,
}: GitStatusOptions) {
  const [git, setGit] = useState<Record<string, GitInfo>>({});
  const [githubLinks, setGithubLinks] = useState<
    Record<string, GitHubLink | null>
  >({});
  // Worktrees of the active (local) project, with branch + dirty count. Polled
  // (not loaded once per project switch) because an agent asked to "work in a
  // worktree" creates one mid-session — it has to show up without a restart.
  // Feeds the status bar's checkout picker; the sidebar's worktree grouping and
  // launcher target additionally require the experimental flag. Tagged with the
  // project it was read for, so after a switch the previous project's list
  // neither shows nor unpins the new project's pin.
  const [worktreeRead, setWorktreeRead] = useState<{ slug: string; list: WorktreeStatus[] } | null>(null);
  const [observedCwds, setObservedCwds] = useState<{ slug: string; paths: Record<string, string> }>();
  const terminalCwds = observedCwds && observedCwds.slug === activeProjectId ? observedCwds.paths : EMPTY_CWDS;
  const rememberCwd = useCallback((slug: string, id: string, cwd: string) => {
    setObservedCwds(previous => {
      const paths = previous?.slug === slug ? previous.paths : {};
      return paths[id] === cwd ? previous : { slug, paths: { ...paths, [id]: cwd } };
    });
  }, []);
  // Bumped after a create/remove so the poll effect re-fires immediately;
  // without it a freshly created worktree would wait out the poll interval.
  const [worktreeNudge, setWorktreeNudge] = useState(0);
  // Checkout the user PINNED in the status bar (slug -> path), overriding the
  // "follow the console" default. Session-only: a pin is a look-at-this-now
  // decision, not a project setting.
  const [pinnedCheckout, setPinnedCheckout] = useState<Record<string, string>>(
    {},
  );
  // Checkout root the ACTIVE terminal is really in: its process cwd (which a
  // `cd` moves) resolved to the enclosing git root. null until the first read,
  // or when it can't be determined — then the spawn cwd stands in.
  const [liveCheckout, setLiveCheckout] = useState<string | null>(null);
  // The active project's own checkout — where a terminal with no worktree
  // binding runs. null for remote projects (no local working tree).
  const activeProjectCheckout = useMemo(() => {
    if (!activeProjectId) return null;
    const project = findProject(projects, activeProjectId);
    if (!project || project.remote) return null;
    const base = projectFallbacks[project.slug] ?? project.directory;
    return gitContextCwd(base, activeTerminal?.cwd);
  }, [activeProjectId, projects, projectFallbacks, activeTerminal?.cwd, findProject]);
  const worktrees = activeProjectCheckout && worktreeRead?.slug === activeProjectId ? worktreeRead.list : NO_WORKTREES;

  // Follow the console: read the active terminal's REAL cwd (a `cd` — or an
  // agent that made itself a worktree and moved into it — leaves the spawn cwd
  // behind) and resolve it to the enclosing checkout root, since the cwd can be
  // a subdirectory. Only the active terminal needs a separate git root lookup.
  const liveCwdRef = useRef<string | null>(null);
  useEffect(() => {
    liveCwdRef.current = null;
    setLiveCheckout(null);
    if (!activeTabId || !activeProjectId || !activeProjectCheckout) return;
    const task = createPollingTask(async signal => {
      const cwd = await window.aya.ptyCwd(activeTabId);
      if (signal.aborted || !cwd || cwd === liveCwdRef.current) return null;
      return { cwd, root: await window.aya.getGitRoot(cwd) };
    }, result => {
      if (!result) return;
      rememberCwd(activeProjectId, activeTabId, result.cwd);
      liveCwdRef.current = result.cwd; setLiveCheckout(result.root);
    });
    const stop = pollVisible(task.refresh, GIT_STATUS_POLL_INTERVAL_MS);
    return () => { stop(); task.stop(); };
  }, [activeTabId, activeProjectId, activeProjectCheckout, pollVisible, rememberCwd]);

  const inactiveTerminals = useRef<readonly TerminalState[]>([]);
  inactiveTerminals.current = projectTerminals;
  const activeTab = useRef(activeTabId);
  activeTab.current = activeTabId;
  const hasLinkedWorktree = worktrees.some(tree => !tree.isMain && !tree.bare && !tree.prunable);
  useEffect(() => {
    if (!trackWorktreeTerminals || !activeProjectId || !activeProjectCheckout || !hasLinkedWorktree) return;
    // Probe one inactive terminal per tick. On macOS each probe spawns lsof,
    // so a project with many tabs must not turn a refresh into a process burst.
    let cursor = 0;
    const task = createPollingTask(async () => {
      const candidates = inactiveTerminals.current.filter(terminal =>
        terminal.id !== activeTab.current && terminal.exitCode === null &&
        terminal.presetId !== PRESET_ID_BOARD && !terminal.remoteHost && !terminal.sshTarget,
      );
      if (!candidates.length) return null;
      const terminal = candidates[cursor++ % candidates.length];
      const cwd = await window.aya.ptyCwd(terminal.id);
      return cwd && { id: terminal.id, cwd };
    }, result => {
      // The active poll now owns the tab if it was selected during the read.
      if (result && result.id !== activeTab.current) rememberCwd(activeProjectId, result.id, result.cwd);
    });
    const stop = pollVisible(task.refresh, GIT_STATUS_POLL_INTERVAL_MS);
    return () => { stop(); task.stop(); };
  }, [trackWorktreeTerminals, activeProjectId, activeProjectCheckout, hasLinkedWorktree, pollVisible, rememberCwd]);

  // The checkout the status bar's git surface describes, in priority order:
  // what the user pinned in the picker, else where the console actually is,
  // else the terminal's spawn cwd (a worktree binding or the project dir).
  // null = nothing to read (no project, or a remote one).
  const activeGitDirectory = useMemo(() => {
    if (!activeProjectCheckout) return null;
    const pinned = activeProjectId ? pinnedCheckout[activeProjectId] : null;
    return pinned ?? liveCheckout ?? activeProjectCheckout;
  }, [activeProjectCheckout, activeProjectId, pinnedCheckout, liveCheckout]);

  // Status-bar branch / dirty count goes stale once you `git checkout` in a
  // shell or commit something — there's no inotify watch, just a small poll
  // for the active checkout. ~50ms subprocess, 3s cadence; cancelled on
  // project / worktree-tab switch.
  useEffect(() => {
    if (!activeGitDirectory) return;
    const task = createPollingTask(() => window.aya.getGitInfo(activeGitDirectory), info => {
      setGit(g => mergeGitInfo(g, activeGitDirectory, info));
    });
    const stop = pollVisible(task.refresh, GIT_STATUS_POLL_INTERVAL_MS);
    return () => { stop(); task.stop(); };
  }, [activeGitDirectory, pollVisible]);

  // Poll the active local project's worktrees (with branch + dirty count). It
  // used to load once per project switch, which meant a worktree an agent
  // created during the session stayed invisible until you switched away and
  // back. `git worktree list` is ~8ms and the per-worktree status calls only
  // run when there is more than one checkout to tell apart.
  useEffect(() => {
    if (!activeProjectId || !activeProjectCheckout) return;
    const task = createPollingTask(() => window.aya.getGitWorktreeStatus(activeProjectCheckout), list => {
      setWorktreeRead(prev => prev?.slug === activeProjectId && samePollPayload(prev.list, list) ? prev : { slug: activeProjectId, list });
    });
    const stop = pollVisible(task.refresh, GIT_STATUS_POLL_INTERVAL_MS);
    return () => { stop(); task.stop(); };
  }, [activeProjectId, activeProjectCheckout, worktreeNudge, pollVisible, samePollPayload]);

  // Drop a pin whose worktree is gone (removed, or the project now points at a
  // different repo). Left in place it would aim the whole git surface at a dead
  // path, and with no branch to render there would be no chip left to click to
  // undo it. Only acts on a non-empty list, so a failed read doesn't unpin.
  useEffect(() => {
    if (!activeProjectId || worktrees.length === 0) return;
    const pinned = pinnedCheckout[activeProjectId];
    if (!pinned) return;
    // Keep the pin only while it still points at a live, branch-bearing
    // checkout. A worktree that was removed (now absent from the list) or went
    // prunable/bare (its gitdir is gone) resolves to branch null, which hides
    // the branch chip AND its picker — leaving no control to un-pin with.
    const match = worktrees.find((w) => w.path === pinned);
    if (match && !match.prunable && !match.bare) return;
    setPinnedCheckout((prev) => {
      if (!(activeProjectId in prev)) return prev;
      const next = { ...prev };
      delete next[activeProjectId];
      return next;
    });
  }, [activeProjectId, worktrees, pinnedCheckout]);

  const createWorktreesForProject = useCallback(async (request: { directory: string; slug: string; count: number; base: string }) => {
    const project = projectsRef.current.find((p) => p.slug === activeProjectId);
    if (!project || project.remote || project.directory !== request.directory) return { created: [], errors: ["Worktrees are available for local projects only."] };
    const result = await window.aya.createWorktreeBatch(request);
    if (result.created.length) setWorktreeNudge((n) => n + 1);
    return result;
  }, [activeProjectId, projectsRef]);

  const nudgeWorktrees = useCallback(() => setWorktreeNudge((n) => n + 1), []);
  const removeWorktreeForProject = useCallback(async (request: { directory: string; path: string; base: string; deleteBranch: boolean; expectedBranch: string | null }) => {
    const project = projectsRef.current.find((p) => p.slug === activeProjectId);
    if (!project || project.remote || project.directory !== request.directory) return { ok: false as const, error: "Worktrees are available for local projects only." };
    const result = await window.aya.removeWorktreeAndBranch(request);
    if (result.ok) setWorktreeNudge((n) => n + 1);
    return result;
  }, [activeProjectId, projectsRef]);

  // Status-bar checkout picker: pin a worktree, or go back to following the
  // console. Pinning by path (not index) so a worktree added or removed between
  // renders can't silently repoint the pin at a different checkout.
  const pinCheckout = useCallback(
    (path: string | null) => {
      const slug = activeProjectIdRef.current;
      if (!slug) return;
      setPinnedCheckout((prev) => {
        if (!path) {
          if (!(slug in prev)) return prev;
          const next = { ...prev };
          delete next[slug];
          return next;
        }
        return prev[slug] === path ? prev : { ...prev, [slug]: path };
      });
    },
    [activeProjectIdRef],
  );
  // Git surface (branch, dirty, diff, GitHub link) reads the active terminal's
  // checkout — see activeGitDirectory — so all of it is keyed by directory.
  const activeGit = activeGitDirectory ? (git[activeGitDirectory] ?? null) : null;
  const activeGithubLink = activeGitDirectory
    ? (githubLinks[activeGitDirectory] ?? null)
    : null;
  const activeBranch = activeGit?.branch ?? null;
  return {
    setGit,
    worktrees,
    terminalCwds,
    pinnedCheckout,
    activeGitDirectory,
    activeGit,
    activeGithubLink,
    activeBranch,
    setGithubLinks,
    createWorktreesForProject,
    removeWorktreeForProject,
    nudgeWorktrees,
    pinCheckout,
  };
}

interface GitHubLinkEffectOptions {
  showGitHubLink: boolean;
  activeGitDirectory: string | null;
  activeBranch: string | null;
  setGithubLinks: Dispatch<SetStateAction<Record<string, GitHubLink | null>>>;
}

// Called at the original GitHub effect site to preserve App's effect order.
export function useGitHubLinkEffect({
  showGitHubLink,
  activeGitDirectory,
  activeBranch,
  setGithubLinks,
}: GitHubLinkEffectOptions) {
  // Resolve the PR/branch link only when the active checkout or its branch
  // changes — `gh pr view` hits the GitHub API, so we deliberately keep it off
  // the 3s git poll. Local repos only; remote projects have no working tree.
  useEffect(() => {
    if (!showGitHubLink || !activeGitDirectory) return;
    let cancelled = false;
    void window.aya.getGitHubLink(activeGitDirectory).then((link) => {
      if (cancelled) return;
      setGithubLinks((prev) => ({ ...prev, [activeGitDirectory]: link }));
    });
    return () => {
      cancelled = true;
    };
  }, [showGitHubLink, activeGitDirectory, activeBranch, setGithubLinks]);
}
