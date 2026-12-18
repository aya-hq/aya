// What a fresh pane is told at launch (aya brief, role note), recorded so the
// Teams window can say when a role changed since.

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import {
  briefText,
  codexHomeFor,
  opencodeConfigJson,
  roleChannel,
  type RoleChannel,
  roleNoteStatus,
  teamNote,
  withRoleNote,
} from "./agent-brief";
import { writeFileAtomic } from "./atomic-write";
import { oneAtATime } from "./keyed-queue";
import { isShellCommand } from "./pane-command";
import type { PaneIdentity } from "./pane-env";
import { CODEX_CONFIG_FILENAME } from "./usage-codex";
import { userShell } from "./shell";
import { conversationAgent, presetAgent } from "./team-panes";
import { paneTeamRole } from "./team-files";
import type { Preset } from "./presets";
import type { ProjectConfig, SpawnRequest, WorkingTab } from "./types";

export interface RoleRef {
  team: string;
  role: string;
}

/** What a pane's CLI was told when it started: the role it played, and whether
 *  the note reached it. */
export interface Launch {
  role: RoleRef | null;
  carried: boolean;
  /** Digest of the text the CLI was given; absent in older records. */
  told?: string;
  /** A resumed session whose first start was never recorded. */
  unknown?: true;
  /** Codex keeps its first note per thread, and a pane can switch threads: the thread this record is about, and what
   *  each thread started in this pane's Conversation was told. */
  thread?: string;
  threads?: Record<string, Pick<Launch, "role" | "carried" | "told">>;
}

/** Threads remembered per pane; an older one reads as "cannot tell". */
const MAX_RECORDED_THREADS = 50;

export interface LaunchRecords {
  get: (ptyId: string) => Promise<Launch | undefined>;
  set: (ptyId: string, launch: Launch) => Promise<void>;
  ids: () => Promise<string[]>;
  prune: (live: Set<string>) => Promise<void>;
}

export interface PaneBriefDeps {
  ayaHome: string;
  defaultCodexHome: string;
  expand: (p: string) => string;
  /** The user's login-shell environment, null when the shell did not answer. */
  shellEnv: () => Promise<Record<string, string> | null>;
  listPresets: () => Promise<Preset[]>;
  listProjects: () => Promise<ProjectConfig[]>;
  paneRole: (pane: Pick<SpawnRequest, "ptyId" | "projectSlug">) => Promise<RoleRef | null>;
  records: LaunchRecords;
  /** Whether this spawn request will start a process (not replay or attach to a live pane). */
  starts: (spawn: SpawnRequest) => Promise<boolean>;
  running: (ptyId: string) => Promise<boolean>;
  /** The windows that show a project (none while still unknown): a Conversation speaks for its pane only from one. */
  windowsOf?: (projectSlug: string) => number[];
}

export interface PaneBriefWiringDeps extends Omit<PaneBriefDeps, "shellEnv" | "paneRole" | "records"> {
  recordsFile: string;
}

export function createPaneBriefDeps(deps: PaneBriefWiringDeps): {
  paneBriefDeps: PaneBriefDeps;
  expectRoles: (roles: { ptyId: string; team: string; role: string }[]) => () => void;
} {
  /** Roles of panes that `team open` is about to open: they spawn before the role is saved. */
  const pendingPaneRoles = new Map<string, RoleRef>();
  const paneBriefDeps: PaneBriefDeps = {
    ayaHome: deps.ayaHome,
    defaultCodexHome: deps.defaultCodexHome,
    expand: deps.expand,
    shellEnv: loginShellEnv,
    listPresets: deps.listPresets,
    listProjects: deps.listProjects,
    paneRole: async (pane) => {
      const pending = pendingPaneRoles.get(pane.ptyId);
      if (pending) return pending;
      const project = (await deps.listProjects()).find((p) => p.slug === pane.projectSlug);
      return project ? paneTeamRole(deps.ayaHome, project, pane.ptyId) : null;
    },
    records: fileLaunchRecords(deps.recordsFile),
    starts: deps.starts,
    running: deps.running,
  };
  return {
    paneBriefDeps,
    expectRoles: (roles) => {
      for (const { ptyId, team, role } of roles) pendingPaneRoles.set(ptyId, { team, role });
      return () => roles.forEach(({ ptyId }) => pendingPaneRoles.delete(ptyId));
    },
  };
}

// rc files run after Aya's own environment is fixed, so process.env cannot say what a pane sees.
const ENV_BEGIN = "__AYA_ENV_BEGIN__";
const ENV_END = "__AYA_ENV_END__";
/** How long a login shell may take to print its env; a pane waits that long once. */
export const LOGIN_ENV_TIMEOUT = { ms: 20_000 };

export function parseEnvProbe(stdout: string): Record<string, string> | null {
  const begin = stdout.indexOf(ENV_BEGIN);
  const end = stdout.indexOf(ENV_END, begin + ENV_BEGIN.length);
  const payload = begin === -1 || end === -1 ? "" : stdout.slice(begin + ENV_BEGIN.length, end);
  if (!payload) return null;
  const entries = payload.split("\0").filter((e) => e.includes("="));
  return Object.fromEntries(entries.map((e) => [e.slice(0, e.indexOf("=")), e.slice(e.indexOf("=") + 1)]));
}

// `env` prints alike in every shell; a leading "-" in argv0 makes any one a login shell (csh takes no -l with -c).
// Our own timer: a killed shell's children (a sleeping rc) would hold the pipe open.
function probeLoginEnv(): Promise<Record<string, string> | null> {
  const shell = userShell();
  return new Promise((resolve) => {
    let out = "";
    const child = spawn(shell, ["-i", "-c", `printf '%s' '${ENV_BEGIN}'; env -0; printf '%s' '${ENV_END}'`], {
      argv0: `-${path.basename(shell)}`,
      stdio: ["ignore", "pipe", "ignore"],
      windowsHide: true,
    });
    const giveUp = setTimeout(() => (child.kill("SIGKILL"), child.stdout.destroy(), resolve(null)), LOGIN_ENV_TIMEOUT.ms);
    const done = (env: Record<string, string> | null) => (clearTimeout(giveUp), resolve(env));
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => (out += chunk));
    child.on("error", () => done(null));
    child.on("close", () => done(parseEnvProbe(out)));
  });
}

let loginEnv: Promise<Record<string, string> | null> | null = null;

/** Asked once per app session and shared by the calls made meanwhile; a failure is asked again. */
export function loginShellEnv(): Promise<Record<string, string> | null> {
  if (loginEnv) return loginEnv;
  const asked = (loginEnv = probeLoginEnv());
  void asked.then((env) => void (env === null && loginEnv === asked && (loginEnv = null)));
  return asked;
}

/** For tests: the next call asks the shell again. */
export const forgetLoginShellEnv = () => void (loginEnv = null);

/** Records in one JSON file; writes go one after another. A file that does not
 *  parse to an object is set aside on the next write, and never pruned. */
export function fileLaunchRecords(file: string): LaunchRecords {
  const inTurn = oneAtATime();
  const read = async (): Promise<Record<string, Launch> | null> => {
    try {
      const all = JSON.parse(await fs.readFile(file, "utf8").catch(() => "{}"));
      return all && typeof all === "object" && !Array.isArray(all) ? all : null;
    } catch {
      return null;
    }
  };
  const change = (fn: (all: Record<string, Launch>) => void, keepUnreadable = false): Promise<void> => {
    return inTurn(file, async () => {
      let all = await read();
      if (!all) {
        if (keepUnreadable) return;
        await fs.rename(file, `${file}.corrupt`);
        all = {};
      }
      fn(all);
      await writeFileAtomic(file, `${JSON.stringify(all, null, 2)}\n`);
    });
  };
  const settled = async () => (await inTurn(file, read)) ?? {};
  return {
    get: async (id) => (await settled())[id],
    ids: async () => Object.keys(await settled()),
    set: (id, launch) => change((all) => void (all[id] = launch)),
    prune: (live) => change((all) => void Object.keys(all).filter((id) => !live.has(id)).forEach((id) => delete all[id]), true),
  };
}

/** A pane's note and the opencode config that lists it. */
const BRIEF_EXTS = [".md", ".json"];
const briefsDir = (ayaHome: string) => path.join(ayaHome, "pane-briefs");
/** Hex chars of the hash of the whole pane id that name its files, so no two panes share one; files on disk carry it. */
const PANE_BRIEF_NAME_HEX_CHARS = 24;
const paneBriefBase = (ayaHome: string, ptyId: string) =>
  path.join(briefsDir(ayaHome), createHash("sha256").update(ptyId).digest("hex").slice(0, PANE_BRIEF_NAME_HEX_CHARS));

async function writePrivate(file: string, text: string): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  await writeFileAtomic(file, text, 0o600);
}

export async function removePaneBrief(ayaHome: string, ptyId: string): Promise<void> {
  const base = paneBriefBase(ayaHome, ptyId);
  await Promise.all(BRIEF_EXTS.map((ext) => fs.rm(base + ext, { force: true })));
}

/** At startup: files and records of panes that no project has any more and the
 *  host does not hold (a project list can come back empty or short). */
export async function sweepPaneBriefs(deps: PaneBriefDeps, projects: ProjectConfig[]): Promise<void> {
  const live = new Set(projects.flatMap((p) => p.tabs.map((t) => t.id)));
  for (const id of await deps.records.ids()) if (!live.has(id) && (await deps.running(id))) live.add(id);
  const keep = new Set([...live].flatMap((id) => BRIEF_EXTS.map((ext) => path.basename(paneBriefBase(deps.ayaHome, id)) + ext)));
  const files = await fs.readdir(briefsDir(deps.ayaHome)).catch(() => [] as string[]);
  await Promise.all(files.filter((f) => !keep.has(f)).map((f) => fs.rm(path.join(briefsDir(deps.ayaHome), f), { force: true })));
  await deps.records.prune(live);
}

async function userEnvConfig(channel: Extract<RoleChannel, { kind: "env" }>, deps: PaneBriefDeps) {
  const env = await deps.shellEnv();
  return env ? { userConfig: env[channel.name] || undefined, userConfigContent: env[channel.inline] || undefined } : { userConfig: null };
}

async function codexConfigText(deps: PaneBriefDeps, preset: Preset, cwd?: string): Promise<string | undefined> {
  const home = codexHomeFor(preset, deps.defaultCodexHome, deps.expand, cwd);
  return home ? fs.readFile(path.join(home, CODEX_CONFIG_FILENAME), "utf8").catch(() => undefined) : undefined;
}

async function rolePlan(agent: string | undefined, command: string, text: string, noteFile: string, preset: Preset, cwd: string | undefined, deps: PaneBriefDeps) {
  const channel = roleChannel(agent);
  return withRoleNote(agent, command, text, {
    noteFile,
    ...(channel.kind === "env" ? await userEnvConfig(channel, deps) : {}),
    ...(channel.kind === "config" ? { codexConfig: await codexConfigText(deps, preset, cwd) } : {}),
  });
}

/** A team pane on the main CLIs always takes the brief, whatever its preset says (user decision 2026-10-03);
 *  the other CLIs follow the preset, so nothing changes for them. */
const TEAM_BRIEF_AGENTS: ReadonlySet<string> = new Set(["claude", "codex"]);

/** What a pane's agent is told at start: the brief (preset opted in, or a claude/codex team pane) and its role note,
 *  each worded for where it runs; "" for nothing. Its digest is what the launch record keeps. */
function startupText(preset: Preset, agent: string | undefined, role: RoleRef | null, gui = false): string {
  const place = !gui ? "terminal" : agent === "codex" ? "codex-conversation" : "conversation";
  const withBrief = !!preset.agentBrief || (!!role && TEAM_BRIEF_AGENTS.has(agent ?? ""));
  return [withBrief ? briefText(false, place) : null, role ? teamNote(role.team, role.role, place) : null].filter(Boolean).join("\n\n");
}

/** Agents whose Conversation takes the startup text as it connects: Claude and Pi on their argv
 *  (--append-system-prompt, as in the terminal), Codex in a new thread's developer instructions. */
const GUI_TOLD_AGENTS: ReadonlySet<string> = new Set(["claude", "pi", "codex"]);
const GUI_AGENTS: ReadonlySet<string> = new Set([...GUI_TOLD_AGENTS, "antigravity"]);

/** Whether the pane runs as a Conversation: its own mode, else its preset's; a remote project's panes are terminals. */
const inConversation = (tab: WorkingTab, preset: Preset, remote: boolean) =>
  !remote && GUI_AGENTS.has(conversationAgent(preset)) && (tab.interfaceMode ?? preset.interfaceMode) === "gui";
const paneAgent = (tab: WorkingTab, preset: Preset, remote: boolean) =>
  inConversation(tab, preset, remote) ? conversationAgent(preset) : presetAgent(preset);

type ProjectsAndPresets = Pick<PaneBriefDeps, "listProjects" | "listPresets">;

/** A saved pane: its project, tab and preset, whether it runs as a Conversation (no PTY, no terminal launch to check)
 *  and its agent (a Conversation names it as the renderer does: a custom preset running claude is Claude); else null. */
export async function savedPane(paneId: string, deps: ProjectsAndPresets) {
  const project = (await deps.listProjects()).find((p) => p.tabs.some((t) => t.id === paneId));
  const tab = project?.tabs.find((t) => t.id === paneId);
  const preset = tab && (await deps.listPresets()).find((p) => p.id === tab.presetId);
  if (!project || !tab || !preset) return null;
  const remote = !!project.remote;
  return { project, tab, preset, conversation: inConversation(tab, preset, remote), agent: paneAgent(tab, preset, remote) };
}

/** Hex chars of a `told` digest; records on disk carry it, so another length flags every pane as told an older brief. */
export const TOLD_DIGEST_HEX_CHARS = 12;
const digest = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, TOLD_DIGEST_HEX_CHARS);

const sameRole = (a: RoleRef | null, b: RoleRef | null) => a?.team === b?.team && a?.role === b?.role;

/** Why a pane on this preset cannot be told its role, else null: the same
 *  check the spawn (or, for a Conversation, the connect) runs. */
async function capabilityGap(tab: WorkingTab, preset: Preset, deps: PaneBriefDeps, remote: boolean): Promise<ReturnType<typeof roleNoteStatus> | null> {
  // A Conversation that takes no instructions is answered in roleNoteState, before this.
  if (inConversation(tab, preset, remote)) return null;
  const plan = await rolePlan(presetAgent(preset), preset.command, "-", paneBriefBase(deps.ayaHome, tab.id) + ".json", preset, tab.cwd, deps);
  return "problem" in plan ? roleNoteStatus(plan.problem) : null;
}

/** What the window says about a role's pane, and whether restarting the pane (it resumes) gives it the role. */
interface RoleNoteGap {
  text: string;
  severity: "info" | "action";
  /** False for a CLI that cannot be told the role, and for Codex, whose resumed session keeps its first note. */
  restartFixes: boolean;
}

/** What the team knows of a pane: whether the team runs, and the role of the team the pane last read with whoami. */
export interface RoleNoteContext {
  running: boolean;
  read: string | null;
}

/** A Codex Conversation can know its role, but Aya refuses its team commands: only a Terminal takes part in the team. */
function codexConversationGap(launch: Launch, current: RoleRef): RoleNoteGap {
  const refused = "Aya refuses team commands from a Codex Conversation.";
  if (launch.carried && sameRole(launch.role, current)) {
    return { text: `This agent knows its role, but ${refused} To work with the team, switch this pane to Terminal.`, severity: "info", restartFixes: false };
  }
  const told = launch.unknown
    ? "Aya cannot tell whether this conversation got its role when it started."
    : launch.carried && launch.role
      ? `This conversation started as ${launch.role.role}.`
      : "This conversation started before it had this role.";
  return { text: `${told} ${refused} To work with the team, switch this pane to Terminal and pick a new session for this role in its pane list.`, severity: "action", restartFixes: false };
}

/** What the window says about a role's pane, as the one thing the user can do about it, else null. A pane that
 *  started with another role needs nothing once it has read this role with whoami (Aya's delivery test asks it to,
 *  at Start or when it is given the role in a running team); until then the window says so. Without a context the
 *  pane counts as having read it. */
async function roleNoteState(tab: WorkingTab, current: RoleRef, deps: PaneBriefDeps, context?: RoleNoteContext, remote = false): Promise<RoleNoteGap | null> {
  const preset = (await deps.listPresets()).find((p) => p.id === tab.presetId);
  // A shell pane already shows "runs a shell" as its hold.
  if (!preset || isShellCommand(preset.command)) return null;
  const gui = inConversation(tab, preset, remote);
  const agent = paneAgent(tab, preset, remote);
  const codex = agent === "codex";
  if (gui && !GUI_TOLD_AGENTS.has(agent)) {
    return { text: "This agent cannot receive its role in Conversation. Switch this pane to Terminal: there Aya gives it the role when you choose Start.", severity: "action", restartFixes: false };
  }
  const launch = await deps.records.get(tab.id);
  // A running Codex Conversation without a record (lost, or from before records) is a thread whose note is unknown.
  if (gui && codex) return launch ? codexConversationGap(launch, current) : (await deps.running(tab.id)) ? codexConversationGap(unknownLaunch(undefined), current) : null;
  // The window offers Restart where a restart gives the role (the pane resumes with it). A Codex restart resumes the
  // session with what it was told first, so there only a new session starts afresh.
  const how = codex ? "pick a new session for this role in its pane list" : "click Restart";
  // A restart respawns with the preset as it is now: where that preset cannot carry the role (edited since), the window
  // says why instead of promising what a restart would not give.
  const capability = () => capabilityGap(tab, preset, deps, remote);
  const fix = async (text: string) => {
    const gap = await capability();
    return gap === null ? { text, severity: "action" as const, restartFixes: !codex } : { ...gap, restartFixes: false };
  };
  const cannot = (note: ReturnType<typeof roleNoteStatus> | null) => (note === null ? null : { ...note, restartFixes: false });
  const unknown = `Aya cannot tell whether this agent got its role when it started. To be sure, ${how}.`;
  if (!launch) return cannot(await capability()) ?? ((await deps.running(tab.id)) ? fix(unknown) : null);
  if (launch.unknown) return cannot(await capability()) ?? fix(unknown);
  if (launch.carried && sameRole(launch.role, current)) {
    const now = digest(startupText(preset, agent, current, gui));
    return launch.told && launch.told !== now ? fix(`Aya's startup instructions have changed since this agent started; even small wording changes count. To start with the current instructions, ${how}.`) : null;
  }
  if (launch.carried && launch.role) {
    if (!context || context.read === current.role) return null;
    // Start types its delivery test into terminals only.
    if (!context.running && gui) return fix(`This agent started as ${launch.role.role}. Aya types nothing into a Conversation, so Start will not tell it this role. To give it the role, ${how}.`);
    // Stopped or paused: the next Start tells it. Running: a held delivery test is not typed again, so the window
    // says what to do if the pane never reads the role.
    if (!context.running) return { text: `This agent started as ${launch.role.role}. Aya tells it this role at the next Start.`, severity: "info", restartFixes: false };
    return fix(`This agent started as ${launch.role.role} and has not read this role yet. If that stays, ${how}.`);
  }
  if (codex) {
    const blocked = cannot(await capability());
    if (blocked) return blocked;
    const read = context?.read === current.role;
    const guidance = read
      ? 'It has read the current role and can continue. It should run `aya team whoami` again after /compact or /resume.'
      : 'It can run `aya team whoami` to read the role now and again after /compact or /resume.';
    return {
      text: `This agent started before it had this role. ${guidance} Restart resumes this Codex session and does not remove this notice. /compact shortens history; it does not add startup instructions.`,
      severity: read ? "info" : "action",
      restartFixes: false,
    };
  }
  return cannot(await capability()) ?? fix(`This agent started before it had this role and can lose it in a long session. To keep it, ${how}.`);
}

/** What the window says about a role's pane, else null. */
export async function roleNoteGap(tab: WorkingTab, current: RoleRef, deps: PaneBriefDeps, context?: RoleNoteContext, remote = false): Promise<string | null> {
  return (await roleNoteState(tab, current, deps, context, remote))?.text ?? null;
}

interface RoleNoteReport {
  roleNotes: Record<string, { text: string; severity: "info" | "action" } | null>;
  /** Roles whose note a restart of their pane gives: the Teams window offers Restart there. */
  restartable: string[];
  /** Panes that started with a role of this team that they no longer play. */
  staleNotes: string[];
}

export async function roleNoteReport(
  project: ProjectConfig,
  team: string,
  assignments: Record<string, string>,
  deps: PaneBriefDeps,
  teamState?: { running: boolean; read: Record<string, string> },
): Promise<RoleNoteReport> {
  const assigned = new Set(Object.values(assignments));
  const roleNotes: RoleNoteReport["roleNotes"] = {};
  const restartable: string[] = [];
  for (const [role, pane] of Object.entries(assignments)) {
    const tab = project.tabs.find((t) => t.id === pane);
    if (!tab) continue;
    const gap = await roleNoteState(tab, { team, role }, deps, teamState && { running: teamState.running, read: teamState.read[pane] ?? null }, !!project.remote);
    roleNotes[role] = gap ? { text: gap.text, severity: gap.severity } : null;
    if (gap?.restartFixes) restartable.push(role);
  }
  const staleNotes: string[] = [];
  const presets = await deps.listPresets();
  for (const tab of project.tabs) {
    const launch = assigned.has(tab.id) ? undefined : await deps.records.get(tab.id);
    if (launch?.carried && launch.role?.team === team) {
      const preset = presets.find((p) => p.id === tab.presetId);
      const how = preset && paneAgent(tab, preset, !!project.remote) === "codex" ? "close it and open a new session" : "right-click it and choose Restart";
      staleNotes.push(`${tab.name} still works as ${launch.role.role} from when it started. To clear that, ${how}.`);
    }
  }
  return { roleNotes, restartable, staleNotes };
}

/** The brief (preset opted in, or a claude/codex team pane) and a team pane's role note, for a fresh pane.
 *  Shared harness files take the brief only, never a per-pane note. */
export async function withAgentBrief(spawn: SpawnRequest, deps: PaneBriefDeps): Promise<SpawnRequest> {
  if (!spawn.presetId || !(await deps.starts(spawn))) return spawn;
  const preset = (await deps.listPresets()).find((p) => p.id === spawn.presetId);
  if (!preset) return spawn;
  const role = await deps.paneRole(spawn);
  const agent = spawn.agent ?? preset.agent;
  const text = startupText(preset, agent, role);
  const { spawn: out, carried } = await brief(spawn, preset, agent, role, text, deps);
  const resumes = agent === "codex" && codexResumes(spawn.command);
  await recordLaunch(spawn.ptyId, role, carried ? text : "", resumes, deps, { thread: resumes ? codexResumedThread(spawn.command) : undefined });
  return out;
}

/** What a Conversation pane's agent is told as it connects (its transport carries `instructions`), the pane it may
 *  speak as, and how to record what it was told once the agent has connected. A failed connect records nothing. */
export interface GuiStart {
  instructions: string;
  /** Only Claude and Pi can speak as a pane. A Codex app-server cannot prove pane ownership. */
  pane: PaneIdentity | null;
  /** `thread`: the conversation the agent opened or resumed. */
  connected: (thread?: string) => Promise<void>;
  /** True when the pane could not be checked (projects or presets unreadable): the agent starts, but not as the pane. */
  unverified?: true;
}

/** What the renderer says about a connecting Conversation; `window`: the id of the window it connects from. */
export interface GuiBinding { cwd: string; agent: string; resumes: boolean; window?: number }

const realDir = (dir: string) => fs.realpath(dir).catch(() => path.resolve(dir));

/** The pane id comes from the renderer, so it counts only for a pane of a local project whose preset runs `agent`
 *  in that pane's folder; else null, and the agent is told nothing and nothing is recorded. When the projects or presets
 *  cannot be read the agent still starts, told nothing: a record of an earlier start no longer holds then. */
export async function guiStart(paneId: string, binding: GuiBinding, deps: PaneBriefDeps): Promise<GuiStart | null> {
  try {
    return await checkedGuiStart(paneId, binding, deps);
  } catch (err) {
    console.warn("[aya] conversation starts without its brief and role note:", err);
    return { instructions: "", pane: null, connected: () => forgetLaunch(paneId, deps), unverified: true };
  }
}

async function checkedGuiStart(paneId: string, binding: GuiBinding, deps: PaneBriefDeps): Promise<GuiStart | null> {
  const pane = await savedPane(paneId, deps);
  if (!pane?.conversation) return null;
  const { project, tab, preset, agent } = pane;
  // Another window's pane: its id is not this renderer's to speak as. A project no window claims yet (a window still
  // loading) is left to the checks below.
  const shownIn = deps.windowsOf?.(project.slug) ?? [];
  if (shownIn.length && binding.window !== undefined && !shownIn.includes(binding.window)) return null;
  if (agent !== binding.agent || (await realDir(binding.cwd)) !== (await realDir(deps.expand(tab.cwd ?? project.directory)))) return null;
  const role = await deps.paneRole({ ptyId: tab.id, projectSlug: project.slug });
  const keepsFirstNote = agent === "codex" && binding.resumes;
  const instructions = GUI_TOLD_AGENTS.has(agent) && !keepsFirstNote ? startupText(preset, agent, role, true) : "";
  return {
    instructions,
    pane: agent === "claude" || agent === "pi" ? { ptyId: tab.id, projectSlug: project.slug, presetId: preset.id } : null,
    connected: (thread) => recordLaunch(tab.id, role, instructions, keepsFirstNote, deps, agent === "codex" ? { thread, conversation: true } : {}),
  };
}

/** A bare `resume` word; the program may be a wrapper, so only quoted text is set aside. */
const codexResumes = (command: string) => /(^|\s)resume(\s|$)/.test(command.replace(/"[^"]*"|'[^']*'/g, " "));

/** The session id a `codex resume <id>` command names. */
const codexResumedThread = (command: string) => /\sresume\s+["']?([0-9a-f]{8}-[0-9a-f-]{27})\b/i.exec(command)?.[1];

const unknownLaunch = (threads: Launch["threads"], thread?: string): Launch => ({
  role: null,
  carried: false,
  unknown: true,
  ...(thread && { thread }),
  ...(threads && { threads }),
});

/** The agent started without Aya knowing what it plays: an earlier record would claim a note it did not get. */
async function forgetLaunch(ptyId: string, deps: PaneBriefDeps): Promise<void> {
  try {
    const before = await deps.records.get(ptyId);
    if (before) await deps.records.set(ptyId, unknownLaunch(before.threads));
  } catch (err) {
    console.warn("[aya] could not record what the pane was told:", err);
  }
}

/** Records what a started agent was told ("" when nothing reached it), whichever transport told it. A resumed Codex
 *  session keeps the note of its first start: the record of its thread when there is one. A Conversation always names
 *  its thread, so one without a record is unknown; a terminal may not, and then the pane's record stays.
 *  A failed write is logged: the pane runs on without a record. */
async function recordLaunch(
  ptyId: string,
  role: RoleRef | null,
  told: string,
  keepsFirstNote: boolean,
  deps: PaneBriefDeps,
  { thread, conversation = false }: { thread?: string; conversation?: boolean } = {},
): Promise<void> {
  try {
    const before = await deps.records.get(ptyId);
    const threads = before?.threads;
    if (!keepsFirstNote) {
      const note = { role, carried: !!told, ...(told && { told: digest(told) }) };
      const all = thread ? Object.fromEntries(Object.entries({ ...threads, [thread]: note }).slice(-MAX_RECORDED_THREADS)) : threads;
      return await deps.records.set(ptyId, { ...note, ...(thread && { thread }), ...(all && { threads: all }) });
    }
    const known = thread ? threads?.[thread] : undefined;
    if (known) return await deps.records.set(ptyId, { ...known, thread, threads });
    const otherThread = !!thread && before?.thread !== thread && (conversation || !!before?.thread);
    if (!before || otherThread) await deps.records.set(ptyId, unknownLaunch(threads, thread));
  } catch (err) {
    console.warn("[aya] could not record what the pane was told:", err);
  }
}

async function brief(
  spawn: SpawnRequest,
  preset: Preset,
  agent: string | undefined,
  role: RoleRef | null,
  text: string,
  deps: PaneBriefDeps,
): Promise<{ spawn: SpawnRequest; carried: boolean }> {
  const plain = { spawn, carried: false };
  const channel = roleChannel(agent);
  if (!text || channel.kind === "none") return plain;
  const skipped = (why: string) => (console.warn(`[aya] aya brief skipped for preset ${preset.id}: ${why}`), plain);
  const base = role ? paneBriefBase(deps.ayaHome, spawn.ptyId) : path.join(deps.ayaHome, "agent-brief");
  const plan = await rolePlan(agent, spawn.command, text, `${base}.json`, preset, spawn.cwd, deps);
  if ("problem" in plan) return skipped(plan.problem);
  if (channel.kind === "env") {
    try {
      await writePrivate(`${base}.md`, `${text}\n`);
      await writePrivate(`${base}.json`, opencodeConfigJson(`${base}.md`));
    } catch (err) {
      console.warn(`[aya] could not write ${base}.md:`, err);
      return plain;
    }
  }
  return { spawn: { ...spawn, command: plan.command }, carried: true };
}
