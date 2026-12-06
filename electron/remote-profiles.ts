import { createHash, randomBytes } from "node:crypto";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { parse, stringify } from "smol-toml";
import type { Preset } from "./presets";
import type { RemoteProfilePreview } from "../shared/ipc-types";
import { leadingEnvAssignments, simpleShellWords, unquoteWord } from "./shell-words";
import { shellQuote } from "./pane-command";
import { writeFileAtomic } from "./atomic-write";
import { oneAtATime } from "./keyed-queue";

const MAX_FILE = 128 * 1024;
export const REMOTE_PROFILE_MAX_BYTES = 1024 * 1024;
const MAX_FILES = 256;
const serialize = oneAtATime();
const sensitive = /api.?key|token|password|secret|authorization|cookie|credential/i;
const ID = /^[a-f0-9]{32}$/;
const REVISION = /^[a-f0-9]{64}$/;

export interface RemoteProfileFile { path: string; content: string; executable: boolean }
export interface RemoteProfileBundle {
  format: 1;
  id: string;
  revision: string;
  agent: "claude" | "codex";
  preset: Preset;
  files: RemoteProfileFile[];
  warnings: string[];
}

function digest(value: unknown): string { return createHash("sha256").update(JSON.stringify(value)).digest("hex"); }
function expand(value: string, home: string): string {
  return path.resolve(value.replace(/^~(?=\/|$)|^\$HOME(?=\/|$)|^\$\{HOME\}(?=\/|$)/, home));
}

function cleanSettings(value: unknown, warnings: string[], home: string, at = ""): unknown {
  if (Array.isArray(value)) return value.map(v => cleanSettings(v, warnings, home, at)).filter(v => v !== undefined);
  if (value && typeof value === "object") {
    const result: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
    for (const [key, item] of Object.entries(value)) {
      const name = at ? `${at}.${key}` : key;
      if (sensitive.test(key) || ["env", "hooks", "mcpServers", "mcp_servers", "notify", "statusLine", "projects", "apiKeyHelper", "awsAuthRefresh", "awsCredentialExport", "otel"].includes(key)) {
        warnings.push(`${name}: kept on the source machine; configure authentication, hooks and MCP separately on the host.`);
        continue;
      }
      const cleaned = cleanSettings(item, warnings, home, name);
      if (cleaned !== undefined) result[key] = cleaned;
    }
    return result;
  }
  if (typeof value === "string" && (value.includes(home + "/") || /(?:^|\s)\/(?:Users|home)\//.test(value) || /https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?:[:/]|$)/.test(value))) {
    warnings.push(`${at}: omitted because it refers to a local path or service.`);
    return undefined;
  }
  return value;
}

/** Export declarative config only. Credentials, histories and mutable CLI state never enter the bundle. */
export async function exportRemoteProfile(preset: Preset, home = os.homedir()): Promise<RemoteProfileBundle> {
  const lead = leadingEnvAssignments(preset.command);
  const program = preset.command.slice(lead.rest).replace(/^exec\s+/, "");
  const words = simpleShellWords(program);
  const binary = words?.[0] ? path.basename(unquoteWord(program.slice(words[0].start, words[0].end))) : "";
  const agent = preset.agent ?? (binary === "claude" || binary === "codex" ? binary : undefined);
  if ((agent !== "claude" && agent !== "codex") || binary !== agent || !words?.length) throw new Error(`${preset.name}: remote config sync supports a direct claude or codex command. Use a separate preset for shell wrappers.`);
  const warnings: string[] = [];
  const configKey = agent === "claude" ? "CLAUDE_CONFIG_DIR" : "CODEX_HOME";
  let config = preset.configDir || process.env[configKey] || path.join(home, `.${agent}`);
  for (const assignment of lead.assignments) {
    const eq = assignment.indexOf("=");
    if (assignment.slice(0, eq) === configKey) config = unquoteWord(assignment.slice(eq + 1), { HOME: home });
    else warnings.push(`Environment variable ${assignment.slice(0, eq)} is not synchronized.`);
  }
  config = expand(config, home);
  const args = words.slice(1).map(w => unquoteWord(program.slice(w.start, w.end)));
  if (args.some(a => /^(?:--resume|--continue|--settings|--mcp-config|--add-dir|--session-id|--config-dir|--dangerously-skip-permissions|--yolo|--dangerously-bypass-approvals-and-sandbox|--print|--headless|--exec)(?:=|$)/.test(a) || a.includes(home + "/") || /\$|`/.test(a))) {
    throw new Error(`${preset.name}: session-specific, local-path or unattended arguments cannot be synchronized. Create a plain ${agent} preset with the model/profile options you need.`);
  }
  const portableOptions = new Set(agent === "codex" ? ["--model", "-m", "--profile", "-p"] : ["--model", "--effort", "--permission-mode"]);
  let selectedProfile: string | undefined;
  for (let i = 0; i < args.length; i++) {
    const [option, inline] = args[i].split(/=(.*)/s);
    const value = inline ?? args[++i];
    if (!portableOptions.has(option) || !value || !/^[\w./:-]+$/.test(value) || value.startsWith("/") || value.startsWith("-")) throw new Error(`${preset.name}: only portable model, effort, permission-mode and Codex profile options can be synchronized. Move other settings into the agent configuration.`);
    if (option === "--profile" || option === "-p") {
      if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new Error(`${preset.name}: use a simple Codex profile name.`);
      selectedProfile = value;
    }
  }
  const files: RemoteProfileFile[] = [];
  for (const settingsName of agent === "claude" ? ["settings.json"] : ["config.toml", ...(selectedProfile ? [`${selectedProfile}.config.toml`] : [])]) {
    let raw: string | null = null;
    try {
      const stat = await fs.stat(path.join(config, settingsName));
      if (!stat.isFile() || stat.size > MAX_FILE) throw new Error(`${settingsName} exceeds the remote profile limit.`);
      raw = await fs.readFile(path.join(config, settingsName), "utf8");
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    if (raw === null && selectedProfile && settingsName !== "config.toml") throw new Error(`${preset.name}: ${settingsName} is missing. Select a preset with an available Codex profile.`);
    const settings = cleanSettings(raw === null ? {} : agent === "claude" ? JSON.parse(raw) : parse(raw), warnings, home) as Record<string, unknown>;
    // A headless profile must not depend on the laptop's credential store.
    if (agent === "codex") settings.cli_auth_credentials_store = "file";
    files.push({ path: settingsName, content: agent === "claude" ? JSON.stringify(settings, null, 2) + "\n" : stringify(settings), executable: false });
  }
  let bytes = 0;
  let visited = 0;
  const visit = async (root: string, relative: string, depth = 0): Promise<void> => {
    if (depth > 12 || files.length >= MAX_FILES || ++visited > 2048) throw new Error(`${preset.name}: profile has too many files.`);
    const source = path.join(root, relative);
    let stat;
    try { stat = await fs.lstat(source); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return; throw error; }
    if (stat.isSymbolicLink()) { warnings.push(`${relative}: symbolic link omitted; copy the skill into this profile to sync it.`); return; }
    if (stat.isDirectory()) {
      for (const name of (await fs.readdir(source)).sort()) {
        if (name.startsWith(".") || name === "node_modules" || name === "__pycache__") continue;
        await visit(root, path.join(relative, name), depth + 1);
      }
    } else if (stat.isFile()) {
      if (stat.size > MAX_FILE) throw new Error(`${relative}: file exceeds 128 KiB.`);
      const content = await fs.readFile(source, "utf8");
      if (content.includes("\0")) { warnings.push(`${relative}: binary file omitted.`); return; }
      bytes += Buffer.byteLength(content);
      if (bytes > REMOTE_PROFILE_MAX_BYTES / 2) throw new Error(`${preset.name}: profile exceeds 512 KiB.`);
      files.push({ path: relative.split(path.sep).join("/"), content, executable: (stat.mode & 0o111) !== 0 });
    }
  };
  for (const name of agent === "claude" ? ["CLAUDE.md", "skills", "agents", "commands"] : ["AGENTS.md", "skills", "rules"]) await visit(config, name);
  warnings.push("Login is separate. Existing sessions keep their current configuration; sync applies to new sessions.");
  const portable: Preset = { id: preset.id, name: preset.name, icon: preset.icon, color: preset.color, agent, command: [agent, ...args.map(shellQuote)].join(" ") };
  const id = digest({ presetId: preset.id, config, agent }).slice(0, 32);
  return { format: 1, id, agent, preset: portable, files, warnings: [...new Set(warnings)], revision: digest({ agent, preset: portable, files }) };
}

export function remoteProfilePreview(bundle: RemoteProfileBundle): RemoteProfilePreview {
  return { presetId: bundle.preset.id, name: bundle.preset.name, agent: bundle.agent, revision: bundle.revision, files: bundle.files.map(f => f.path), warnings: bundle.warnings };
}

export function validateRemoteProfile(raw: unknown): RemoteProfileBundle {
  const b = raw as RemoteProfileBundle;
  if (!b || b.format !== 1 || !ID.test(b.id) || !REVISION.test(b.revision) || !["claude", "codex"].includes(b.agent) || !b.preset ||
    typeof b.preset.id !== "string" || b.preset.id.length > 128 || typeof b.preset.name !== "string" || b.preset.name.length > 256 ||
    typeof b.preset.command !== "string" || b.preset.command.length > 4096 || !b.preset.command.startsWith(b.agent) ||
    !Array.isArray(b.files) || b.files.length > MAX_FILES || !Array.isArray(b.warnings) || b.warnings.some(w => typeof w !== "string")) throw new Error("Invalid remote profile.");
  const paths = new Set<string>();
  let bytes = 0;
  for (const f of b.files) {
    if (!f || typeof f.path !== "string" || f.path.length > 512 || f.path.includes("\\") || f.path.split("/").some(p => !p || p === "." || p === ".." || p.startsWith(".")) || paths.has(f.path) ||
      typeof f.content !== "string" || Buffer.byteLength(f.content) > MAX_FILE || typeof f.executable !== "boolean") throw new Error("Invalid remote profile file.");
    const allowed = b.agent === "claude" ? ["settings.json", "CLAUDE.md", "skills", "agents", "commands"] : ["config.toml", "AGENTS.md", "skills", "rules"];
    if (!allowed.includes(f.path.split("/")[0]) && !(b.agent === "codex" && /^[A-Za-z0-9_-]+\.config\.toml$/.test(f.path))) throw new Error("Remote profile contains unsupported state.");
    paths.add(f.path); bytes += Buffer.byteLength(f.content);
  }
  if (bytes > REMOTE_PROFILE_MAX_BYTES / 2 || b.revision !== digest({ agent: b.agent, preset: b.preset, files: b.files })) throw new Error("Remote profile checksum or size is invalid.");
  return b;
}

/** Immutable revisions + per-launch writable homes: syncing cannot hot-reload a running CLI. */
export class RemoteProfileStore {
  constructor(private readonly home: string) {}
  async sync(raw: unknown): Promise<Preset[]> {
    if (!Array.isArray(raw) || raw.length > 32 || Buffer.byteLength(JSON.stringify(raw)) > REMOTE_PROFILE_MAX_BYTES) throw new Error("Remote profile sync exceeds its limit.");
    const bundles = raw.map(validateRemoteProfile);
    if (new Set(bundles.map(b => b.id)).size !== bundles.length) throw new Error("Duplicate remote profile.");
    return serialize(this.home, async () => {
      const previous = await this.index();
      const root = path.join(this.home, "profiles");
      await fs.mkdir(root, { recursive: true, mode: 0o700 });
      for (const b of bundles) {
        const destination = path.join(root, b.id, b.revision);
        try { await fs.access(path.join(destination, "manifest.json")); }
        catch {
          const stage = path.join(root, `.sync-${randomBytes(12).toString("hex")}`);
          try {
            await fs.mkdir(stage, { mode: 0o700 });
            for (const f of b.files) {
              const target = path.join(stage, "config", f.path);
              await fs.mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
              await fs.writeFile(target, f.content, { mode: f.executable ? 0o700 : 0o600, flag: "wx" });
            }
            await fs.writeFile(path.join(stage, "manifest.json"), JSON.stringify(b), { mode: 0o600, flag: "wx" });
            await fs.mkdir(path.dirname(destination), { recursive: true, mode: 0o700 });
            await fs.rename(stage, destination);
          } finally { await fs.rm(stage, { recursive: true, force: true }); }
        }
      }
      const updated = [...previous.filter(p => !bundles.some(b => b.id === p.id)), ...bundles.map(b => ({ id: b.id, revision: b.revision }))];
      await writeFileAtomic(path.join(this.home, "profiles.json"), JSON.stringify(updated), 0o600);
      return this.presets();
    });
  }
  private async index(): Promise<Array<{ id: string; revision: string }>> {
    try {
      const rows = JSON.parse(await fs.readFile(path.join(this.home, "profiles.json"), "utf8")) as Array<{ id: string; revision: string }>;
      if (!Array.isArray(rows) || rows.length > 128 || rows.some(p => !ID.test(p.id) || !REVISION.test(p.revision))) throw new Error("Invalid remote profile index.");
      return rows;
    } catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return []; throw error; }
  }
  private async bundle(id: string, revision: string): Promise<RemoteProfileBundle> {
    return validateRemoteProfile(JSON.parse(await fs.readFile(path.join(this.home, "profiles", id, revision, "manifest.json"), "utf8")));
  }
  async presets(): Promise<Preset[]> {
    return Promise.all((await this.index()).map(async p => {
      const b = await this.bundle(p.id, p.revision);
      return { ...b.preset, id: `profile-${b.id}`, name: `${b.preset.name} · synced` };
    }));
  }
  async prepare(presetId: string, terminalId: string): Promise<Preset | null> {
    if (!presetId.startsWith("profile-")) return null;
    const id = presetId.slice(8);
    const current = (await this.index()).find(p => p.id === id);
    if (!current || !/^[\w-]{1,128}$/.test(terminalId)) throw new Error("Remote profile or terminal is unavailable.");
    const b = await this.bundle(id, current.revision);
    // Panes on the same revision share the CLI's normal account/session store,
    // so login is remembered. A newer revision cannot hot-reload these panes.
    const runtime = path.join(this.home, "profiles", id, current.revision, "runtime");
    await serialize(runtime, async () => {
      try { await fs.access(runtime); return; }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
      const temporary = `${runtime}.${randomBytes(8).toString("hex")}.tmp`;
      try {
        await fs.cp(path.join(this.home, "profiles", id, current.revision, "config"), temporary, { recursive: true, errorOnExist: true, force: false });
        await fs.rename(temporary, runtime);
      } finally { await fs.rm(temporary, { recursive: true, force: true }); }
    });
    await fs.chmod(runtime, 0o700);
    await fs.mkdir(path.join(this.home, "sessions", terminalId), { recursive: true, mode: 0o700 });
    await writeFileAtomic(path.join(this.home, "sessions", terminalId, "profile.json"), JSON.stringify({ id, revision: current.revision, agent: b.agent }), 0o600);
    const key = b.agent === "claude" ? "CLAUDE_CONFIG_DIR" : "CODEX_HOME";
    const clear = ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN", "ANTHROPIC_BASE_URL", "OPENAI_API_KEY", "CODEX_API_KEY", "OPENAI_BASE_URL", "CODEX_HOME", "CLAUDE_CONFIG_DIR"].filter(k => k !== key).map(k => `-u ${k}`).join(" ");
    return { ...b.preset, id: presetId, configDir: runtime, command: `${key}=${shellQuote(runtime)} env ${clear} ${b.preset.command}` };
  }
}
