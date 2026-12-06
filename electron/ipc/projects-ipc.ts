// Project IPC: the project list, each window's slice of the open projects (read and save), creating and updating
// projects, and a cloned repo's own .aya/project.json.

import type { BrowserWindow, IpcMain, IpcMainInvokeEvent } from "electron";
import {
  createProject,
  createRemoteProject,
  listProjects,
  listProjectState,
  saveProjectState,
  updateProject,
} from "../config";
import { projectStateTransaction } from "../project-state-queue";
import { PROJECTS_STATE_DELAY_MS } from "../paths";
import { readRepoProjectConfig } from "../project-local";
import type { ProjectCollectionState } from "../types";
import { requireRecord, requireString, validateProjectCollectionState, validateProjectConfig } from "../validation";

export interface ProjectsIpcDeps {
  ipcMain: Pick<IpcMain, "handle">;
  senderWindow: (e: IpcMainInvokeEvent) => BrowserWindow | null;
  /** A window's slice of the on-disk state (multi-window). */
  stateForWindow: (state: ProjectCollectionState, windowId: number) => ProjectCollectionState;
  /** A window's saved slice merged into the state on disk (null when it could not be read). */
  mergeSave: (state: ProjectCollectionState, windowId: number, disk: ProjectCollectionState | null) => ProjectCollectionState;
}

/** `mine` saved by a client that last read or saved `base`, over the state now on `disk`: what the client changed since
 *  `base` wins, and what changed on disk since then stays (a project another window closed is not reopened). */
function mergeOverBase(base: ProjectCollectionState, mine: ProjectCollectionState, disk: ProjectCollectionState): ProjectCollectionState {
  // A list the client left as it was is the disk's, so it keeps a reorder made elsewhere.
  const list = (key: "order" | "open" | "recent") => JSON.stringify(mine[key]) === JSON.stringify(base[key]) ? disk[key] : [
    ...mine[key].filter((slug) => disk[key].includes(slug) || !base[key].includes(slug)),
    ...disk[key].filter((slug) => !base[key].includes(slug) && !mine[key].includes(slug)),
  ];
  const record = (key: "activeTab" | "singleView") => {
    const merged = { ...disk[key] };
    for (const slug of new Set([...Object.keys(base[key] ?? {}), ...Object.keys(mine[key] ?? {})])) {
      const value = mine[key]?.[slug];
      if (value === base[key]?.[slug]) continue;
      if (value === undefined) delete merged[slug];
      else merged[slug] = value;
    }
    return merged;
  };
  const activeProject = mine.activeProject === base.activeProject ? disk.activeProject : mine.activeProject;
  return { ...mine, order: list("order"), open: list("open"), recent: list("recent"), activeProject, activeTab: record("activeTab"), singleView: record("singleView") };
}

export function registerProjectsIpc(deps: ProjectsIpcDeps): void {
  const { ipcMain } = deps;
  const senderWindow = (e: IpcMainInvokeEvent) => (e.sender ? deps.senderWindow(e) : null);
  ipcMain.handle("projects:list", async () => listProjects());
  ipcMain.handle("projects:state", async (e) => {
    if (PROJECTS_STATE_DELAY_MS) await new Promise((resolve) => setTimeout(resolve, PROJECTS_STATE_DELAY_MS));
    const state = await listProjectState();
    const win = senderWindow(e);
    // Each window sees only its own open-project slice (multi-window). No window (Aya Web's stub event has no
    // sender, the remote server path) gets the full on-disk state, and saves it whole in the same transaction.
    return win ? deps.stateForWindow(state, win.id) : state;
  });
  ipcMain.handle("projects:save-state", async (e, state: unknown, base?: unknown) => {
    const valid = validateProjectCollectionState(state);
    const win = senderWindow(e);
    // Aya Web sends the state it last read or saved as `base`, so only its own changes since then go over the disk's.
    const read = base === undefined ? null : validateProjectCollectionState(base);
    if (!win) {
      return projectStateTransaction(async () =>
        saveProjectState(read ? mergeOverBase(read, valid, await listProjectState()) : valid),
      );
    }
    return projectStateTransaction(async () => {
      const disk = await listProjectState().catch(() => null);
      return saveProjectState(deps.mergeSave(valid, win.id, disk));
    });
  });
  ipcMain.handle("projects:create", async (_e, name: unknown, dir: unknown) =>
    createProject(
      requireString(name, "projects:create.name"),
      requireString(dir, "projects:create.dir"),
    ),
  );
  ipcMain.handle("projects:create-remote", async (_e, req: unknown) => {
    const r = requireRecord(req, "projects:create-remote.req");
    const field = (key: string) => requireString(r[key], `projects:create-remote.${key}`);
    return createRemoteProject({
      name: field("name"),
      directory: field("directory"),
      hostId: field("hostId"),
      label: field("label"),
      sshTarget: field("sshTarget"),
    });
  });
  ipcMain.handle("projects:update", async (_e, project: unknown) =>
    updateProject(validateProjectConfig(project)),
  );
  ipcMain.handle("projects:read-repo-config", async (_e, dir: unknown) =>
    readRepoProjectConfig(requireString(dir, "projects:read-repo-config.dir")),
  );
}
