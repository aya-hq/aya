// Switching terminals must not rebuild a terminal: a terminal moving between a pane and the hidden pool keeps its
// TerminalView and xterm, so its history is not replayed on every switch (that replay was most of a switch's time).
import { test, expect } from "./fixtures";
import { LAYOUT_MODE_STORAGE_KEY } from "../src/storage-keys";

const layouts = ["classic", "projects-left", "stacked", "tree"] as const;

for (const layout of layouts) {
  test.describe(layout, () => {
    test.use({ seedOptions: { split: false } });

    test(`switching terminals keeps each terminal's xterm and history in ${layout}`, async ({ window }) => {
      if (layout !== "classic") {
        await window.evaluate(([key, mode]) => localStorage.setItem(key, mode), [LAYOUT_MODE_STORAGE_KEY, layout]);
        await window.reload();
      }
      const row = (id: string) => window.locator(`:is(.aya-sidebar-row, .aya-termtab-list [role="tab"], [data-testid="tree-terminal"])[data-terminal-id="${id}"]`).first();
      const shownRows = () => window.locator('[data-testid="terminal-pane"]:visible .xterm-rows');
      for (const id of ["tab-left", "tab-right"]) {
        await row(id).click();
        await expect(window.locator(`[data-testid="terminal-pane"][data-terminal-id="${id}"]`)).toBeVisible();
        await window.evaluate((id) => window.aya.ptyWrite(id, `seq 1 3000; echo HISTORY_END_${id}\r`), id);
        await expect(shownRows()).toContainText(`HISTORY_END_${id}`, { timeout: 20000 });
      }
      await window.evaluate(() => document.querySelectorAll<HTMLElement>(".xterm").forEach((el) => { (el as unknown as { kept: boolean }).kept = true; }));
      for (const id of ["tab-left", "tab-right", "tab-left", "tab-right"]) {
        await row(id).click();
        await expect(shownRows()).toContainText(`HISTORY_END_${id}`);
      }
      const rebuilt = await window.evaluate(() => [...document.querySelectorAll<HTMLElement>(".xterm")].filter((el) => !(el as unknown as { kept?: boolean }).kept).length);
      expect(rebuilt).toBe(0);
    });
  });
}
