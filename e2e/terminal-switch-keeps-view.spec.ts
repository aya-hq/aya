// Switching terminals must not rebuild them. Shown and hidden terminals were rendered as two lists, and React matches
// keys only within one list, so every switch unmounted the terminal and built it again from its replayed history:
// about a second, at the wrong size. A full-screen program like agy (alternate screen, no focus reporting) then got no
// SIGWINCH and showed a broken layout until a key was pressed (2026-12-14).
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test, expect, launchApp, cleanUpSeeded } from "./fixtures";
import { seedEnv } from "./helpers/seed";
import { waitForShellReady } from "./helpers/terminal";
import { LAYOUT_MODE_STORAGE_KEY } from "../src/storage-keys";

const layouts = ["classic", "projects-left", "stacked", "tree"] as const;

for (const layout of layouts) {
  test(`switching terminals keeps each terminal's view and redraws a full-screen program in ${layout}`, async () => {
    const seed = seedEnv();
    const file = join(seed.ayaHome, "projects", "e2e-proj.json");
    const project = JSON.parse(readFileSync(file, "utf8"));
    project.tabs.push({ id: "tab-third", presetId: "shell", name: "shell 3" });
    writeFileSync(file, JSON.stringify(project, null, 2));
    const app = await launchApp(seed);
    try {
      const window = await app.firstWindow();
      if (layout !== "classic") {
        await window.evaluate(([key, mode]) => localStorage.setItem(key, mode), [LAYOUT_MODE_STORAGE_KEY, layout]);
        await window.reload();
      }
      await waitForShellReady(window);
      // Each layout lists terminals its own way: a sidebar row, a tab or a tree item.
      const row = (name: string) => window.locator(`:is([data-testid="sidebar-terminal"],[data-testid="termtab"],[data-testid="tree-terminal"])[data-terminal-name="${name}"]:visible`);
      const pane = (name: string) => window.locator(`[data-testid="terminal-pane"][data-terminal-name="${name}"]`);

      await row("shell 3").click();
      await expect(pane("shell 3")).toBeVisible();
      const log = join(seed.root, "winch.log");
      const tui = resolve("tests/helpers/fake-alt-screen-tui.cjs");
      await window.evaluate(([cmd]) => window.aya.ptyWrite("tab-third", cmd), [`exec '${process.execPath}' '${tui}' third '${log}'\r`]);
      await expect(pane("shell 3").locator(".xterm-rows")).toContainText("third DRAWN");
      const redraws = () => (existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean).length : 0);

      // Tag every mounted terminal's xterm element: a rebuilt terminal has a new one without the tag.
      const tag = () => window.evaluate(() => {
        for (const el of document.querySelectorAll<HTMLElement>('[data-testid="terminal-pane"] .xterm')) (el as HTMLElement & { keep?: boolean }).keep = true;
      });
      const kept = (name: string) => pane(name).locator(".xterm").evaluate((el) => (el as HTMLElement & { keep?: boolean }).keep === true);
      await tag();

      // shell 1 (back to the saved split where the layout has one), shell 3 alone, then shell 1 again.
      for (const name of ["shell 1", "shell 3", "shell 1", "shell 3"]) {
        const before = redraws();
        await row(name).click();
        await expect(pane(name)).toBeVisible();
        if (name === "shell 3") {
          await expect.poll(redraws).toBeGreaterThan(before);
          // The screen shown is the one drawn after the last SIGWINCH, not the one from before the switch.
          await expect.poll(async () => (await pane("shell 3").locator(".xterm-rows").textContent())?.includes(`third DRAWN ${redraws()}`)).toBe(true);
          await expect(pane("shell 3").getByTestId("xterm-frame")).toHaveCSS("opacity", "1");
        }
        for (const shown of ["shell 1", "shell 2", "shell 3"]) expect(await kept(shown), `${shown} after switching to ${name}`).toBe(true);
      }
    } finally {
      await cleanUpSeeded(seed, app);
    }
  });
}
