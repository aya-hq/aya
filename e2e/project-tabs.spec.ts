import { test, expect } from "./fixtures";
import { renameInline } from "./helpers/rename";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fireShortcut } from "./helpers/shortcut";
import { waitForShellReady } from "./helpers/terminal";

// Project tabs in the classic TopBar: inline rename (double-click) and close.
// Terminal rename was covered; project rename/close were not.

test("double-clicking a project tab renames it and persists to disk", async ({
  window,
  seeded,
}) => {
  const tab = window.locator(".aya-topbar .aya-tab").first();
  await expect(tab.locator(".aya-tab-name")).toHaveText("e2e");

  await renameInline(tab.locator(".aya-tab-name"), tab.locator(".aya-tab-rename"), "Renamed Project");

  await expect(tab.locator(".aya-tab-name")).toHaveText("Renamed Project");
  await expect(window.locator(".aya-tab--active .aya-tab-name")).toHaveText("Renamed Project");

  // ...and the new name is actually written to the project file on disk.
  const projectFile = join(seeded.ayaHome, "projects", "e2e-proj.json");
  await expect
    .poll(() => {
      try {
        return JSON.parse(readFileSync(projectFile, "utf8")).name;
      } catch {
        return null;
      }
    })
    .toBe("Renamed Project");
});

test("closing the only project stays empty when Aya restores the saved state", async ({ window, seeded }) => {
  await expect(window.locator(".aya-topbar .aya-tab")).toHaveCount(1);

  const tab = window.locator(".aya-topbar .aya-tab").first();
  await tab.hover();
  await tab.locator(".aya-tab-close").click();

  await expect(window.locator(".aya-topbar .aya-tab")).toHaveCount(0);
  // the empty state offers to open a directory
  await expect(window.getByText("Open directory")).toBeVisible();
  await expect(window.getByRole("main", { name: "Terminal workspace" })).toHaveCount(1);
  await expect.poll(() => JSON.parse(readFileSync(join(seeded.ayaHome, "projects-state.json"), "utf8")).open).toEqual([]);
  await window.reload();
  await expect(window.getByText("Open directory")).toBeVisible();
  await expect(window.locator(".aya-topbar .aya-tab")).toHaveCount(0);
});

test("an unresponsive host cannot keep a project tab open", async ({ app, window, seeded }) => {
  const project = window.locator(".aya-topbar .aya-tab").first();
  await expect(project.locator(".aya-tab-name")).toHaveText("e2e");
  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler("pty:kill");
    ipcMain.handle("pty:kill", () => new Promise(() => {}));
  });
  await project.hover();
  await project.locator(".aya-tab-close").click();
  await expect(project).toHaveCount(0, { timeout: 2_000 });
  await expect.poll(() => JSON.parse(readFileSync(join(seeded.ayaHome, "projects-state.json"), "utf8")).open).toEqual([]);
});

test("a terminal closes and a new shell has a TTY while the old kill is unanswered", async ({ app, window, seeded }) => {
  await waitForShellReady(window);
  const left = window.locator('.aya-sidebar-row[data-terminal-id="tab-left"]');
  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler("pty:kill");
    ipcMain.handle("pty:kill", () => new Promise(() => {}));
  });
  await left.getByTitle(/^Close terminal /).click();
  await expect(left).toHaveCount(0, { timeout: 2_000 });
  const tabs = async () => (await window.evaluate(() => window.aya.listProjects()))[0].tabs.map(tab => tab.id);
  await expect.poll(tabs).toEqual(["tab-right"]);
  await fireShortcut(app, "new-shell");
  await expect.poll(async () => (await tabs()).length).toBe(2);
  const id = (await tabs()).find(id => id !== "tab-right")!;
  await expect.poll(() => window.evaluate(id => window.aya.ptyBuffer(id), id)).not.toBe("");
  await window.evaluate(id => window.aya.ptyWrite(id, "test -t 0 && printf 'FRESH_TTY\\n' > /dev/tty\r"), id);
  await expect.poll(() => window.evaluate(id => window.aya.ptyBuffer(id), id)).toContain("\r\nFRESH_TTY\r\n");
  await expect.poll(() => JSON.parse(readFileSync(join(seeded.ayaHome, "projects", "e2e-proj.json"), "utf8")).tabs.map((tab: {id:string}) => tab.id)).toEqual(["tab-right", id]);
});
