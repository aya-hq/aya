// Remote IPC: directories, presets, health and projects on another computer over ssh, and the machines the status
// bar and Settings > Compute manage (the same functions `aya machines` runs).

import { createProjectCatalog } from "../remote-project-catalog";
import * as os from "node:os";
import type { IpcMain } from "electron";
import { listProjects } from "../config";
import { handleMachinesRequest, machinesDiscover, machinesSetup, machinesStatus, machinesUiSetup } from "../machines";
import { ayaMachinesDeps } from "../machines-dialog";
import { MACHINES_CONFIGURE_DELAY_MS } from "../paths";
import {
  checkRemoteHealth,
  createRemoteDirectory,
  createRemoteProjectOnHost,
  listRemoteDirectory,
  listRemotePresets,
} from "../remote-client";
import { requireString } from "../validation";
import { listPresets } from "../presets";
import { forgetRemoteConnection, listRemoteConnections, remoteConnection, saveRemoteConnection } from "../remote-connections";
import { installRemoteRuntime } from "../remote-runtime-package";
import { exportRemoteProfile, remoteProfilePreview, REMOTE_PROFILE_MAX_BYTES } from "../remote-profiles";
import { runRemoteRequest } from "../remote-client";

export interface RemoteIpcDeps {
  ipcMain: Pick<IpcMain, "handle">;
  ayaHome: string;
}

export function registerRemoteIpc(deps: RemoteIpcDeps): void {
  const { ipcMain } = deps;
  const catalog = createProjectCatalog(target => runRemoteRequest(target, null));
  ipcMain.handle("remote:project-catalog", async () => {
    const saved = listRemoteConnections(deps.ayaHome);
    const targets = new Map(saved.map(c => [c.sshTarget, c.label]));
    for (const { remote } of await listProjects()) {
      if (remote && !targets.has(remote.sshTarget) && !remoteConnection(remote.sshTarget, deps.ayaHome)?.hidden) {
        targets.set(remote.sshTarget, remote.label);
      }
    }
    return catalog(targets);
  });
  ipcMain.handle("remote:resolve-project", async (_event, target: unknown, id: unknown, path: unknown) => {
    const directory = requireString(path, "remote:resolve-project.directory");
    const hostId = requireString(id, "remote:resolve-project.hostId");
    const { host, presets, projects } = await runRemoteRequest(requireString(target, "remote:resolve-project.target"), null);
    const project = projects.find(p => !p.remote && p.directory === directory);
    if (host.id !== hostId || !project) throw new Error("This project is no longer available on that host.");
    return { host, presets, project };
  });
  const selectedProfiles = async (raw: unknown) => {
    if (!Array.isArray(raw) || !raw.length || raw.length > 32 || raw.some(id => typeof id !== "string" || id.length > 128) || new Set(raw).size !== raw.length) throw new Error("Select between 1 and 32 distinct agent presets.");
    const presets = await listPresets();
    return Promise.all(raw.map(async id => {
      const preset = presets.find(p => p.id === id);
      if (!preset) throw new Error("The selected local preset no longer exists.");
      return exportRemoteProfile(preset);
    }));
  };
  ipcMain.handle("remote:connections", () => listRemoteConnections(deps.ayaHome));
  ipcMain.handle("remote:forget", (_e, target: unknown) => forgetRemoteConnection(requireString(target, "remote:forget.target"), deps.ayaHome));
  ipcMain.handle("remote:install", (_e, target: unknown) => installRemoteRuntime(requireString(target, "remote:install.target")));
  ipcMain.handle("remote:profile-preview", (_e, ids: unknown) => selectedProfiles(ids).then(bundles => bundles.map(remoteProfilePreview)));
  ipcMain.handle("remote:profile-sync", async (_e, target: unknown, ids: unknown) => {
    const sshTarget = requireString(target, "remote:profile-sync.target");
    if (remoteConnection(sshTarget)?.mode !== "managed") throw new Error("Prepare this machine with Aya Remote before synchronizing profiles.");
    const profiles = await selectedProfiles(ids);
    if (Buffer.byteLength(JSON.stringify(profiles)) > REMOTE_PROFILE_MAX_BYTES) throw new Error("Selected profiles exceed 1 MiB. Synchronize fewer presets at once.");
    const { response } = await runRemoteRequest(sshTarget, { type: "profile:sync", profiles });
    if (response.type !== "profile:sync-result" || !Array.isArray(response.presets)) throw new Error("The host did not confirm the profile sync.");
    return { profiles: profiles.map(remoteProfilePreview), presets: response.presets };
  });
  ipcMain.handle(
    "remote:list-directory",
    async (_e, sshTarget: unknown, directory: unknown) =>
      listRemoteDirectory(
        requireString(sshTarget, "remote:list-directory.sshTarget"),
        typeof directory === "string" ? directory : undefined,
      ).then(async listing => {
        await saveRemoteConnection({ sshTarget: requireString(sshTarget, "remote:list-directory.sshTarget"), label: listing.host.name,
          hostId: listing.host.id, mode: "existing", lastConnectedAt: new Date().toISOString() }, deps.ayaHome);
        return listing;
      }),
  );
  ipcMain.handle(
    "remote:create-directory",
    async (_e, sshTarget: unknown, directory: unknown) =>
      createRemoteDirectory(
        requireString(sshTarget, "remote:create-directory.sshTarget"),
        requireString(directory, "remote:create-directory.directory"),
      ),
  );
  ipcMain.handle("remote:list-presets", async (_e, sshTarget: unknown) =>
    listRemotePresets(requireString(sshTarget, "remote:list-presets.sshTarget")),
  );
  ipcMain.handle("remote:health", async (_e, sshTarget: unknown) =>
    checkRemoteHealth(requireString(sshTarget, "remote:health.sshTarget")),
  );
  ipcMain.handle(
    "remote:create-project",
    async (_e, sshTarget: unknown, directory: unknown, name: unknown) =>
      createRemoteProjectOnHost(
        requireString(sshTarget, "remote:create-project.sshTarget"),
        requireString(directory, "remote:create-project.directory"),
        typeof name === "string" ? name : undefined,
      ),
  );

  // A click in Aya is the user's own yes, so these adds, removes and backend changes ask no dialog; an agent's
  // `aya machines add`, `remove` and `configure` do.
  const machinesDeps = {
    ...ayaMachinesDeps(deps.ayaHome, os.homedir(), () => null, () => listProjects()),
    confirmAdd: async () => true,
    confirmRemove: async () => true,
    confirmConfigure: async () => true,
  };
  ipcMain.handle("machines:status", () => machinesStatus(machinesDeps));
  ipcMain.handle("machines:setup", (e) => e.sender ? machinesUiSetup(machinesDeps) : machinesSetup(machinesDeps));
  ipcMain.handle("machines:discover", (_e, id: unknown) => machinesDiscover(requireString(id, "machines:discover.id"), machinesDeps));
  ipcMain.handle("machines:configure", async (_e, argv: unknown, token: unknown) => {
    if (!Array.isArray(argv) || !argv.every((a) => typeof a === "string") || argv[0] !== "configure" || (token !== undefined && typeof token !== "string")) {
      throw new Error("machines:configure needs configuration arguments and optional token input");
    }
    if (MACHINES_CONFIGURE_DELAY_MS) await new Promise((resolve) => setTimeout(resolve, MACHINES_CONFIGURE_DELAY_MS));
    return (await handleMachinesRequest({ argv, ...(typeof token === "string" ? { token } : {}) }, machinesDeps)).output;
  });
  ipcMain.handle("machines:command", async (_e, argv: unknown) => {
    if (!Array.isArray(argv) || !argv.every((a) => typeof a === "string") || !["add", "remove", "claim", "release"].includes(argv[0])) {
      throw new Error("machines:command takes add, remove, claim or release with text arguments");
    }
    return (await handleMachinesRequest({ argv, user: os.userInfo().username }, machinesDeps)).output;
  });
}
