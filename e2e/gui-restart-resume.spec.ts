import { copyFileSync, chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { ElectronApplication } from "@playwright/test";
import { test, expect, launchE2eElectron, closeAndWait, ciElectronFlags, cleanUpSeeded } from "./fixtures";
import { appEnv, seedEnv } from "./helpers/seed";

// Restarting or quitting Aya never waits for Conversation panes to be closed: the conversation is saved on the way out,
// even right after a reply, and the next Aya resumes it in the same agent session (Claude --resume).
async function quitRightAfterReplyAndResume(leave: (app: ElectronApplication) => Promise<unknown>, restart: boolean) {
  test.setTimeout(90_000);
  const seed = seedEnv({ singleTab: { presetId: "gui", name: "Claude GUI" }, presetList: [
    { id: "gui", name: "Claude GUI", icon: "✦", color: "", command: "claude", agent: "claude", interfaceMode: "gui" },
  ] });
  const bin = join(seed.root, "bin"); mkdirSync(bin);
  copyFileSync(resolve("tests/helpers/fake-claude-gui.cjs"), join(bin, "claude")); chmodSync(join(bin, "claude"), 0o755);
  writeFileSync(join(bin, "package.json"), '{"type":"commonjs"}');
  const argsLog = join(seed.root, "claude-args.log");
  seed.launchEnv = { ...seed.launchEnv, AYA_E2E_CLAUDE_BIN: join(bin, "claude"), AYA_E2E_CLAUDE_ARGS_LOG: argsLog, AYA_E2E_PTY_SHUTDOWN: "0" };
  const root = join(__dirname, "..");
  // Aya relaunches itself on Restart; the test records the request and starts the next Aya itself.
  const entry = join(seed.root, "restart-main.cjs");
  writeFileSync(entry, "const electron=require('electron'),path=require('node:path');electron.app.relaunch=options=>require('node:fs').writeFileSync(path.join(process.env.AYA_HOME,'test-relaunch.json'),JSON.stringify(options||{}));require(path.join(process.env.AYA_TEST_APP_ROOT,'dist-electron/main.js'));");
  const start = () => launchE2eElectron({ cwd: root, args: [entry, `--user-data-dir=${seed.userDataDir}`, ...ciElectronFlags()], env: appEnv({ ...seed, launchEnv: { ...seed.launchEnv, AYA_TEST_APP_ROOT: root } }) });
  const launches = () => existsSync(argsLog) ? readFileSync(argsLog, "utf8").trim().split("\n").map(line => JSON.parse(line) as string[]) : [];
  try {
    const first = await start();
    try {
      const page = await first.firstWindow(), gui = page.locator(".aya-conversation");
      await expect(gui.locator("header").getByRole("status")).toHaveText("Ready");
      const prompt = gui.getByRole("textbox", { name: "Message Claude" });
      await prompt.fill("suggest a change"); await prompt.press("Enter");
      await expect(gui.locator("article").filter({ hasText: "Here is the change." })).toBeVisible();
      expect(launches()).toHaveLength(1);
      const exited = new Promise<void>(done => first.process().once("exit", () => done()));
      await leave(first);
      await exited;
    } catch (error) { await closeAndWait(first).catch(() => {}); throw error; }
    expect(existsSync(join(seed.ayaHome, "test-relaunch.json"))).toBe(restart);
    const diagnostics = join(seed.ayaHome, "diagnostics.log");
    expect(existsSync(diagnostics) ? readFileSync(diagnostics, "utf8") : "").not.toContain("aya-restart-deferred");

    const second = await start();
    try {
      const gui = (await second.firstWindow()).locator(".aya-conversation");
      await expect(gui.locator("header").getByRole("status")).toHaveText("Ready");
      await expect(gui.locator("article").filter({ hasText: "Here is the change." })).toBeVisible();
      await expect.poll(() => launches().length).toBe(2);
      const args = launches()[1];
      expect(args[args.indexOf("--resume") + 1]).toBe("claude-test-thread");
    } finally { await closeAndWait(second); }
  } finally { cleanUpSeeded(seed); }
}

test("Restart Aya right after a reply restarts at once and resumes the same Claude session", async () => {
  await quitRightAfterReplyAndResume(app => app.evaluate(({ Menu, BrowserWindow }) => {
    const restart = Menu.getApplicationMenu()?.getMenuItemById("restart-aya");
    if (!restart) throw Error("Restart Aya is missing");
    restart.click(restart, BrowserWindow.getAllWindows()[0], {});
  }), true);
});

test("quitting Aya right after a reply resumes the same Claude session next time", async () => {
  await quitRightAfterReplyAndResume(app => app.evaluate(({ app }) => app.quit()), false);
});
