import { releaseSpawn } from "../spawnSession";
import { PRESET_ID_BOARD } from "../preset-ids";
import {
  useCallback,
  useRef,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from "react";
import { cancelPendingTerminalAttach } from "../pending-terminal-attach";
import {
  activeProjectAfterClose,
  dedupeSlugs,
  mergeGitInfo,
  uniqueProjectName,
  withFirstTab,
  type MissingDirEntry,
  type NewProjectModalState,
} from "../project-helpers";
import {
  BUILTIN_SHELL,
  type Preset,
  type ProjectCollectionState,
  type ProjectConfig,
  type ProjectGitInfo,
  type RemoteProjectCreateResult,
  type TerminalState,
} from "../types";
import { stopTerminalForClose } from "../terminal-kill-refusal";
import type { ProjectEventInput } from "../project-timeline";
import { saveProjectTabs } from "../project-persistence";

interface ProjectActionsOptions {
  projectsRef: RefObject<ProjectConfig[]>;
  allProjectsRef: RefObject<ProjectConfig[]>;
  projectStateRef: RefObject<ProjectCollectionState>;
  terminalsRef: RefObject<Record<string, TerminalState>>;
  presetsRef: RefObject<Preset[]>;
  setProjects: Dispatch<SetStateAction<ProjectConfig[]>>;
  setAllProjects: Dispatch<SetStateAction<ProjectConfig[]>>;
  setTerminals: Dispatch<SetStateAction<Record<string, TerminalState>>>;
  setActiveProjectId: Dispatch<SetStateAction<string | null>>;
  setActiveTabByProject: Dispatch<SetStateAction<Record<string, string | null>>>;
  setSingleViewByProject: Dispatch<SetStateAction<Record<string, string | null>>>;
  setWarmProjectSlugs: Dispatch<SetStateAction<string[]>>;
  setGit: Dispatch<SetStateAction<Record<string, ProjectGitInfo>>>;
  setProjectFallbacks: Dispatch<SetStateAction<Record<string, string>>>;
  setRemotePresetsByProject: Dispatch<SetStateAction<Record<string, Preset[]>>>;
  setNewProjectModal: Dispatch<SetStateAction<NewProjectModalState | null>>;
  missingDirQueue: MissingDirEntry[];
  setMissingDirQueue: Dispatch<SetStateAction<MissingDirEntry[]>>;
  homeDir: string;
  updateProjectCollection: (next: ProjectCollectionState) => void;
  persistProject: (slug: string, nextTerminals: Record<string, TerminalState>) => Promise<void>;
  hydrateProjectTerminals: (project: ProjectConfig, effectiveCwd: string) => void;
  appendProjectEvent: (event: ProjectEventInput) => void;
}

export function useProjectActions({
  projectsRef,
  allProjectsRef,
  projectStateRef,
  terminalsRef,
  presetsRef,
  setProjects,
  setAllProjects,
  setTerminals,
  setActiveProjectId,
  setActiveTabByProject,
  setSingleViewByProject,
  setWarmProjectSlugs,
  setGit,
  setProjectFallbacks,
  setRemotePresetsByProject,
  setNewProjectModal,
  missingDirQueue,
  setMissingDirQueue,
  homeDir,
  updateProjectCollection,
  persistProject,
  hydrateProjectTerminals,
  appendProjectEvent,
}: ProjectActionsOptions) {
  /** Reorder project tabs. Persists the new slug order to disk so a
   *  restart preserves the user's choice. */
  const reorderProjects = useCallback(async (orderedSlugs: string[]) => {
    const nextOrder = dedupeSlugs([
      ...orderedSlugs,
      ...projectStateRef.current.order.filter(
        (slug) => !orderedSlugs.includes(slug),
      ),
    ]);
    setProjects((prev) => {
      const bySlug = new Map(prev.map((p) => [p.slug, p]));
      const out: ProjectConfig[] = [];
      // Reordered ones first in their new order
      for (const slug of orderedSlugs) {
        const p = bySlug.get(slug);
        if (p) out.push(p);
      }
      // Then anything not mentioned (shouldn't happen normally) goes after
      for (const p of prev) {
        if (!orderedSlugs.includes(p.slug)) out.push(p);
      }
      return out;
    });
    updateProjectCollection({
      ...projectStateRef.current,
      order: nextOrder,
    });
  }, [updateProjectCollection, projectStateRef, setProjects]);

  /** Reorder a project's terminal tabs. Walks the terminals map and
   *  rebuilds it with the new key order — `project.tabs` is derived from
   *  this map's filter+map so persistence comes along for free. */
  const reorderTerminalsInProject = useCallback(
    (slug: string, orderedIds: string[]) => {
      setTerminals((prev) => {
        const next: Record<string, TerminalState> = {};
        for (const id of orderedIds) {
          const t = prev[id];
          if (t && t.projectSlug === slug) next[id] = t;
        }
        for (const [id, t] of Object.entries(prev)) {
          if (!(id in next)) next[id] = t;
        }
        void persistProject(slug, next).catch(error => console.error("Could not save terminal changes", error));
        return next;
      });
    },
    [persistProject, setTerminals],
  );

  /** Rename a project — updates the JSON's `name` field. The slug (file
   *  identity) stays the same so existing references aren't broken. */
  const renameProject = useCallback(
    async (slug: string, newName: string) => {
      const trimmed = newName.trim();
      if (!trimmed) return;
      const project = projectsRef.current.find((p) => p.slug === slug);
      if (!project || project.name === trimmed) return;
      const updated = { ...project, name: trimmed };
      setAllProjects((prev) =>
        prev.map((p) => (p.slug === slug ? updated : p)),
      );
      setProjects((prev) =>
        prev.map((p) => (p.slug === slug ? updated : p)),
      );
      try {
        await saveProjectTabs(updated);
      } catch (err) {
        console.error("renameProject failed:", err);
      }
    },
    [projectsRef, setAllProjects, setProjects],
  );

  /** Remove a project from this window. A move keeps its PTYs in the host;
   * closing the project also requests a stop and puts it first in recent. */
  const releaseProject = useCallback((
    slug: string,
    owned = Object.values(terminalsRef.current).filter(
      (t) => t.projectSlug === slug,
    ),
    recent = projectStateRef.current.recent,
  ) => {
    for (const terminal of owned) releaseSpawn(terminal.id);
    const remainingTerminals = { ...terminalsRef.current };
    for (const terminal of owned) delete remainingTerminals[terminal.id];
    terminalsRef.current = remainingTerminals;
    setTerminals((prev) => {
      const next = { ...prev };
      for (const t of owned) delete next[t.id];
      return next;
    });
    setActiveTabByProject((prev) => {
      const next = { ...prev };
      delete next[slug];
      return next;
    });
    setSingleViewByProject((prev) => {
      const next = { ...prev };
      delete next[slug];
      return next;
    });
    setWarmProjectSlugs((prev) => prev.filter((s) => s !== slug));
    const project = projectsRef.current.find(p => p.slug === slug);
    const remaining = projectsRef.current.filter((p) => p.slug !== slug);
    projectsRef.current = remaining;
    setProjects(remaining);
    const collection = {
      ...projectStateRef.current,
      open: remaining.map((p) => p.slug),
      recent,
    };
    projectStateRef.current = collection;
    updateProjectCollection(collection);
    setActiveProjectId((cur) => {
      return activeProjectAfterClose(cur, slug, remaining);
    });
    setGit((prev) => {
      const next = { ...prev };
      delete next[slug];
      const directories = new Set([
        project?.directory,
        ...(project?.tabs.map(t => t.cwd) ?? []),
        ...owned.map(t => t.cwd),
      ]);
      for (const directory of directories) {
        if (
          directory &&
          !remaining.some(
            p => p.directory === directory || p.tabs.some(t => t.cwd === directory),
          )
        ) {
          delete next[directory];
        }
      }
      return next;
    });
    setProjectFallbacks((prev) => {
      const next = { ...prev };
      delete next[slug];
      return next;
    });
  }, [
    updateProjectCollection,
    setGit,
    projectStateRef,
    projectsRef,
    setActiveProjectId,
    setActiveTabByProject,
    setProjectFallbacks,
    setProjects,
    setSingleViewByProject,
    setTerminals,
    setWarmProjectSlugs,
    terminalsRef,
  ]);

  /** Close the project tab without deleting its JSON config. Closed projects
   *  stay available from search / recent projects but do not auto-reopen. */
  const closingProjects = useRef(new Map<string, Promise<(string | null)[]>>());
  const closeProject = useCallback(async (slug: string) => {
    const project = projectsRef.current.find(p => p.slug === slug);
    if (!project || closingProjects.current.has(slug)) return;
    const owned = Object.values(terminalsRef.current).filter(
      (t) => t.projectSlug === slug,
    );
    const releaseAttachCloses = owned.map(t => cancelPendingTerminalAttach(t.id));
    const stopping = Promise.all(owned.map(async terminal => {
      if (terminal.presetId === PRESET_ID_BOARD) return null;
      const reason = await stopTerminalForClose(terminal.id);
      return reason === null ? null : `${terminal.name}: ${reason}`;
    }));
    closingProjects.current.set(slug, stopping);
    try {
      releaseProject(slug, owned, dedupeSlugs([slug, ...projectStateRef.current.recent]));
      const failures = await stopping;
      const unconfirmed = failures.filter(reason => reason !== null);
      if (unconfirmed.length) {
        appendProjectEvent({ projectSlug: slug, level: "error", title: `${project.name} closed. Some terminals may still be running.`,
          detail: unconfirmed.join("\n") });
      }
    } finally {
      for (const release of releaseAttachCloses) release();
      closingProjects.current.delete(slug);
    }
  }, [appendProjectEvent, releaseProject, projectStateRef, projectsRef, terminalsRef]);

  /** Move a project (its tab + running terminals) to another Aya window, or
   *  tear it out into a new one. Local projects only for now - a remote
   *  project's directory lives on the remote host, so the adopt-by-directory
   *  flow can't resolve it there. The project stays here until the target
   *  window has saved it, so a failed move loses nothing. */
  const movingSlugs = useRef(new Set<string>());
  const moveProjectToWindow = useCallback(
    (slug: string, target: number | "new", at?: { x: number; y: number }) => {
      const project = projectsRef.current.find((p) => p.slug === slug);
      // A project already on its way waits for that move to finish.
      if (!project || project.remote || movingSlugs.current.has(slug)) return;
      movingSlugs.current.add(slug);
      void window.aya.adoptProjectInWindow(project.directory, target, at).then(
        () => {
          // Chrome semantics: a window that loses its last tab closes itself.
          // Without this the emptied window lingers (often hidden behind another)
          // and keeps showing up as a phantom "Move to window…" target.
          const emptiesThisWindow = projectsRef.current.every((p) => p.slug === slug);
          releaseProject(slug);
          if (emptiesThisWindow) void window.aya.closeWindow();
        },
        (error) => {
          console.warn(`[aya] could not move ${project.directory} to another window:`, error);
          window.alert(`Aya could not move ${project.name} to the other window, so it stays here.`);
        },
      ).finally(() => movingSlugs.current.delete(slug));
    },
    [releaseProject, projectsRef],
  );

  /** Puts `project` among this window's open projects (replacing an entry with its slug) and makes it the active one. */
  const showProject = useCallback(
    (project: ProjectConfig) => {
      const nextProjects = [
        ...projectsRef.current.filter((p) => p.slug !== project.slug),
        project,
      ];
      projectsRef.current = nextProjects;
      setProjects(nextProjects);
      setActiveProjectId(project.slug);
      updateProjectCollection({
        ...projectStateRef.current,
        order: dedupeSlugs([...projectStateRef.current.order, project.slug]),
        open: nextProjects.map((p) => p.slug),
        recent: dedupeSlugs([project.slug, ...projectStateRef.current.recent]),
      });
    },
    [updateProjectCollection, projectStateRef, projectsRef, setActiveProjectId, setProjects],
  );

  const openKnownProject = useCallback(
    async (project: ProjectConfig) => {
      // Reopening the same saved IDs waits for the close request. Other
      // projects and new IDs can be opened while the old host answers.
      const stopping = closingProjects.current.get(project.slug);
      if (stopping) await stopping;
      const alreadyOpen = projectsRef.current.find(
        (p) => p.slug === project.slug,
      );
      if (alreadyOpen) {
        setActiveProjectId(alreadyOpen.slug);
        return;
      }
      showProject(project);

      if (project.remote) {
        // No git entry for remotes: activeGitDirectory is null for them, so the
        // status bar has nothing to look up and renders no git strip.
        hydrateProjectTerminals(project, project.remote.directory);
        void window.aya
          .listRemotePresets(project.remote.sshTarget)
          .then((remotePresets) => {
            setRemotePresetsByProject((prev) => ({
              ...prev,
              [project.slug]: remotePresets,
            }));
          })
          .catch(() => undefined);
        return;
      }
      const exists = await window.aya.dirExists(project.directory);
      if (!projectsRef.current.some(({ slug }) => slug === project.slug)) return;
      if (exists) {
        hydrateProjectTerminals(project, project.directory);
        void window.aya.getGitInfo(project.directory).then((info) => {
          setGit((g) => mergeGitInfo(g, project.directory, info));
        });
      } else {
        setMissingDirQueue((prev) => [
          ...prev,
          {
            slug: project.slug,
            name: project.name,
            directory: project.directory,
          },
        ]);
      }
    },
    [
      hydrateProjectTerminals,
      showProject,
      setGit,
      projectsRef,
      setActiveProjectId,
      setMissingDirQueue,
      setRemotePresetsByProject,
    ],
  );

  const onCreateProject = useCallback(
    async (name: string, directory: string) => {
      try {
        const project = await window.aya.createProject(name, directory);
        const withTabs = withFirstTab(project, presetsRef.current[0] ?? BUILTIN_SHELL);
        const [shellTab] = withTabs.tabs;
        void saveProjectTabs(withTabs);
        setAllProjects((prev) => [...prev, withTabs]);
        setTerminals((prev) => ({
          ...prev,
          [shellTab.id]: {
            id: shellTab.id,
            projectSlug: withTabs.slug,
            presetId: shellTab.presetId,
            name: shellTab.name,
            cwd: withTabs.directory,
            status: "running",
            bell: false,
            exitCode: null,
          },
        }));
        setActiveTabByProject((prev) => ({
          ...prev,
          [withTabs.slug]: shellTab.id,
        }));
        showProject(withTabs);
        void window.aya.getGitInfo(withTabs.directory).then((info) =>
          setGit((g) => mergeGitInfo(g, withTabs.directory, info)),
        );
        setNewProjectModal(null);
        return true;
      } catch (err) {
        // A replayed aya open after a reload: the old page's create of this directory can reach main after this page
        // read the project list, so the name is taken by the very project to open, which may still have no tab.
        const found = (await window.aya.listProjects().catch(() => [])).find((p) => !p.remote && p.directory === directory);
        if (found) {
          const existing = withFirstTab(found, presetsRef.current[0] ?? BUILTIN_SHELL);
          if (existing !== found) void saveProjectTabs(existing);
          setAllProjects((prev) => [...prev.filter((p) => p.slug !== existing.slug), existing]);
          await openKnownProject(existing);
          setNewProjectModal(null);
          return true;
        }
        console.error(err);
        alert(err instanceof Error ? err.message : String(err));
        return false;
      }
    },
    [
      openKnownProject,
      showProject,
      setGit,
      presetsRef,
      setActiveTabByProject,
      setAllProjects,
      setNewProjectModal,
      setTerminals,
    ],
  );

  const onCreateRemoteProject = useCallback(
    async (result: RemoteProjectCreateResult, sshTarget: string) => {
      try {
        const remoteProject = result.project;
        const localProject = await window.aya.createRemoteProject({
          name: remoteProject.name,
          directory: remoteProject.directory,
          hostId: result.host.id,
          label: result.host.name || result.host.id,
          sshTarget,
        });
        // Replace any existing entry with the same slug rather than append:
        // createRemoteProject is idempotent now (re-opening an existing remote
        // project returns it), so a blind push would duplicate it.
        setAllProjects((prev) => [
          ...prev.filter((p) => p.slug !== localProject.slug),
          localProject,
        ]);
        setRemotePresetsByProject((prev) => ({
          ...prev,
          [localProject.slug]: result.presets,
        }));
        showProject(localProject);
        setNewProjectModal(null);
      } catch (err) {
        console.error(err);
        alert(err instanceof Error ? err.message : String(err));
      }
    },
    [
      showProject,
      setAllProjects,
      setNewProjectModal,
      setRemotePresetsByProject,
    ],
  );

  const dequeueMissingDir = useCallback(() => {
    setMissingDirQueue((q) => q.slice(1));
  }, [setMissingDirQueue]);

  const handleCreateMissingDir = useCallback(async () => {
    const entry = missingDirQueue[0];
    if (!entry) return;
    await window.aya.createDir(entry.directory);
    const project = projectsRef.current.find((p) => p.slug === entry.slug);
    if (project) {
      hydrateProjectTerminals(project, project.directory);
      void window.aya.getGitInfo(project.directory).then((info) => {
        setGit((g) => mergeGitInfo(g, project.directory, info));
      });
    }
    dequeueMissingDir();
  }, [missingDirQueue, hydrateProjectTerminals, dequeueMissingDir, setGit, projectsRef]);

  const handleUseHomeForMissingDir = useCallback(() => {
    const entry = missingDirQueue[0];
    if (!entry) return;
    setProjectFallbacks((prev) => ({ ...prev, [entry.slug]: homeDir }));
    const project = projectsRef.current.find((p) => p.slug === entry.slug);
    if (project) {
      hydrateProjectTerminals(project, homeDir);
    }
    dequeueMissingDir();
  }, [
    missingDirQueue,
    homeDir,
    hydrateProjectTerminals,
    dequeueMissingDir,
    projectsRef,
    setProjectFallbacks,
  ]);

  const showNewProjectModal = useCallback(() => {
    setNewProjectModal({
      defaults: { directory: "~/" },
      lockDirectory: false,
      title: "Open project",
      hint: window.aya.cloneGitHub
        ? "Paste a GitHub URL or enter a directory. Press Tab to complete paths."
        : "Type a project directory. Press Tab to complete paths.",
    });
  }, [setNewProjectModal]);

  /** Opens the project for `absDir`, or else creates one named after the directory (with a numeric suffix if that
   *  name is taken; it can be renamed later), silently. "known" when the project was already known, else whether
   *  it was created (a failure was shown already). */
  const openOrCreate = useCallback(
    async (absDir: string): Promise<"known" | boolean> => {
      const existing = allProjectsRef.current.find((p) => p.directory === absDir);
      if (existing) {
        await openKnownProject(existing);
        return "known";
      }
      return onCreateProject(uniqueProjectName(allProjectsRef.current, absDir), absDir);
    },
    [onCreateProject, openKnownProject, allProjectsRef],
  );

  const submitProjectFromModal = useCallback(
    async (directory: string) => {
      const exists = await window.aya.dirExists(directory);
      if (!exists) {
        throw new Error("Directory does not exist.");
      }
      // onCreateProject closes the modal itself once the project is made.
      if ((await openOrCreate(await window.aya.expandPath(directory))) === "known") setNewProjectModal(null);
    },
    [openOrCreate, setNewProjectModal],
  );

  const openProject = async (rawDir: string) => {
    const absDir = await window.aya.expandPath(rawDir);
    // A failed create was shown already; it still has to fail the open, so the open stays unconfirmed.
    if (!(await openOrCreate(absDir))) throw new Error(`no project for ${absDir}`);
  };

  return {
    reorderProjects,
    reorderTerminalsInProject,
    renameProject,
    closeProject,
    moveProjectToWindow,
    openKnownProject,
    onCreateRemoteProject,
    handleCreateMissingDir,
    handleUseHomeForMissingDir,
    showNewProjectModal,
    submitProjectFromModal,
    openProject,
  };
}
