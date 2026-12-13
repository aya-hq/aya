import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test, expect, handleRendererDialogs } from "./fixtures";
import { setWindowLayout, terminalLayouts } from "./helpers/layout";
import { fireShortcut } from "./helpers/shortcut";
import { visiblePane, visiblePanes } from "./helpers/terminal";

for (const [layout, split, row] of terminalLayouts) {
  test.describe(layout + (split ? " split" : " single"), () => {
    test.use({ seedOptions: { split: split || layout !== "Projects on top", secondProject: true } });

    test("Close Others keeps the clicked terminal, collapses panes and leaves other projects alone", async ({ window, app, seeded }, info) => {
      await setWindowLayout(window, app, layout);
      const tabs = layout === "Project tree"
        ? window.locator('[data-project-slug="e2e-proj"]').getByTestId(row)
        : window.getByTestId(row);
      await expect(tabs).toHaveCount(2);
      if (split) {
        await fireShortcut(app, "split-pane-below");
        await expect(window.locator(".aya-pane-empty--active")).toBeVisible();
      }
      await fireShortcut(app, "new-shell");
      await expect(tabs).toHaveCount(3);
      await expect(visiblePanes(window)).toHaveCount(split ? 3 : 1);
      const keep = tabs.filter({ hasText: "shell 2" });
      const dialogs = await handleRendererDialogs(window, seeded);
      const closeOthers = window.getByRole("menuitem", { name: "Close Others", exact: true });
      const messagePrefix = "Close 2 other terminals in this project and keep “shell 2”?";
      await dialogs.respond("renderer.confirm", { messagePrefix, response: false });
      await keep.click({ button: "right" });
      await expect(closeOthers).toBeInViewport();
      await window.screenshot({ path: info.outputPath("close-menu.png"), scale: "css" });
      await closeOthers.click();
      await expect(tabs).toHaveCount(3);
      await expect(visiblePanes(window)).toHaveCount(split ? 3 : 1);
      expect((await dialogs.read())[0].message).toContain(messagePrefix);

      if (layout === "Project tree") {
        const other = window.locator('[data-project-slug="e2e-proj-2"]');
        await other.getByTestId("tree-project").click();
        await other.getByTestId(row).click();
        await expect(other).toHaveAttribute("aria-selected", "true");
      }
      await dialogs.respond("renderer.confirm", { messagePrefix, response: true });
      await keep.click({ button: "right" });
      await closeOthers.click();
      await expect(tabs).toHaveCount(1);
      await expect(visiblePane(window, "shell 2")).toBeVisible();
      await expect(window.locator(".aya-pane-empty")).toHaveCount(0);
      await window.screenshot({ path: info.outputPath("close-survivor.png"), scale: "css" });
      await keep.click({ button: "right" });
      await expect(closeOthers).toBeDisabled();
      await window.keyboard.press("Escape");

      if (layout !== "Projects on top") {
        await setWindowLayout(window, app, "Projects on top");
        await expect(visiblePanes(window)).toHaveCount(1);
        await expect(visiblePane(window, "shell 2")).toBeVisible();
      }
      const project = (slug: string) => JSON.parse(readFileSync(join(seeded.ayaHome, "projects", slug + ".json"), "utf8"));
      await expect.poll(() => project("e2e-proj").tabs).toEqual([expect.objectContaining({ id: "tab-right" })]);
      expect(project("e2e-proj").splitTree).toBeUndefined();
      expect(project("e2e-proj").splitLayout).toBeUndefined();
      expect(project("e2e-proj-2").tabs).toEqual([expect.objectContaining({ id: "tab-p2" })]);
    });
  });
}
