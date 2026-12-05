import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import * as path from "node:path";

/** Runs each call once every earlier call with its key has settled, whether it failed or not. */
export function oneAtATime(): <T>(key: string, work: () => Promise<T>) => Promise<T> {
  const running = new Map<string, Promise<unknown>>();
  return async (key, work) => {
    const mine = (running.get(key) ?? Promise.resolve()).catch(() => {}).then(work);
    running.set(key, mine);
    try {
      return await mine;
    } finally {
      if (running.get(key) === mine) running.delete(key);
    }
  };
}

/** A lock file is taken over when the process that wrote it is gone, or it is older than this. */
export const STALE_LOCK_MS = 10_000;
/** Its holder touches it this often while the work runs, so a long work is not taken for stale. */
export const LOCK_TOUCH_MS = STALE_LOCK_MS / 2;
/** A held lock is tried again after LOCK_RETRY_MIN_MS plus up to LOCK_RETRY_JITTER_MS, so waiters do not retry in step. */
export const LOCK_RETRY_MIN_MS = 5;
export const LOCK_RETRY_JITTER_MS = 20;

/** Runs `work` while this process holds `lockFile`, so another process (Aya and Aya Dev) waits for it.
 *  A dir where the lock cannot be made is one `work` cannot write either: it runs and fails as it would. */
export async function withFileLock<T>(lockFile: string, work: () => Promise<T>): Promise<T> {
  // Outside the loop: mkdir under a file says EEXIST, which there would read as a lock held by another process.
  await fs.mkdir(path.dirname(lockFile), { recursive: true }).catch(() => {});
  const token = `${process.pid} ${randomUUID()}`;
  const aside = `${lockFile}.${token}`;
  const read = (file: string) => fs.readFile(file, "utf8").catch(() => null);
  for (;;) {
    try {
      await fs.writeFile(lockFile, token, { flag: "wx" });
      break;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") return work();
    }
    const stale = await staleLock(lockFile);
    if (stale === null) await new Promise((r) => setTimeout(r, LOCK_RETRY_MIN_MS + Math.random() * LOCK_RETRY_JITTER_MS));
    // Moved aside, not removed: of two waiters that saw it stale one moves it; one that moved a lock taken since puts it back.
    else if (await fs.rename(lockFile, aside).then(() => true, () => false)) {
      if ((await read(aside)) !== stale) await fs.link(aside, lockFile).catch(() => {});
      await fs.rm(aside, { force: true });
    }
  }
  const touch = setInterval(() => void fs.utimes(lockFile, new Date(), new Date()).catch(() => {}), LOCK_TOUCH_MS).unref();
  try {
    return await work();
  } finally {
    clearInterval(touch);
    if ((await read(lockFile)) === token) await fs.rm(lockFile, { force: true });
  }
}

/** The stale lock's text, or null while it is held. */
async function staleLock(lockFile: string): Promise<string | null> {
  const [text, stat] = await Promise.all([fs.readFile(lockFile, "utf8"), fs.stat(lockFile)]).catch(() => [null, null] as const);
  if (text === null || Date.now() - stat.mtimeMs > STALE_LOCK_MS) return text;
  const pid = Number(text.split(" ")[0]);
  if (!Number.isInteger(pid) || pid <= 0) return null; // written but its pid not yet
  try {
    process.kill(pid, 0);
    return null;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "ESRCH" ? text : null;
  }
}
