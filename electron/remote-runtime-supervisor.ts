import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import * as path from "node:path";

export interface RemoteRuntimeSupervisor {
  stop(): Promise<void>;
  shutdown(): Promise<void>;
}

/** Holds terminal authority in memory while replacing a crashed worker. SSH bridges never own it. */
export function superviseRemoteRuntime(home: string, onReady?: (pid: number) => void): Promise<RemoteRuntimeSupervisor> {
  let authority = randomBytes(64);
  let child: ChildProcess;
  let restart: ReturnType<typeof setTimeout> | undefined;
  let stopping = false;
  let stopFlight: Promise<void> | undefined;
  let stopped: (() => void) | undefined;
  let attempts = 0;
  const stop = (shutdown: boolean): Promise<void> => stopFlight ??= new Promise<void>(resolve => {
    stopping = true;
    if (restart) clearTimeout(restart);
    stopped = () => { authority.fill(0); resolve(); };
    if (child?.connected && child.exitCode === null && child.signalCode === null) child.send({ type: shutdown ? "runtime:shutdown" : "runtime:stop" });
    else if (child?.pid && child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
    else stopped();
  });
  return new Promise(resolve => {
    let ready = false;
    const launch = () => {
      const worker = spawn(process.execPath, [path.join(__dirname, "remote-runtime-cli.js"), "worker", "--home", home], {
        stdio: ["ignore", "ignore", "inherit", "ipc", "pipe"],
        env: { ...process.env, AYA_HOME: home, AYA_DEV: "", AYA_REMOTE_RUNTIME_FD: "4" },
      });
      child = worker;
      const pipe = worker.stdio[4] as NodeJS.WritableStream | null;
      pipe?.on("error", () => {});
      pipe?.end(authority);
      worker.on("message", (raw: unknown) => {
        if (worker !== child) return;
        const message = raw as { type?: string; authority?: string } | null;
        if (message?.type !== "runtime:ready" || typeof message.authority !== "string" || message.authority.length !== 88) return;
        const next = Buffer.from(message.authority, "base64");
        if (next.length !== 64) { next.fill(0); return; }
        authority.fill(0); authority = next; attempts = 0;
        onReady?.(worker.pid!);
        if (!ready) { ready = true; resolve({ stop: () => stop(false), shutdown: () => stop(true) }); }
      });
      worker.on("error", error => process.stderr.write(`Aya runtime worker: ${error.message}\n`));
      worker.once("close", () => {
        if (stopping) { stopped?.(); return; }
        const delay = [250, 1000, 3000, 10000, 30000][Math.min(attempts++, 4)];
        process.stderr.write(`Aya runtime worker stopped; reconnecting to its preserved terminals in ${delay}ms.\n`);
        restart = setTimeout(launch, delay);
      });
    };
    launch();
  });
}
