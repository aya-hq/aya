// The role note reaches a pane whose role is written as it spawns (aya team open, Apply panes); a pane
// whose role changes later shows that its CLI still holds the old note (or none).

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { test, expect } from "./fixtures";
import { ARGV_DUMP_COMMAND } from "./helpers/agent-bin";
import { envWithoutAya } from "./helpers/env";
import { AYA, agentPreset, teamLog, HERMETIC_SHELL, openTeams, teamSeed, TEAM_STATE_DIR, BARE_TEAM } from "./helpers/team";
import { firstTerminalShown } from "./helpers/terminal";
import { AGENT_START_TIMEOUT_MS, AGENT_TEST_TIMEOUT_MS } from "./timeouts";

test.describe.configure({ timeout: AGENT_TEST_TIMEOUT_MS });

const NOTE = /tester in the Aya team ux-review/;
const AGENTS = ["claude", "grok", "opencode", "codex"] as const;

const presets = (agent: string) =>
  ["shell", "fresh"].map((id) => ({ id, name: `Fake ${agent}`, icon: "$", color: "", agent, command: ARGV_DUMP_COMMAND }));

const cli = (ayaHome: string) => {
  const env = { ...envWithoutAya(), AYA_SOCKET: join(ayaHome, "aya.sock"), AYA_TERMINAL_ID: "tab-left" };
  return (args: string[]) => spawnSync(AYA, args, { env, encoding: "utf8" });
};

type Dump = { args: string[]; opencodeConfigContent: string | null; opencodeConfig: string | null };
const dumpOf = (dir: string, id: string): Dump | null => {
  const file = join(dir, `argv-${id}.json`);
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null;
};

/** Everything the CLI was told at launch: argv, plus the files OpenCode's config names. */
function told(dump: Dump): string {
  const configs = [dump.opencodeConfig && readFileSync(dump.opencodeConfig, "utf8"), dump.opencodeConfigContent].filter(Boolean) as string[];
  const files = configs.flatMap((c) => (JSON.parse(c).instructions as string[]).map((f) => readFileSync(f, "utf8")));
  return [...dump.args, ...files].join("\n");
}

for (const agent of AGENTS) {
  test.describe(`${agent}: role written while the pane spawns`, () => {
    // The role is saved 4 s after the panes open, so the pane spawns first.
    test.use(
      teamSeed(BARE_TEAM, {
        presetList: presets(agent),
        assignments: null,
        seed: { ...HERMETIC_SHELL, launchEnv: { ...HERMETIC_SHELL.launchEnv, AYA_E2E_ASSIGN_DELAY_MS: "4000" } },
      }),
    );

    test("aya team open: the new pane carries its role note", async ({ window, seeded }) => {
      await firstTerminalShown(window);
      const opened = cli(seeded.ayaHome)(["team", "open", "ux-review", "tester=new:fresh"]);
      const id = /\(id (\S+)\)/.exec(opened.stdout)?.[1] ?? "";
      expect(id, opened.stdout + opened.stderr).not.toBe("");
      await expect.poll(() => dumpOf(seeded.projectDir, id) !== null, { timeout: AGENT_START_TIMEOUT_MS }).toBe(true);
      expect(told(dumpOf(seeded.projectDir, id)!)).toMatch(NOTE);
      const card = (await openTeams(window)).getByTestId("team-ux-review");
      await expect(card.getByLabel("tester role note")).toHaveCount(0);
    });
  });
}

const LOGIN_SHELL = existsSync("/bin/zsh") ? "/bin/zsh" : "/bin/bash";

// The rc file takes over 5 s, still under the 20 s a spawn waits for the login shell's env (LOGIN_ENV_TIMEOUT).
const RC_SECONDS = 6;
test.describe(`opencode with a login shell that takes ${RC_SECONDS} s to start`, () => {
  test.use(
    teamSeed(BARE_TEAM, {
      presetList: presets("opencode"),
      assignments: null,
      seed: { homeFiles: { ".zshrc": `sleep ${RC_SECONDS}\n`, ".bash_profile": `sleep ${RC_SECONDS}\n` }, launchEnv: { SHELL: LOGIN_SHELL } },
    }),
  );

  test("aya team open: the pane still carries its role note", async ({ window, seeded }) => {
    await firstTerminalShown(window);
    const opened = cli(seeded.ayaHome)(["team", "open", "ux-review", "tester=new:fresh"]);
    const id = /\(id (\S+)\)/.exec(opened.stdout)?.[1] ?? "";
    expect(id, opened.stdout + opened.stderr).not.toBe("");
    await expect.poll(() => dumpOf(seeded.projectDir, id) !== null, { timeout: AGENT_START_TIMEOUT_MS }).toBe(true);
    expect(told(dumpOf(seeded.projectDir, id)!)).toMatch(NOTE);
  });
});

test.describe("role given or changed while panes run", () => {
  test.use(teamSeed(BARE_TEAM, { presetList: presets("claude"), assignments: null, seed: HERMETIC_SHELL }));

  test("a running pane given a role says it started before the role and how to keep it, and moving the role marks the old pane", async ({ window, seeded }) => {
    await firstTerminalShown(window);
    for (const id of ["tab-left", "tab-right"]) {
      await expect.poll(() => dumpOf(seeded.projectDir, id) !== null, { timeout: AGENT_START_TIMEOUT_MS }).toBe(true);
    }
    const aya = cli(seeded.ayaHome);
    aya(["team", "open", "ux-review", "tester=pane:tab-right"]);
    const card = (await openTeams(window)).getByTestId("team-ux-review");
    await expect(card.getByLabel("tester role note")).toContainText("This agent started before it had this role");
    await expect(card.getByLabel("tester role note")).toHaveClass(/aya-teams-role-alert/);
    await expect(card.getByLabel("tester role note")).toContainText("⚠");
    await expect(card.getByLabel("tester role note")).toContainText("click Restart");
    await expect(card.getByLabel("tester role note")).not.toContainText("aya team whoami");

    aya(["team", "open", "ux-review", "--replace", "tester=pane:tab-left"]);
    await expect(card.getByLabel("tester role note")).toContainText("This agent started before it had this role");
  });
});

for (const agent of ["claude", "pi", "grok", "opencode"]) test.describe(`${agent}: terminal restart after a late role assignment`, () => {
  test.use(teamSeed(BARE_TEAM, { presetList: presets(agent), assignments: null, seed: HERMETIC_SHELL }));

  test("the Teams window's Restart gives a running pane its role note, and the warning goes", async ({ window, seeded }) => {
    await firstTerminalShown(window);
    await expect.poll(() => dumpOf(seeded.projectDir, "tab-right") !== null, { timeout: AGENT_START_TIMEOUT_MS }).toBe(true);
    expect(told(dumpOf(seeded.projectDir, "tab-right")!)).not.toMatch(NOTE);
    cli(seeded.ayaHome)(["team", "open", "ux-review", "tester=pane:tab-right"]);
    const card = (await openTeams(window)).getByTestId("team-ux-review");
    await expect(card.getByLabel("tester role note")).toContainText("started before it had this role");
    await card.getByRole("button", { name: "Restart tester's pane" }).click();
    await expect.poll(() => told(dumpOf(seeded.projectDir, "tab-right") ?? { args: [], opencodeConfig: null, opencodeConfigContent: null }), { timeout: AGENT_START_TIMEOUT_MS }).toMatch(NOTE);
    await expect(card.getByLabel("tester role note")).toHaveCount(0, { timeout: AGENT_START_TIMEOUT_MS });
  });
});

for (const agent of AGENTS) {
  test.describe(`${agent}: a running pane Aya has no launch record of`, () => {
    test.use(teamSeed(BARE_TEAM, { presetList: presets(agent), assignments: null, seed: HERMETIC_SHELL }));

    test("given a role, it says Aya cannot tell whether the agent got it", async ({ window, seeded }) => {
      await firstTerminalShown(window);
      await expect.poll(() => dumpOf(seeded.projectDir, "tab-right") !== null, { timeout: AGENT_START_TIMEOUT_MS }).toBe(true);
      rmSync(join(seeded.ayaHome, "pane-launch-roles.json"), { force: true });
      cli(seeded.ayaHome)(["team", "open", "ux-review", "tester=pane:tab-right"]);
      const card = (await openTeams(window)).getByTestId("team-ux-review");
      await expect(card.getByLabel("tester role note")).toContainText("Aya cannot tell whether this agent got its role when it started");
      // A resumed Codex session keeps its first note: no Restart there, the text says to pick a new session.
      await expect(card.getByRole("button", { name: "Restart tester's pane" })).toHaveCount(agent === "codex" ? 0 : 1);
    });
  });
}

test.describe("a pane launched with a role that is then taken away", () => {
  test.use(teamSeed(BARE_TEAM, { presetList: presets("claude"), assignments: { tester: "tab-right" }, seed: HERMETIC_SHELL }));

  test("the Teams window marks the pane that still works as the old role", async ({ window, seeded }) => {
    await firstTerminalShown(window);
    await expect.poll(() => dumpOf(seeded.projectDir, "tab-right") !== null, { timeout: AGENT_START_TIMEOUT_MS }).toBe(true);
    expect(told(dumpOf(seeded.projectDir, "tab-right")!)).toMatch(NOTE);
    cli(seeded.ayaHome)(["team", "open", "ux-review", "--replace", "tester=pane:tab-left"]);
    const card = (await openTeams(window)).getByTestId("team-ux-review");
    await expect(card.getByLabel("stale role notes")).toContainText("still works as tester from when it started");
  });
});

test.describe("a pane that is re-mounted while it runs", () => {
  test.use(teamSeed(BARE_TEAM, { presetList: presets("claude"), assignments: { tester: "tab-right" }, seed: HERMETIC_SHELL }));

  test("a reload does not make the pane look as if it had been started again", async ({ window, seeded }) => {
    await firstTerminalShown(window);
    await expect.poll(() => dumpOf(seeded.projectDir, "tab-right") !== null, { timeout: AGENT_START_TIMEOUT_MS }).toBe(true);
    cli(seeded.ayaHome)(["team", "open", "ux-review", "--replace", "tester=pane:tab-left"]);
    const stale = () => openTeams(window).then((teams) => teams.getByTestId("team-ux-review").getByLabel("stale role notes"));
    await expect(await stale()).toContainText("still works as tester from when it started");

    const replays = () => (existsSync(join(seeded.ayaHome, "pty-events.log")) ? readFileSync(join(seeded.ayaHome, "pty-events.log"), "utf8") : "");
    await window.reload();
    await firstTerminalShown(window);
    await expect.poll(() => /spawn-replay[^\n]*tab-right/.test(replays()), { timeout: AGENT_START_TIMEOUT_MS }).toBe(true);
    await expect(await stale()).toContainText("still works as tester from when it started");
  });
});

for (const agent of ["claude", "pi"]) test.describe(`${agent}: Conversation restart after a late role assignment`, () => {
  test.use(teamSeed(BARE_TEAM, {
    presetList: presets(agent),
    assignments: null,
    seed: {
      ...HERMETIC_SHELL,
      singleTab: { presetId: "shell", name: agent },
      launchEnv: { ...HERMETIC_SHELL.launchEnv, [`AYA_E2E_${agent.toUpperCase()}_BIN`]: join(process.cwd(), `tests/helpers/fake-${agent}-gui.cjs`) },
    },
  }));

  test("Restart gives the agent its role and clears the notice", async ({ app, window, seeded }) => {
    const log = join(seeded.root, "gui-args.log");
    await app.evaluate((_, { agent, log }) => {
      process.env[`AYA_E2E_${agent.toUpperCase()}_ARGS_LOG`] = log;
    }, { agent, log });
    await firstTerminalShown(window);
    await expect.poll(() => dumpOf(seeded.projectDir, "tab-left")).not.toBeNull();
    await window.getByRole("button", { name: "Show as conversation" }).click();
    const gui = window.locator(".aya-conversation");
    await expect(gui.locator("header").getByRole("status")).toHaveText("Ready");
    // A turn before the restart: the restart must keep it.
    const [said, answered] = agent === "claude" ? ["continue", "Continuing where I left off."] : ["complete-goal", "The goal is complete."];
    const composer = gui.getByRole("textbox", { name: `Message ${agent === "claude" ? "Claude" : "Pi"}` });
    await composer.fill(said);
    await composer.press("Enter");
    await expect(gui.locator("article.assistant").last()).toContainText(answered);
    cli(seeded.ayaHome)(["team", "open", "ux-review", "tester=pane:tab-left"]);
    await window.getByTestId("teams-toggle").click();
    const card = window.getByTestId("team-ux-review");
    const note = card.getByLabel("tester role note");
    await expect(note).toContainText("click Restart");
    await card.getByRole("button", { name: "Restart tester's pane" }).click();
    await expect(note).toHaveCount(0, { timeout: AGENT_START_TIMEOUT_MS });
    await window.keyboard.press("Escape");
    await expect(gui.locator("header").getByRole("status")).toHaveText("Ready", { timeout: AGENT_START_TIMEOUT_MS });
    await expect(gui.locator("article.user").filter({ hasText: said })).toHaveCount(1);
    await expect(gui.locator("article.assistant").filter({ hasText: answered })).toHaveCount(1);
    const launches = readFileSync(log, "utf8").trim().split("\n").map(line => JSON.parse(line) as string[]);
    expect(launches[0].join(" ")).not.toMatch(NOTE);
    const resumed = launches[launches.length - 1];
    const flag = agent === "claude" ? "--resume" : "--session";
    expect(resumed).toContain(flag);
    expect(resumed[resumed.indexOf(flag) + 1]).toBe(`${agent}-test-thread`);
    expect(resumed).toContain("--append-system-prompt");
    const prompt = resumed[resumed.indexOf("--append-system-prompt") + 1];
    expect(prompt).toMatch(NOTE);
    expect(prompt).toContain("aya team inbox");
    expect(prompt).not.toContain("aya present");
    expect(prompt.includes("aya capabilities")).toBe(agent === "claude");
  });
});

const pendingReport = {
  [`${TEAM_STATE_DIR}/log.jsonl`]: JSON.stringify({
    id: 1, time: "2026-09-28T09:00:00Z", from: "implementer", to: "tester", commit: null,
    text: "Report ready", delivered: false, held: "is not running (exited, or its tab was not opened yet)",
  }) + "\n",
};

test.describe("Claude started directly in Conversation", () => {
  test.use(teamSeed(BARE_TEAM, {
    presetList: [{ ...presets("claude")[0], interfaceMode: "gui" }],
    ayaHomeFiles: pendingReport,
    assignments: null,
    seed: {
      singleTab: { presetId: "shell", name: "Claude" },
      projectFiles: { "scores.json": JSON.stringify({ columns: ["Team", "Score"], rows: [["Green", "2"]] }) },
      launchEnv: { AYA_E2E_AYA: AYA, AYA_E2E_CLAUDE_BIN: join(process.cwd(), "tests/helpers/fake-claude-gui.cjs") },
    },
  }));

  test("a report from this pane's own CLI appears in its artifact drawer without reconnecting", async ({ window }) => {
    const gui = window.locator(".aya-conversation");
    await expect(gui.locator("header").getByRole("status")).toHaveText("Ready");
    const prompt = gui.getByRole("textbox", { name: "Message Claude" });
    await prompt.fill("aya present --title Results --table scores.json --no-open");
    await prompt.press("Enter");
    await expect(gui.locator("article.assistant").last()).toContainText("artifact");
    await gui.getByRole("button", { name: "Artifacts 1", exact: true }).click();
    await expect(gui.getByRole("combobox", { name: "Selected artifact" })).toContainText("Results");
    await expect(gui.getByRole("cell", { name: "Green" })).toBeVisible();
  });

  test("a late role is visible and the header restart applies it", async ({ window, seeded }) => {
    await expect(window.locator(".aya-conversation header").getByRole("status")).toHaveText("Ready");
    cli(seeded.ayaHome)(["team", "open", "ux-review", "tester=pane:tab-left"]);
    const note = window.getByLabel("tester role note");
    await window.getByTestId("teams-toggle").click();
    await expect(note).toContainText("click Restart");
    await expect(window.getByLabel("tester status")).toContainText("Switch it to Terminal to start the team");
    await expect(window.getByRole("log", { name: "ux-review messages" })).toContainText("tester is in Conversation mode");
    await window.keyboard.press("Escape");
    await window.getByRole("button", { name: "Restart agent session" }).click();
    await expect(window.locator(".aya-gui-settings-message")).toContainText("Agent session restarted");
    await window.getByTestId("teams-toggle").click();
    await expect(window.getByTestId("team-ux-review")).toBeVisible();
    await expect(note).toHaveCount(0);
    const records = JSON.parse(readFileSync(join(seeded.ayaHome, "pane-launch-roles.json"), "utf8"));
    expect(records["tab-left"]).toMatchObject({ carried: true, role: { role: "tester" } });
    await window.keyboard.press("Escape");
    const prompt = window.getByRole("textbox", { name: "Message Claude" });
    await prompt.fill("aya team whoami");
    await prompt.press("Enter");
    await expect(window.locator("article.assistant").last()).toContainText(/you\s+tester/);
    await prompt.fill("aya team inbox");
    await prompt.press("Enter");
    await expect(window.locator("article.assistant").last()).toContainText("Report ready");
    await window.getByTestId("teams-toggle").click();
    await expect(window.getByRole("log", { name: "ux-review messages" }).locator(".aya-chat-foot").filter({ hasText: "read via inbox" })).toBeVisible();
  });
});

test.describe("Claude role across modes", () => {
  const seed = {
    ...HERMETIC_SHELL,
    singleTab: { presetId: "shell", name: "Claude" },
    launchEnv: { ...HERMETIC_SHELL.launchEnv, AYA_E2E_CLAUDE_BIN: join(process.cwd(), "tests/helpers/fake-claude-gui.cjs") },
  };
  const assignments = { tester: "tab-left" };

  test.describe("Terminal to Conversation", () => {
    test.use(teamSeed(BARE_TEAM, { seed, assignments, presetList: presets("claude") }));

    test("the first GUI launch carries the already assigned role", async ({ app, window, seeded }) => {
      const log = join(seeded.root, "gui-args.log");
      await app.evaluate(({ ipcMain }, path) => {
        process.env.AYA_E2E_CLAUDE_ARGS_LOG = path;
        // Hold the mode save back long enough for an unsynchronised GUI launch to read the old tab.
        const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, (...args: unknown[]) => unknown> })._invokeHandlers;
        const update = handlers.get("projects:update")!;
        ipcMain.removeHandler("projects:update");
        ipcMain.handle("projects:update", async (event, project) => {
          if (project.tabs.some((tab: { interfaceMode?: string }) => tab.interfaceMode === "gui")) {
            await new Promise(resolve => setTimeout(resolve, 1500));
          }
          return update(event, project);
        });
      }, log);
      await firstTerminalShown(window);
      await expect.poll(() => dumpOf(seeded.projectDir, "tab-left")?.args.join(" ")).toMatch(NOTE);
      await window.getByRole("button", { name: "Show as conversation" }).click();
      await expect(window.locator(".aya-conversation header").getByRole("status")).toHaveText("Ready");
      const args: string[] = JSON.parse(readFileSync(log, "utf8").trim().split("\n")[0]);
      expect(args[args.indexOf("--append-system-prompt") + 1]).toMatch(NOTE);
    });
  });

  test.describe("Conversation to Terminal", () => {
    test.use(teamSeed(BARE_TEAM, {
      seed, assignments,
      presetList: [{ ...agentPreset("quiet", "claude"), interfaceMode: "gui" }],
      ayaHomeFiles: { ...pendingReport, [`${TEAM_STATE_DIR}/state.json`]: JSON.stringify({ started: true, paused: false }) },
    }));

    test("a held peer report reaches the terminal and clears the inbox", async ({ window, seeded }) => {
      const gui = window.locator(".aya-conversation");
      await expect(gui.locator("header").getByRole("status")).toHaveText("Ready");
      await window.getByTestId("teams-toggle").click();
      await expect(window.getByRole("log", { name: "ux-review messages" })).toContainText("Conversation mode");
      await window.keyboard.press("Escape");
      await gui.getByRole("button", { name: "Show as terminal" }).click();
      await firstTerminalShown(window);
      const read = teamLog(seeded.projectDir);
      await expect.poll(() => read("tab-left"), { timeout: AGENT_START_TIMEOUT_MS }).toContain("Report ready");
      const chat = (await openTeams(window)).getByRole("log", { name: "ux-review messages" });
      await expect(chat).toContainText("written later");
      await expect(chat).not.toContainText("waiting in inbox");
    });
  });
});

test.describe("Codex in Conversation", () => {
  test.use(teamSeed(BARE_TEAM, {
    presetList: [{ ...presets("codex")[0], interfaceMode: "gui" }],
    assignments: null,
    seed: {
      singleTab: { presetId: "shell", name: "Codex" },
      launchEnv: { AYA_E2E_CODEX_BIN: join(process.cwd(), "tests/helpers/fake-codex-gui.cjs") },
    },
  }));

  test("a late role points to Terminal without offering an unavailable identity command", async ({ window, seeded }) => {
    await expect(window.locator(".aya-conversation header").getByRole("status")).toHaveText("Ready");
    cli(seeded.ayaHome)(["team", "open", "ux-review", "tester=pane:tab-left"]);
    await window.getByTestId("teams-toggle").click();
    const note = window.getByLabel("tester role note");
    await expect(note).toContainText(/terminal/i);
    await expect(note).not.toContainText("aya team whoami");
    await expect(window.getByRole("button", { name: "Restart tester's pane" })).toHaveCount(0);
  });
});
