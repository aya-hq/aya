import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test, expect } from "./fixtures";
import { fireShortcut } from "./helpers/shortcut";

import { terminalLayouts, setWindowLayout } from "./helpers/layout";

for (const [layout, split, row] of terminalLayouts) {
  test.describe(layout + (split ? " split" : " single"), () => {
    test.use({ seedOptions: { split: split || layout !== "Projects on top" } });
    test("Move to Start preserves active session, other tabs and saved order", async ({ window, app, seeded }, info) => {
      await setWindowLayout(window, app, layout);
      const tabs = window.getByTestId(row);
      await expect(tabs).toHaveCount(2);
      if (!split) {
        await fireShortcut(app, "new-shell");
        await expect(tabs).toHaveCount(3);
      }
      await tabs.first().click();
      const selected = row === "sidebar-terminal" ? "aria-current" : "aria-selected";
      await expect(tabs.first()).toHaveAttribute(selected, "true");
      const ids = () => tabs.evaluateAll(items => items.map(item => item.getAttribute("data-terminal-id")));
      const original = await ids();
      const expected = [original.at(-1), ...original.slice(0, -1)];
      const visiblePanes = window.locator('[data-testid="terminal-pane"]:visible');
      const paneNames = () => visiblePanes.evaluateAll(items => items.map(item => item.getAttribute("data-terminal-name")).sort());
      await expect(visiblePanes).toHaveCount(split ? 2 : 1);
      const before = await paneNames();
      if (split) await tabs.last().press("Shift+F10");
      else await tabs.last().click({ button: "right" });
      const move = window.getByRole("menuitem", { name: "Move to Start", exact: true });
      await expect(move).toBeEnabled();
      await expect.poll(() => move.evaluate(el => el.clientWidth < globalThis.innerWidth / 2)).toBe(true);
      await window.screenshot({ path: info.outputPath("move-menu.png"), scale: "css" });
      if (split) {
        const count = await window.getByRole("menuitem").count();
        for (let i = 0; i < count && !await move.evaluate(el => el === document.activeElement); i++) {
          await window.keyboard.press("ArrowDown");
        }
        await expect(move).toBeFocused();
        await window.keyboard.press("Enter");
      } else await move.click();
      await expect.poll(ids).toEqual(expected);
      await expect(tabs.nth(1)).toHaveAttribute(selected, "true");
      await expect(tabs.first()).toBeFocused();
      expect(await paneNames()).toEqual(before);
      await window.screenshot({ path: info.outputPath("moved.png"), scale: "css" });
      await tabs.first().click({ button: "right" });
      await expect(move).toBeDisabled();
      await window.keyboard.press("Escape");
      await expect.poll(() => {
        const project = JSON.parse(readFileSync(join(seeded.ayaHome, "projects", "e2e-proj.json"), "utf8"));
        return project.tabs.map((tab: { id: string }) => tab.id);
      }).toEqual(expected);
      await window.reload();
      await expect.poll(ids).toEqual(expected);
      if (layout !== "Projects on top") {
        await setWindowLayout(window, app, "Projects on top");
        await expect.poll(() => window.getByTestId("sidebar-terminal").evaluateAll(
          rows => rows.map(row => row.getAttribute("data-terminal-id")),
        )).toEqual(expected);
        await expect.poll(() => visiblePanes.evaluateAll(
          panes => panes.map(pane => pane.getAttribute("data-terminal-id")).sort(),
        )).toEqual([seeded.tabIds.left, seeded.tabIds.right].sort());
      }
    });
  });
}
