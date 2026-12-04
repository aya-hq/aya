// Atomic file write: a sibling temp file renamed over the target, so a crash leaves the old or the new contents, never
// a truncated file. Used for every config Aya rewrites in place, other tools' files among them via the hook installers.

import { promises as fs } from "node:fs";
import * as path from "node:path";
import { recordConfigWrite } from "./config-echo";

import { atomicTempPath } from "./atomic-temp";
export { atomicTempPath, TMP_SUFFIX } from "./atomic-temp";

/** Permission bits of st_mode (rwx for owner, group, others plus setuid, setgid, sticky). */
const PERMISSION_BITS = 0o7777;

/** `mode`, else the mode of the file being replaced, is set exactly (umask aside) before the rename: a new inode
 *  must not widen a 0600 file to the umask default. A file that did not exist gets the umask default. */
export async function writeFileAtomic(filePath: string, data: string, mode?: number): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  mode ??= await fs.stat(filePath).then(s => s.mode & PERMISSION_BITS, () => undefined);
  // PID plus a secure random suffix: an unpredictable temp path, distinct even if two callers race.
  const tmpPath = atomicTempPath(filePath);
  try {
    // "wx": the temp file is created here or not at all. A file or symlink planted at the (random) temp path is an
    // error, never followed, so a save cannot write through it to somewhere else.
    await fs.writeFile(tmpPath, data, { mode, flag: "wx" });
    if (mode !== undefined) await fs.chmod(tmpPath, mode);
    await fs.rename(tmpPath, filePath);
    // The config watcher tells our own saves apart from outside edits by this record (see config-echo.ts).
    recordConfigWrite(filePath, data);
  } catch (err) {
    // Best effort: clean up the tmp file if the rename never happened.
    await fs.unlink(tmpPath).catch(() => {});
    throw err;
  }
}

/** A JSON config as parsed, or undefined when there is none yet; any other read or parse error is thrown. */
export async function readConfigJson(filePath: string): Promise<unknown> {
  try {
    return JSON.parse(await fs.readFile(filePath, "utf-8"));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw err;
  }
}

/** Writes a JSON config only over a missing file or one that still parses: what Aya could not read may hold the
 *  user's entries, and a save made from the state without them would drop them for good. */
export async function replaceConfigJson(filePath: string, what: string, value: unknown): Promise<void> {
  await readConfigJson(filePath).catch((err: Error) => {
    console.warn(`[aya] not saving over ${filePath}, it does not parse: ${err.message}`);
    throw new Error(`Aya could not read your saved ${what}, so it saved nothing and left them unchanged.`);
  });
  await writeFileAtomic(filePath, JSON.stringify(value, null, 2) + "\n");
}
