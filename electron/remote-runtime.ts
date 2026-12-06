/** The SSH host's main process. No Electron lifecycle, window, browser or global hook installation. */
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { randomUUID } from "node:crypto";
import { AYA_HOME, REMOTE_SOCKET_PATH } from "./paths";
import { PtyHostClient } from "./pty-host-client";
import { ownerProcessStartIdentity } from "./pty-owner-client";
import { findAuthTransferTicket } from "./pty-host-auth-ticket";
import { startRemoteServerOn } from "./remote-server";
import { RemotePtySessions } from "./remote-pty-sessions";
import { RemoteProfileStore } from "./remote-profiles";
import { initializeRemoteSessionsOnStartup } from "./remote-session-restore";
import { createProject, listProjects, updateProjectFromLatest } from "./config";
import { writeFileAtomic } from "./atomic-write";
import { repairProcessPath } from "./shell-path";
import type { Preset } from "./presets";

async function acquireLock(): Promise<() => Promise<void>> {
  const lock = path.join(AYA_HOME, "runtime.lock");
  for (let attempt = 0; attempt < 2; attempt++) {
    try { await fs.mkdir(lock, { mode: 0o700 }); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      let previous: { pid: number; identity: string };
      try { previous = JSON.parse(await fs.readFile(path.join(lock, "owner.json"), "utf8")); }
      catch { throw new Error("Another Aya runtime is starting, or its startup lock needs inspection."); }
      if (!Number.isSafeInteger(previous.pid) || previous.pid < 2 || typeof previous.identity !== "string") throw new Error("Invalid Aya runtime lock; inspect it before starting another runtime.");
      const identity = ownerProcessStartIdentity(previous.pid);
      if (identity === previous.identity) throw new Error("Aya Remote Runtime is already running.");
      if (identity === null) {
        try { process.kill(previous.pid, 0); throw new Error("The existing runtime identity cannot be verified."); }
        catch (e) { if ((e as NodeJS.ErrnoException).code !== "ESRCH") throw e; }
      }
      await fs.rm(lock, { recursive: true });
      continue;
    }
    try {
      const identity = ownerProcessStartIdentity(process.pid);
      if (!identity) throw new Error("Cannot verify this runtime's process identity.");
      await fs.writeFile(path.join(lock, "owner.json"), JSON.stringify({ pid: process.pid, identity }), { mode: 0o600, flag: "wx" });
    } catch (error) { await fs.rm(lock, { recursive: true, force: true }); throw error; }
    return async () => { await fs.rm(lock, { recursive: true, force: true }); };
  }
  throw new Error("Could not acquire the Aya runtime lock.");
}

export async function startRemoteRuntime(continuityAuthority?: Buffer): Promise<{ authority: Buffer; stop: () => Promise<void>; shutdown: () => Promise<void> }> {
  process.umask(0o077);
  await fs.mkdir(AYA_HOME, { recursive: true, mode: 0o700 });
  const unlock = await acquireLock();
  let ticket;
  try { ticket = await findAuthTransferTicket(AYA_HOME); }
  catch (error) { await unlock(); throw error; }
  const host = new PtyHostClient(path.join(__dirname, "pty-host.js"), undefined, ticket ? undefined : continuityAuthority);
  const profiles = new RemoteProfileStore(AYA_HOME);
  let closeServer: (() => Promise<void>) | undefined;
  try {
    await repairProcessPath();
    if (ticket) await host.redeemAnnouncedCapability(ticket);
    const status = await host.hostStatus();
    if (!status.identity || status.authentication || status.principalBusy || status.ownerUnavailable) throw new Error(status.authentication?.reason ?? "The terminal host could not be safely attached. Existing processes were preserved.");
    const presets = async (): Promise<Preset[]> => [
      { id: "shell", name: "Shell", icon: "$", color: "", command: "$SHELL" },
      ...await profiles.presets(),
    ];
    const sessions = new RemotePtySessions({
      listProjects,
      listPresets: presets,
      spawn: async (terminalId, project, preset, cols, rows) => {
        const scoped = await profiles.prepare(preset.id, terminalId) ?? preset;
        // Durable intent before fork: an interrupted launch must remain discoverable, never silently respawn.
        await updateProjectFromLatest(project.slug, p => ({ ...p, tabs: [...p.tabs.filter(t => t.id !== terminalId), { id: terminalId, name: preset.name, presetId: preset.id, remoteTerminal: true }] }));
        await host.spawn({ ptyId: terminalId, projectSlug: project.slug, presetId: preset.id,
          command: scoped.command, agent: scoped.agent, agentConfigDir: scoped.configDir, cwd: project.directory, cols, rows });
        const pid = await host.getPid(terminalId);
        const startIdentity = typeof pid === "number" ? ownerProcessStartIdentity(pid) : null;
        if (typeof pid !== "number" || !startIdentity) throw new Error("The remote process could not be confirmed. Reconnect before retrying.");
        return { pid, startIdentity };
      },
      write: (id, data) => host.write(id, data),
      resize: (id, cols, rows) => host.resize(id, cols, rows),
      exit: id => host.kill(id),
    });
    await initializeRemoteSessionsOnStartup({ sessions, listProjects, getPid: id => host.getPid(id), getOutput: id => host.getRemoteOutput(id),
      processStartIdentity: ownerProcessStartIdentity, isAlive: pid => { try { process.kill(pid, 0); return true; } catch { return false; } },
      attach: () => host.attachWebContents(sessions),
    });
    let hostId: string;
    try { hostId = await fs.readFile(path.join(AYA_HOME, "host-id"), "utf8"); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      hostId = randomUUID(); await writeFileAtomic(path.join(AYA_HOME, "host-id"), hostId, 0o600);
    }
    closeServer = startRemoteServerOn(REMOTE_SOCKET_PATH, {
      appVersion: (require("../package.json") as { version: string }).version,
      host: { id: hostId, name: os.hostname(), user: os.userInfo().username, platform: process.platform },
      getSnapshot: async () => {
        const projects = await listProjects();
        return { projects, presets: await presets(), projectState: { version: 1, order: projects.map(p => p.slug), open: projects.map(p => p.slug), recent: projects.map(p => p.slug) } };
      },
      createProject,
      terminalSessions: sessions,
      syncProfiles: raw => profiles.sync(raw),
    });
    let stopping: Promise<void> | undefined;
    const stop = (shutdown: boolean) => stopping ??= (async () => {
      if (shutdown) await host.shutdown();
      else if (!await host.announceOrdinaryQuit()) throw new Error("Could not hand over terminal ownership; runtime remains alive to preserve sessions.");
      await closeServer?.();
      host.dispose();
      await unlock();
    })().catch(error => { stopping = undefined; throw error; });
    return { authority: host.continuityAuthority(), stop: () => stop(false), shutdown: () => stop(true) };
  } catch (error) {
    await closeServer?.();
    host.dispose();
    await unlock();
    throw error;
  }
}
