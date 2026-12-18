import * as path from "node:path";
import { bundledAyaCliPath } from "./cli-path";
import { pathWithFallbackDir } from "./pane-command";
import { AYA_HOME, CONTROL_SOCKET_PATH } from "./paths";

/** The variables that tie a process to one pane; a process run for no pane must not carry them. */
export const PANE_ENV_VARS = ["AYA_TERMINAL_ID", "AYA_PRESET_ID", "AYA_PROJECT_SLUG", "AYA_PROJECT_DIR"] as const;

/** A pane main has confirmed: an id of one of its projects' tabs, never one taken from an inherited env. */
export interface PaneIdentity {
  ptyId: string;
  projectSlug?: string;
  presetId?: string;
}

/** `env` as a pane's process gets it, in a terminal and in a Conversation alike: its `aya` reaches this Aya (the
 *  bundled CLI as a PATH fallback; an installed shim earlier on PATH still wins) and speaks as this pane alone. An
 *  inherited pane's ids (a nested Aya, an Aya started from a pane) never pass. Whether a call really comes from the
 *  pane is still proven by its process tree (caller-proof.ts). */
export function withPaneIdentity<T extends Record<string, string | undefined>>(env: T, pane: PaneIdentity, cwd: string): T {
  const out: Record<string, string | undefined> = { ...env };
  out.PATH = pathWithFallbackDir(out.PATH, path.dirname(bundledAyaCliPath(__dirname)));
  out.AYA_HOME = AYA_HOME;
  out.AYA_SOCKET = CONTROL_SOCKET_PATH;
  for (const key of PANE_ENV_VARS) delete out[key];
  out.AYA_TERMINAL_ID = pane.ptyId;
  out.AYA_PROJECT_DIR = cwd;
  if (pane.projectSlug) out.AYA_PROJECT_SLUG = pane.projectSlug;
  if (pane.presetId) out.AYA_PRESET_ID = pane.presetId;
  return out as T;
}
