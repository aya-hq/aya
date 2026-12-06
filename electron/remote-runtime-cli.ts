// Keep this entry free of Aya imports until the isolated home is selected.
import * as fs from "node:fs/promises";
import { readFileSync, closeSync } from "node:fs";
import * as path from "node:path";
import * as net from "node:net";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
const exec = promisify(execFile);

function runtimeHome(args: string[]): string {
  const i = args.indexOf("--home");
  const home = i >= 0 ? args[i + 1] : undefined;
  if (!home || !path.isAbsolute(home) || home.includes("\n") || home.includes("\0")) throw new Error("An absolute isolated --home is required.");
  return home;
}

export function runtimeServiceName(home: string): string {
  const id = path.basename(home);
  if (!/^[a-f0-9]{16}$/.test(id)) throw new Error("Invalid Aya runtime client id.");
  return `aya-remote-${id}.service`;
}

function systemdQuote(value: string): string {
  if (/[\n\r\0]/.test(value)) throw new Error("Invalid service path.");
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/%/g, "%%").replace(/\$/g, () => "$$")}"`;
}

export function runtimeServiceUnit(home: string, executable = process.execPath, script = __filename): string {
  return `[Unit]\nDescription=Aya Remote Runtime\nAfter=network.target\n\n[Service]\nType=simple\nExecStart=${[executable, script, "serve", "--home", home].map(systemdQuote).join(" ")}\nRestart=on-failure\nRestartSec=2\nKillMode=process\nTimeoutStopSec=15\nUMask=0077\n\n[Install]\nWantedBy=default.target\n`;
}

async function socketReady(home: string): Promise<boolean> {
  return new Promise(resolve => {
    const socket = net.createConnection(path.join(home, "aya-remote.sock"));
    const finish = (ready: boolean) => { socket.destroy(); resolve(ready); };
    socket.setTimeout(500, () => finish(false));
    socket.once("connect", () => finish(true));
    socket.once("error", () => finish(false));
  });
}

async function startService(home: string): Promise<void> {
  if (await socketReady(home)) return;
  await exec("systemctl", ["--user", "start", runtimeServiceName(home)], { timeout: 15_000 });
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    if (await socketReady(home)) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(`Aya runtime did not become ready. Check: journalctl --user -u ${runtimeServiceName(home)}`);
}

async function install(home: string): Promise<void> {
  if (process.platform !== "linux") throw new Error("Managed Aya Remote currently requires a Linux host. Existing Aya hosts remain supported.");
  const username = require("node:os").userInfo().username as string;
  const linger = await exec("loginctl", ["show-user", username, "--property=Linger", "--value"], { timeout: 5000 });
  if (linger.stdout.trim() !== "yes") {
    try { await exec("loginctl", ["--no-ask-password", "enable-linger", username], { timeout: 5000 }); }
    catch { throw new Error(`Enable persistent user services on this host with: loginctl enable-linger ${username}. Then choose Prepare machine again.`); }
    const verified = await exec("loginctl", ["show-user", username, "--property=Linger", "--value"], { timeout: 5000 });
    if (verified.stdout.trim() !== "yes") throw new Error("Persistent user services could not be verified.");
  }
  await fs.mkdir(home, { recursive: true, mode: 0o700 });
  const dir = path.join(require("node:os").homedir() as string, ".config", "systemd", "user");
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  const { writeFileAtomic } = await import("./atomic-write");
  await writeFileAtomic(path.join(dir, runtimeServiceName(home)), runtimeServiceUnit(home), 0o600);
  await exec("systemctl", ["--user", "daemon-reload"], { timeout: 5000 });
  await exec("systemctl", ["--user", "enable", runtimeServiceName(home)], { timeout: 5000 });
  // start is deliberately not restart: upgrading the package preserves live sessions.
  await startService(home);
  process.stdout.write(JSON.stringify({ ok: true, message: "Runtime installed as a persistent user service. Disconnecting SSH leaves sessions running." }) + "\n");
}

async function main(args: string[]): Promise<void> {
  const home = runtimeHome(args);
  process.env.AYA_HOME = home;
  delete process.env.AYA_DEV;
  if (args[0] === "install") return install(home);
  if (args[0] === "bridge") {
    await startService(home);
    const socket = net.createConnection(path.join(home, "aya-remote.sock"));
    socket.on("error", error => { process.stderr.write(error.message + "\n"); process.exitCode = 1; });
    socket.on("connect", () => { process.stdin.pipe(socket); socket.pipe(process.stdout); });
    socket.on("close", () => process.exit(process.exitCode ?? 0));
    process.stdin.on("error", () => socket.destroy());
    process.stdout.on("error", () => socket.destroy());
    return;
  }
  if (args[0] === "worker") {
    if (process.env.AYA_REMOTE_RUNTIME_FD !== "4" || !process.send) throw new Error("The runtime worker requires its supervisor's private pipe.");
    delete process.env.AYA_REMOTE_RUNTIME_FD;
    let authority: Buffer;
    try { authority = readFileSync(4); } finally { closeSync(4); }
    if (authority.length !== 64) throw new Error("Invalid runtime authority pipe.");
    const { startRemoteRuntime } = await import("./remote-runtime");
    const runtime = await startRemoteRuntime(authority);
    authority.fill(0);
    process.send({ type: "runtime:ready", authority: runtime.authority.toString("base64") });
    runtime.authority.fill(0);
    let ending = false;
    const end = (shutdown = false) => {
      if (ending) return;
      ending = true;
      void (shutdown ? runtime.shutdown() : runtime.stop()).then(() => process.exit(0)).catch(error => { ending = false; process.stderr.write(String(error) + "\n"); });
    };
    process.on("message", (message: unknown) => {
      const type = (message as { type?: string } | null)?.type;
      if (type === "runtime:stop" || type === "runtime:shutdown") end(type === "runtime:shutdown");
    });
    process.on("SIGTERM", () => end());
    process.on("SIGINT", () => end());
    process.on("SIGHUP", () => {});
    return;
  }
  if (args[0] !== "serve") throw new Error("Use install, serve or bridge with --home.");
  const { superviseRemoteRuntime } = await import("./remote-runtime-supervisor");
  const runtime = await superviseRemoteRuntime(home);
  let stopping = false;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    void runtime.stop().then(() => process.exit(0)).catch(error => { stopping = false; process.stderr.write(String(error) + "\n"); });
  };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
  process.on("SIGHUP", () => {});
}

if (require.main === module) void main(process.argv.slice(2)).catch(error => {
  process.exitCode = 1;
  process.stderr.write((error instanceof Error ? error.message : String(error)) + "\n", () => {
    // A failed worker may already have a live PTY-host socket. Its supervisor
    // retains authority; exit so it can retry rather than hanging half-started.
    if (process.argv[2] === "worker") process.exit(1);
  });
});
