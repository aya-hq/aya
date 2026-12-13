import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test, expect } from "./fixtures";
import { LAYOUT_MODE_STORAGE_KEY } from "../src/storage-keys";
import { GIT_STATUS_POLL_INTERVAL_MS } from "../src/ui-timing";

test.use({ seedOptions: { gitRepo: true, gitWorktree: true, split: false } });

for (const layout of ["classic", "stacked"]) {
  test(`the ${layout} terminal list follows an inactive shell into and out of a worktree`, async ({ window, seeded }) => {
    if (layout === "stacked") {
      await window.evaluate(key => localStorage.setItem(key, "stacked"), LAYOUT_MODE_STORAGE_KEY);
      await window.reload();
    }
    const groupRole = layout === "stacked" ? "group" : "list";
    const project = window.getByRole(groupRole, { name: "Terminals in project", exact: true });
    const worktree = window.getByRole(groupRole, { name: "Terminals in wt-bar", exact: true });
    const rowType = layout === "stacked" ? '[data-testid="termtab"]' : ".aya-sidebar-row";
    const first = `${rowType}[data-terminal-id="${seeded.tabIds.left}"]`;
    const second = worktree.locator(`${rowType}[data-terminal-id="${seeded.tabIds.right}"]`);
    const timeout = 5 * GIT_STATUS_POLL_INTERVAL_MS;
    await expect(project.locator(first)).toBeVisible();
    await expect(second).toBeVisible();
    await expect.poll(() => window.evaluate(id => window.aya.ptyCwd(id), seeded.tabIds.left)).toBe(seeded.projectDir);
    await second.click({ button: "right" });
    await window.getByRole("menuitem", { name: "Move to Start" }).click();
    await expect(window.locator(rowType).first()).toHaveAttribute("data-terminal-id", seeded.tabIds.right);
    await second.click();

    const subdirectory = join(seeded.worktreeDir!, "nested");
    mkdirSync(subdirectory);
    const cd = async (path: string) => {
      const command = `cd -- '${path.replace(/'/g, "'\\''")}'\r`;
      expect(await window.evaluate(({ id, command }) => window.aya.ptyWrite(id, command), { id: seeded.tabIds.left, command })).toBe(true);
    };
    await cd(subdirectory);
    await expect(worktree.locator(first)).toBeVisible({ timeout });
    await expect(project.locator(first)).toHaveCount(0);
    await expect(second).toHaveAttribute(layout === "stacked" ? "aria-selected" : "aria-current", "true");

    await cd(seeded.projectDir);
    await expect(project.locator(first)).toBeVisible({ timeout });
    await expect(worktree.locator(first)).toHaveCount(0);
    await expect(second).toHaveAttribute(layout === "stacked" ? "aria-selected" : "aria-current", "true");
  });

  test(`the ${layout} worktree button launches a preset in an empty checkout`, async ({ window, seeded }) => {
    if (layout === "stacked") {
      await window.evaluate(key => localStorage.setItem(key, "stacked"), LAYOUT_MODE_STORAGE_KEY);
      await window.reload();
    }
    const rowType = layout === "stacked" ? '[data-testid="termtab"]' : ".aya-sidebar-row";
    const original = window.locator(`${rowType}[data-terminal-id="${seeded.tabIds.right}"]`);
    await original.press("Delete");
    await expect(original).toHaveCount(0);

    const label = "New terminal in wt-bar";
    const launcher = window.getByRole("button", { name: label, exact: true });
    const menu = window.getByRole("menu", { name: label, exact: true });
    const shell = menu.getByRole("menuitem", { name: "Shell", exact: true });
    await launcher.press("Enter");
    await expect(shell).toBeFocused();
    await shell.press("Escape");
    await expect(menu).toBeHidden();
    await expect(launcher).toBeFocused();

    await launcher.click();
    await shell.click();
    const group = window.getByRole(layout === "stacked" ? "group" : "list", { name: "Terminals in wt-bar", exact: true });
    const tab = group.locator(rowType);
    await expect(tab).toHaveCount(1);
    const id = (await tab.getAttribute("data-terminal-id"))!;
    await expect.poll(() => window.evaluate(id => window.aya.ptyCwd(id), id)).toBe(seeded.worktreeDir);
    await expect(menu).toBeHidden();
  });
}
