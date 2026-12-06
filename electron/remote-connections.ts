import { randomBytes } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { AYA_HOME } from "./paths";
import { writeFileAtomic } from "./atomic-write";
import { oneAtATime } from "./keyed-queue";
import { requireSshTarget } from "./ssh";
import type { RemoteConnection } from "../shared/ipc-types";

const serialize = oneAtATime();
const ID = /^[a-f0-9]{16}$/;
const BUILD = /^[a-f0-9]{64}$/;
const fileFor = (home: string) => path.join(home, "remote-connections.json");

interface Registry { version: 1; clientId: string; connections: RemoteConnection[] }

function read(home: string): Registry | null {
  try {
    const data = JSON.parse(fs.readFileSync(fileFor(home), "utf8")) as Registry;
    if (data.version !== 1 || !ID.test(data.clientId) || !Array.isArray(data.connections) || data.connections.length > 128) throw new Error("Invalid connection registry.");
    data.connections = data.connections.filter(c => {
      try { return requireSshTarget(c.sshTarget) === c.sshTarget && typeof c.label === "string" &&
        (c.mode === "existing" || c.mode === "managed" && BUILD.test(c.build ?? "") && ID.test(c.clientId ?? "")); }
      catch { return false; }
    });
    return data;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw new Error("Saved SSH connections could not be read. Restore remote-connections.json before changing connections.");
  }
}

export function listRemoteConnections(home = AYA_HOME): RemoteConnection[] { return (read(home)?.connections ?? []).filter(c => !c.hidden); }
export function remoteConnection(target: string, home = AYA_HOME): RemoteConnection | undefined {
  return read(home)?.connections.find(c => c.sshTarget === target);
}

export async function remoteClientId(home = AYA_HOME): Promise<string> {
  return serialize(fileFor(home), async () => {
    const existing = read(home);
    if (existing) return existing.clientId;
    const data: Registry = { version: 1, clientId: randomBytes(8).toString("hex"), connections: [] };
    await writeFileAtomic(fileFor(home), JSON.stringify(data, null, 2), 0o600);
    return data.clientId;
  });
}

export async function saveRemoteConnection(connection: RemoteConnection, home = AYA_HOME): Promise<void> {
  requireSshTarget(connection.sshTarget);
  if (connection.mode === "managed") managedRemotePaths(connection);
  if (typeof connection.label !== "string" || connection.label.length > 256) throw new Error("Invalid connection label.");
  await remoteClientId(home);
  await serialize(fileFor(home), async () => {
    const data = read(home)!;
    const previous = data.connections.find(c => c.sshTarget === connection.sshTarget);
    // A successful legacy probe must never downgrade an already-managed host.
    const next = previous?.mode === "managed" && connection.mode === "existing" ?
      { ...previous, label: connection.label, hidden: false, lastConnectedAt: connection.lastConnectedAt, hostId: connection.hostId ?? previous.hostId } : connection;
    const connections = [next, ...data.connections.filter(c => c.sshTarget !== connection.sshTarget)];
    if (connections.length > 128) throw new Error("Aya has 128 saved SSH routes. Remove unused remote projects before adding another environment.");
    data.connections = connections;
    await writeFileAtomic(fileFor(home), JSON.stringify(data, null, 2), 0o600);
  });
}

export async function forgetRemoteConnection(target: string, home = AYA_HOME): Promise<void> {
  await serialize(fileFor(home), async () => {
    const data = read(home);
    if (!data) return;
    const sshTarget = requireSshTarget(target);
    data.connections = data.connections.flatMap(c => c.sshTarget !== sshTarget ? [c] : c.mode === "managed" ? [{ ...c, hidden: true }] : []);
    await writeFileAtomic(fileFor(home), JSON.stringify(data, null, 2), 0o600);
  });
}

/** These fragments contain only registry-validated hex IDs. HOME expands on the host. */
export function managedRemotePaths(connection: RemoteConnection): { home: string; cli: string } {
  if (connection.mode !== "managed" || !ID.test(connection.clientId ?? "") || !BUILD.test(connection.build ?? "")) throw new Error("Invalid managed SSH connection.");
  return { home: `"$HOME/.aya/r/${connection.clientId}"`, cli: `"$HOME/.aya/remote-runtime/${connection.build}/dist-electron/remote-runtime-cli.js"` };
}

export function remoteBridgeCommand(target: string): string {
  const c = remoteConnection(target);
  if (!c || c.mode !== "managed") return "aya remote --stdio";
  const p = managedRemotePaths(c);
  return `node ${p.cli} bridge --home ${p.home}`;
}

export function remoteRequestPrefix(target: string): string {
  const c = remoteConnection(target);
  return c?.mode === "managed" ? `env AYA_HOME=${managedRemotePaths(c).home} ` : "";
}
