import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test, expect, launchApp, closeAndWait } from "./fixtures";
import { reloadWithKanban } from "./helpers/board";

for (const layout of ["projects-left", "stacked", "classic"]) {
  test(`Kanban launcher stays outside drag regions and opens its board in ${layout}`, async ({ window, seeded }, testInfo) => {
    await reloadWithKanban(window, layout);
    const button = window.getByRole("button", { name: "Kanban", exact: true });
    await expect(button).toBeVisible();
    // Browser-dispatched mouse events bypass Electron's native drag hit test.
    // Pin the computed region as well, or DOM clicks can pass while real clicks fail.
    expect(await button.evaluate(node => getComputedStyle(node).getPropertyValue("-webkit-app-region"))).toBe("no-drag");
    if (layout === "projects-left") {
      const tab = window.getByTestId("termtab").first();
      const tabAppearance = await tab.evaluate(node => {
        const style = getComputedStyle(node);
        return { fontSize: style.fontSize, borderRadius: style.borderRadius, borderTopWidth: style.borderTopWidth, height: node.getBoundingClientRect().height };
      });
      expect(await button.evaluate(node => {
        const style = getComputedStyle(node);
        return { fontSize: style.fontSize, borderRadius: style.borderRadius, borderTopWidth: style.borderTopWidth, height: node.getBoundingClientRect().height };
      })).toEqual(tabAppearance);
      await window.screenshot({ path: testInfo.outputPath("kanban-launcher-inactive.png") });
    }
    const terminalTab = (id: string) => window.locator(
      `${layout === "classic" ? ".aya-sidebar-row" : '[data-testid="termtab"]'}[data-terminal-id="${id}"]`,
    );
    const terminalPane = (id: string) => window.locator(`[data-testid="terminal-pane"][data-terminal-id="${id}"]`);
    // Select the second terminal so a fallback to the first would fail.
    await terminalTab(seeded.tabIds.right).click();
    await button.click();
    const board = window.getByTestId("kanban-pane");
    await expect(board).toBeVisible();
    if (layout === "projects-left") {
      await expect(button).toHaveClass(/aya-tab--active/);
      await window.screenshot({ path: testInfo.outputPath("kanban-launcher-active.png") });
    }
    await expect(window.locator(".aya-kanban-column")).not.toHaveCount(0);
    const tabs = () => JSON.parse(readFileSync(join(seeded.ayaHome, "projects", "e2e-proj.json"), "utf8")).tabs as { id: string; presetId: string }[];
    await expect.poll(() => tabs().filter(tab => tab.presetId === "board")).toHaveLength(1);
    const boardId = tabs().find(tab => tab.presetId === "board")!.id;
    await button.click();
    await expect(board).toBeHidden();
    await expect(button).not.toHaveAttribute("aria-current", "true");
    await expect(terminalPane(seeded.tabIds.right)).toBeVisible();
    if (layout === "classic") {
      await expect(terminalPane(seeded.tabIds.left)).toBeVisible();
      await expect(terminalPane(seeded.tabIds.right)).toHaveClass(/aya-pane--active-split/);
    }
    await button.click();
    await expect(board).toHaveAttribute("data-terminal-id", boardId);
    await expect.poll(() => tabs().filter(tab => tab.presetId === "board").map(tab => tab.id)).toEqual([boardId]);

    if (layout === "projects-left") {
      const lastTab = terminalTab(seeded.tabIds.right);
      await lastTab.hover();
      await lastTab.getByLabel("Close terminal shell 2").click();
      await expect(terminalTab(seeded.tabIds.right)).toHaveCount(0);
      await expect(board).toBeVisible();
      await button.click();
      await expect(terminalPane(seeded.tabIds.left)).toBeVisible();
      await expect(board).toBeHidden();
    }
  });
}

test("a crowded strip keeps the Kanban label readable and its keyboard focus inside the tab", async ({ seeded }, testInfo) => {
  const file = join(seeded.ayaHome, "projects", "e2e-proj.json");
  const project = JSON.parse(readFileSync(file, "utf8"));
  project.tabs.push(...Array.from({ length: 6 }, (_, index) => ({ id: `extra-${index}`, presetId: "shell", name: `Additional terminal ${index + 1}` })));
  writeFileSync(file, JSON.stringify(project));
  const app = await launchApp(seeded);
  try {
    const window = await app.firstWindow();
    await window.setViewportSize({ width: 1000, height: 700 });
    await reloadWithKanban(window, "projects-left");
    const button = window.getByRole("button", { name: "Kanban", exact: true });
    // The launcher is there a moment before the tabs, which then push it out of the strip's view.
    await expect(window.getByTestId("termtab")).toHaveCount(project.tabs.length);
    await window.keyboard.press("Tab");
    await button.focus();
    await expect(button).toBeInViewport({ ratio: 1 });
    expect(await button.evaluate(node => node.matches(":focus-visible"))).toBe(true);
    const label = button.locator(".aya-tab-name");
    const metrics = await label.evaluate(node => ({ full: node.scrollWidth, visible: node.clientWidth }));
    await testInfo.attach("label-width", { body: JSON.stringify(metrics), contentType: "application/json" });
    expect(metrics.full).toBeLessThanOrEqual(metrics.visible);
    expect(await button.evaluate(node => getComputedStyle(node).outlineOffset)).toBe("-2px");
    await window.locator(".aya-topbar").screenshot({ path: testInfo.outputPath("crowded-kanban-keyboard-focus.png") });
    await window.keyboard.press("Enter");
    await expect(window.getByTestId("kanban-pane")).toBeVisible();
  } finally { await closeAndWait(app); }
});
