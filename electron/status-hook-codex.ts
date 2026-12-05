// Codex half of AUTOMATIC agent status (#38), the follow-up to the Claude Code
// installer in electron/status-hook.ts.
//
// Codex has no per-event hook array like Claude's settings.json. Its stable
// surface is the `notify` program in ~/.codex/config.toml: a SINGLE external
// command Codex runs on a notification, passing the event as a JSON string in
// the LAST argv. Today the only event is `agent-turn-complete`, so Codex can
// report exactly one transition:
//   agent-turn-complete -> done   (turn finished)
//
// Because `notify` is singular (not an array we can add one entry to), we must
// never clobber a user's own notify program: we install ours ONLY when there is
// no top-level notify, and on removal we drop ONLY a notify line that points at
// our script. Same trust boundary as the Claude script: the program no-ops
// entirely outside an Aya terminal (AYA_SOCKET / AYA_TERMINAL_ID unset).

import { promises as fs } from "node:fs";
import * as path from "node:path";
import { writeFileAtomic } from "./atomic-write";
import { pathExists } from "./path-exists";
import { AYA_HOME, EXECUTABLE_FILE_MODE } from "./paths";
import { bundledAyaCliPath } from "./cli-path";
import { HOOK_VIA } from "./constants";
import { refreshInstalledScript } from "./usage-hook";
import { CODEX_CONFIG_FILENAME, DEFAULT_CODEX_HOME } from "./usage-codex";

/** The generated notify program, in Aya's own dir (always exists). */
export const STATUS_HOOK_CODEX_SCRIPT_FILE = path.join(
  AYA_HOME,
  "aya-status-codex-notify.sh",
);

/** Codex's config file - the one that carries `notify`. */
export function codexConfigPath(): string {
  return path.join(DEFAULT_CODEX_HOME, CODEX_CONFIG_FILENAME);
}

export interface CodexStatusHookStatus {
  /** Our notify program is the one configured. */
  configured: boolean;
  /** A DIFFERENT notify program is already set; we left it untouched. */
  conflict: boolean;
  scriptPath: string;
  configPath: string;
}

// ---- pure config.toml notify merge/unmerge (the risky part - unit-tested) ---
//
// We deliberately do NOT parse/re-serialize the whole TOML (that would lose the
// user's comments and formatting). We only ever add a single top-level line or
// remove our own, treating the value opaquely.

/** A TOML basic-string literal for a filesystem path. */
function tomlString(s: string): string {
  return `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

/** Whether a notify line is ours: the line codexNotifyLine writes, give or take spaces and a trailing comment, and
 *  nothing else. A line that merely contains the path (a user's wrapper given our script as an argument) is the
 *  user's and is never claimed or removed; the raw path is not even in our line when it holds a backslash or a
 *  quote, which is why a substring match also missed our own line there. */
function namesOurScript(line: string, scriptPath: string): boolean {
  const quoted = tomlString(scriptPath).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^\\s*notify\\s*=\\s*\\[\\s*${quoted}\\s*\\]\\s*(#.*)?$`).test(line);
}

/** The `notify = [...]` line we write. */
export function codexNotifyLine(scriptPath: string): string {
  return `notify = [${tomlString(scriptPath)}]`;
}

/** The first TOP-LEVEL `notify = ...` line, or null. "Top-level" means before
 *  the first `[table]` / `[[array]]` header - a `notify` under a table is that
 *  table's key, not Codex's global notify program. Returns the raw line so the
 *  caller can decide whether it is ours. */
export function findTopLevelNotify(toml: string): string | null {
  for (const raw of toml.split(/\r?\n/)) {
    const line = raw.trim();
    // A table header ends the top-level scope; stop looking.
    if (line.startsWith("[")) return null;
    if (/^notify\s*=/.test(line)) return raw;
  }
  return null;
}

/** True when the top-level notify (if any) already points at `scriptPath`. */
export function notifyIsOurs(toml: string, scriptPath: string): boolean {
  const line = findTopLevelNotify(toml);
  return line !== null && namesOurScript(line, scriptPath);
}

/** Add our notify line when there is no top-level notify at all. Idempotent
 *  (ours already there -> installed). A different notify -> conflict, untouched.
 *  We prepend, since a bare key at the top of the file is unambiguously
 *  top-level whatever follows. */
export function withCodexNotify(
  toml: string,
  scriptPath: string,
): { toml: string; installed: boolean } {
  const existing = findTopLevelNotify(toml);
  if (existing !== null) return { toml, installed: namesOurScript(existing, scriptPath) };
  return { toml: `${codexNotifyLine(scriptPath)}\n${toml}`, installed: true };
}

/** Remove ONLY a top-level notify line that points at our script; leave a
 *  user's own notify alone. */
export function withoutCodexNotify(toml: string, scriptPath: string): string {
  let sawHeader = false;
  const kept: string[] = [];
  for (const raw of toml.split("\n")) {
    const line = raw.trim();
    if (line.startsWith("[")) sawHeader = true;
    const isOurs =
      !sawHeader && /^notify\s*=/.test(line) && namesOurScript(raw, scriptPath);
    if (!isOurs) kept.push(raw);
  }
  return kept.join("\n");
}

// ---- the generated notify program -------------------------------------------

/** The notify program Codex runs. Codex passes the event JSON as the LAST argv
 *  ($1 here, since we register no extra args), maps `agent-turn-complete` to
 *  `aya status done`, and no-ops outside an Aya terminal. `ayaCli` is the
 *  fallback path to the bundled CLI when `aya` is not on PATH. */
export function codexNotifyScriptSource(ayaCli: string): string {
  return `#!/usr/bin/env bash
# Auto-generated by Aya (Settings -> automatic status). Reports Codex's
# turn state into the Aya pane it runs in, via \`aya status\`. Codex passes the
# notification JSON as the last argument; this no-ops entirely outside an Aya
# terminal (AYA_SOCKET / AYA_TERMINAL_ID unset), so it does nothing in Codex
# sessions run elsewhere. Remove it from Aya Settings.
set -euo pipefail
[ -n "\${AYA_SOCKET:-}" ] || exit 0
[ -n "\${AYA_TERMINAL_ID:-}" ] || exit 0
command -v jq >/dev/null 2>&1 || exit 0
PAYLOAD="\${1:-}"
[ -n "$PAYLOAD" ] || exit 0
AYA=$(command -v aya 2>/dev/null || true)
[ -n "$AYA" ] || AYA=${JSON.stringify(ayaCli)}
[ -x "$AYA" ] || exit 0
TYPE=$(printf '%s' "$PAYLOAD" | jq -r '.type // empty')
case "$TYPE" in
  agent-turn-complete)
    AYA_VIA=${HOOK_VIA} "$AYA" status done "Turn finished" >/dev/null 2>&1 || true ;;
esac
exit 0
`;
}

// ---- fs-bound install / uninstall / status ----------------------------------

/** config.toml's own file, behind a dotfiles link so a save keeps the link, and its text: "" when there is none, null
 *  when it cannot be read, a link to nothing included: install must never rewrite or replace what it could not read. */
async function readConfigToml(): Promise<{ file: string; toml: string | null }> {
  const file = await fs.realpath(codexConfigPath()).catch(() => codexConfigPath());
  const toml = await fs.readFile(file, "utf8").catch(async (err: NodeJS.ErrnoException) =>
    err.code === "ENOENT" && !(await fs.lstat(file).catch(() => null)) ? "" : null);
  return { file, toml };
}

/** Whether a config.toml save went through; one Aya cannot write (linked into a read-only dir) stays, never an error. */
const saved = (file: string, toml: string) => writeFileAtomic(file, toml).then(() => true, () => false);

export async function statusCodexHookStatus(): Promise<CodexStatusHookStatus> {
  const scriptPath = STATUS_HOOK_CODEX_SCRIPT_FILE;
  const toml = (await readConfigToml()).toml ?? "";
  return {
    configured: notifyIsOurs(toml, scriptPath) && (await pathExists(scriptPath)),
    conflict: !withCodexNotify(toml, scriptPath).installed,
    scriptPath,
    configPath: codexConfigPath(),
  };
}

/** Install our notify program, unless the user already has their own notify
 *  (then we leave it and report conflict). Best-effort: a Codex home that
 *  doesn't exist yet is created so status still lights up once Codex runs. */
export async function installStatusCodexHook(): Promise<CodexStatusHookStatus> {
  const scriptPath = STATUS_HOOK_CODEX_SCRIPT_FILE;
  const { file, toml } = await readConfigToml();
  const merge = withCodexNotify(toml ?? "", scriptPath);
  if (toml !== null && merge.installed && (await saved(file, merge.toml))) {
    await writeFileAtomic(scriptPath, codexNotifyScriptSource(bundledAyaCliPath(__dirname)));
    await fs.chmod(scriptPath, EXECUTABLE_FILE_MODE);
  }
  return statusCodexHookStatus();
}

export async function uninstallStatusCodexHook(): Promise<CodexStatusHookStatus> {
  const scriptPath = STATUS_HOOK_CODEX_SCRIPT_FILE;
  const { file, toml } = await readConfigToml();
  const ours = toml !== null && notifyIsOurs(toml, scriptPath);
  // Our line in a config.toml Aya cannot write keeps its script, so Codex never runs a program that is gone.
  if (!ours || (await saved(file, withoutCodexNotify(toml, scriptPath)))) {
    await fs.rm(scriptPath, { force: true });
  }
  return statusCodexHookStatus();
}

/** Rewrite an ALREADY-installed Codex notify script whose content is out of
 *  date (see refreshStatusHookScript). Never installs. */
export function refreshStatusCodexHookScript(): Promise<void> {
  return refreshInstalledScript(STATUS_HOOK_CODEX_SCRIPT_FILE, codexNotifyScriptSource(bundledAyaCliPath(__dirname)));
}
