import { spawn } from "node:child_process";
import { mkdir, rmdir } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { githubProjectName } from "../shared/github-project.cjs";
import { expandPath } from "./config";

function runClone(url: string, destination: string, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn("git", ["clone", "--", url, destination], {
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
      timer = setTimeout(() => stop("SIGKILL"), 1500);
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
    if ((error as NodeJS.ErrnoException).code === "EEXIST") throw new Error("Folder already exists. Use Browse to choose another parent folder.");
    throw error;
  }
  try {
    signal.throwIfAborted();
    await runClone(url, destination, signal);
    return signal.aborted ? null : destination;
  } catch (error) {
    // Git removes its partial checkout. Never recursively delete a folder the user may have written to.
    await rmdir(destination).catch(() => undefined);
    if (signal.aborted) return null;
    throw error;
  }
}
