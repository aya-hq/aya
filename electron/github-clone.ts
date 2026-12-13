import { spawn } from "node:child_process";
import { lstat, mkdir, mkdtemp, rename, rmdir } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { CLONE_FOLDER_EXISTS, githubProjectName } from "../shared/github-project.cjs";
import { expandPath } from "./config";

// Uncalibrated grace period for Git to clean up after SIGTERM.
const CLONE_STOP_GRACE_MS = 1_500;

function runClone(url: string, cwd: string, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn("git", ["clone", "--", url, "."], {
      cwd,
      detached: process.platform !== "win32",
      stdio: "ignore",
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never" },
    });
    let timer: NodeJS.Timeout | undefined;
    const stop = (sig: NodeJS.Signals) => {
      if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
      try {
        if (process.platform === "win32") child.kill(sig);
        else process.kill(-child.pid, sig);
      } catch { /* already stopped */ }
    };
    const abort = () => {
      stop("SIGTERM");
      timer = setTimeout(() => stop("SIGKILL"), CLONE_STOP_GRACE_MS);
    };
    signal.addEventListener("abort", abort, { once: true });
    child.once("error", () => reject(new Error("Could not start Git. Check your Git installation.")));
    child.once("close", code => {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      if (code === 0) resolve();
      else reject(new Error("Could not clone the repository. Check the URL, network and GitHub access."));
    });
  });
}

export async function cloneGitHub(url: string, parent: string, signal: AbortSignal): Promise<string | null> {
  const name = githubProjectName(url);
  if (!name || (!isAbsolute(parent) && !parent.startsWith("~/"))) throw new Error("Invalid GitHub repository or parent folder.");
  const root = expandPath(parent);
  const destination = join(root, name);
  if (signal.aborted) return null;
  await mkdir(root, { recursive: true });
  // Reserve the name exclusively. Git itself would accept an existing empty directory.
  try {
    await mkdir(destination);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") throw new Error(CLONE_FOLDER_EXISTS);
    throw error;
  }
  const reserved = await lstat(destination, { bigint: true });
  const stillReserved = async () => {
    const current = await lstat(destination, { bigint: true }).catch(() => null);
    return current?.isDirectory() && current.dev === reserved.dev && current.ino === reserved.ino;
  };
  let staging: string | undefined;
  try {
    // Git writes in a private sibling, never through the requested name.
    // The checkout itself retains the normal permissions for a new project.
    staging = await mkdtemp(join(root, ".aya-clone-"));
    const checkout = join(staging, name);
    await mkdir(checkout);
    signal.throwIfAborted();
    await runClone(url, checkout, signal);
    if (!await stillReserved()) throw new Error(`The project folder changed during cloning. Checkout kept at ${checkout}.`);
    // POSIX rename refuses a nonempty directory or a substituted symlink.
    await rename(checkout, destination);
    return signal.aborted ? null : destination;
  } catch (error) {
    if (await stillReserved()) await rmdir(destination).catch(() => undefined);
    if (signal.aborted) return null;
    throw error;
  } finally {
    // Only remove empty directories. A completed checkout may still be there.
    if (staging) {
      await rmdir(join(staging, name)).catch(() => undefined);
      await rmdir(staging).catch(() => undefined);
    }
  }
}
