import { test, expect, launchApp, closeAndWait } from "./fixtures";
import { openSettings, settingsTab } from "./helpers/settings";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

test.describe("saved SSH environments", () => {
  test.use({ seedOptions: { remoteProject: true, remoteTerminalHost: "v2", split: false, singleTab: { presetId: "shell", name: "Remote shell" },
    presetList: [
      { id: "shell", name: "Shell", icon: "$", color: "", command: "$SHELL" },
      { id: "claude-work", name: "Work Claude", icon: "*", color: "", command: "claude", agent: "claude" },
    ],
  } });

  test("previews and syncs isolated configuration, then hides a saved host without removing its route", async ({ window, app, seeded }, testInfo) => {
    await expect(window.locator('[data-testid="terminal-pane"]').first()).toBeVisible();
    const source = join(seeded.root, "home", ".claude");
    mkdirSync(source, { recursive: true });
    writeFileSync(join(source, "settings.json"), JSON.stringify({ model: "my-model", env: { ANTHROPIC_API_KEY: "never-upload-this" }, hooks: { SessionStart: [] } }));
    writeFileSync(join(source, "CLAUDE.md"), "My work instructions");
    const clientId = "a".repeat(16);
    writeFileSync(join(seeded.ayaHome, "remote-connections.json"), JSON.stringify({ version: 1, clientId, connections: [{ sshTarget: "me@fakehost", label: "Work devbox", mode: "managed", clientId, build: "b".repeat(64) }] }));
    const settings = await openSettings(window, app);
    await settingsTab(settings, "Machines").click();
    const environments = settings.getByTestId("remote-connections");
    await expect(environments.getByText("Work devbox", { exact: true })).toBeVisible();
    await environments.getByLabel("SSH alias or user@host").fill("me@fakehost");
    await environments.getByRole("button", { name: "My agent configuration" }).click();
    await environments.getByLabel("Work Claude", { exact: true }).check();
    const sync = environments.getByRole("button", { name: "Sync selected profiles", exact: true });
    await expect(sync).toBeEnabled();
    await expect(environments.getByText("Hooks, MCP and credentials are excluded.", { exact: false })).toBeVisible();
    await window.screenshot({ path: testInfo.outputPath("remote-profile-preview.png") });
    await sync.click();
    await expect(environments.getByRole("status")).toContainText("1 profiles synced");
    const index = JSON.parse(readFileSync(join(seeded.root, "remote-terminal-host-home", "profiles.json"), "utf8")) as Array<{ id: string; revision: string }>;
    expect(index).toHaveLength(1);
    const exported = readFileSync(join(seeded.root, "remote-terminal-host-home", "profiles", index[0].id, index[0].revision, "manifest.json"), "utf8");
    expect(exported).toContain("My work instructions");
    expect(exported).not.toContain("never-upload-this");
    expect(readFileSync(join(source, "settings.json"), "utf8")).toContain("never-upload-this");
    await environments.getByRole("button", { name: "Forget me@fakehost" }).click();
    await expect(environments.getByText("Work devbox", { exact: true })).toHaveCount(0);
    const saved = JSON.parse(readFileSync(join(seeded.ayaHome, "remote-connections.json"), "utf8"));
    expect(saved.connections[0].hidden).toBe(true);
    expect(saved.connections[0].mode).toBe("managed");
  });

  test("the project picker reconnects to a saved host with one click", async ({ window, seeded }) => {
    writeFileSync(join(seeded.ayaHome, "remote-connections.json"), JSON.stringify({ version: 1, clientId: "a".repeat(16), connections: [{ sshTarget: "me@fakehost", label: "Work devbox", mode: "existing" }] }));
    await window.locator(".aya-tab-new").click();
    await window.getByRole("button", { name: "Remote", exact: true }).click();
    const picker = window.getByRole("dialog", { name: "Open project", exact: true });
    await picker.getByRole("button", { name: /Work devbox/ }).click();
    await expect(picker.getByRole("button", { name: "Disconnect", exact: true })).toBeVisible();
    await expect(picker.locator(".aya-remote-browser")).toBeVisible();
    await expect(picker.getByRole("button", { name: "Open remote", exact: true })).toBeEnabled();
    await picker.getByPlaceholder("New folder").fill("new-remote-project");
    await picker.getByRole("button", { name: "Create", exact: true }).click();
    await expect(picker.locator(".aya-remote-browser-header code")).toContainText("/new-remote-project");
  });

  test("relaunching local Aya restores the same remote terminal and process", async ({ window, app, seeded }) => {
    await window.getByRole("button", { name: "$ Shell", exact: true }).click();
    const pane = window.locator('[data-testid="terminal-pane"][data-terminal-name="Shell"]');
    await expect(pane).toBeVisible();
    const terminalId = await pane.getAttribute("data-terminal-id");
    const pid = () => {
      try {
        const state = JSON.parse(readFileSync(join(seeded.root, "remote-terminal-state.json"), "utf8")) as Array<{ terminalId: string; pid: number }>;
        return state.find(t => t.terminalId === terminalId)?.pid;
      } catch { return undefined; }
    };
    await expect.poll(pid).toBeGreaterThan(1);
    const originalPid = pid()!;
    await closeAndWait(app);
    expect(() => process.kill(originalPid, 0)).not.toThrow();
    const next = await launchApp(seeded);
    try {
      const nextWindow = await next.firstWindow();
      const restored = nextWindow.locator(`[data-testid="terminal-pane"][data-terminal-id="${terminalId}"]`);
      await expect(restored).toBeVisible({ timeout: 20_000 });
      await restored.locator(".xterm-screen").click();
      await nextWindow.keyboard.type("AFTER_LOCAL_RELAUNCH");
      await nextWindow.keyboard.press("Enter");
      await expect(restored.locator(".xterm-rows")).toContainText("AFTER_LOCAL_RELAUNCH");
      expect(pid()).toBe(originalPid);
    } finally { await closeAndWait(next); }
  });
});
