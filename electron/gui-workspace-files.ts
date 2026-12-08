// The files a Conversation GUI composer offers after `@`: what git tracks or would track in the pane's workspace
// (ignored files left out), or outside a repository a bounded walk that skips dot and dependency folders.
import { execFile } from "node:child_process";
import * as fs from "node:fs/promises";
import * as path from "node:path";

export const WORKSPACE_FILE_LIMIT = 20000;
const GIT_TIMEOUT_MS = 4000;
const GIT_MAX_BYTES = 32 * 1024 * 1024;
const WALK_MAX_DEPTH = 8;
const CACHE_MS = 15000;
const SKIPPED_FOLDERS = new Set(["node_modules", "vendor", "dist", "build", "target", "__pycache__"]);

export interface WorkspaceFiles { files: string[]; truncated: boolean }

function gitFiles(cwd: string): Promise<string[] | null> {
  return new Promise(resolve => {
    execFile("git", ["-C", cwd, "ls-files", "-z", "--cached", "--others", "--exclude-standard"],
      { timeout: GIT_TIMEOUT_MS, maxBuffer: GIT_MAX_BYTES, encoding: "utf8", env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" } },
      (error, stdout) => resolve(error ? null : stdout.split("\0").filter(Boolean)));
  });
}

async function walkFiles(root: string, limit: number): Promise<string[]> {
  const files: string[] = [];
  const visit = async (dir: string, depth: number): Promise<void> => {
    if (files.length > limit || depth > WALK_MAX_DEPTH) return;
    let entries: import("node:fs").Dirent[];
    try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch { return; }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (files.length > limit) return;
      if (entry.name.startsWith(".")) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { if (!SKIPPED_FOLDERS.has(entry.name)) await visit(full, depth + 1); }
      else if (entry.isFile()) files.push(path.relative(root, full).split(path.sep).join("/"));
    }
  };
  await visit(root, 0);
  return files;
}

/** Repeated `@` lookups in one workspace reuse a listing for a few seconds. */
export function createWorkspaceFiles({ now = Date.now, limit = WORKSPACE_FILE_LIMIT, listGit = gitFiles, walk = walkFiles } = {}) {
  const cache = new Map<string, { at: number; result: Promise<WorkspaceFiles> }>();
  return (cwd: string): Promise<WorkspaceFiles> => {
    const hit = cache.get(cwd);
    if (hit && now() - hit.at < CACHE_MS) return hit.result;
    const result = (async () => {
      const listed = (await listGit(cwd)) ?? await walk(cwd, limit);
      return { files: listed.slice(0, limit), truncated: listed.length > limit };
    })();
    cache.set(cwd, { at: now(), result });
    result.catch(() => cache.delete(cwd));
    return result;
  };
}

export const workspaceFiles = createWorkspaceFiles();
