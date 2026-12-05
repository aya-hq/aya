// A Disable of Automatic status that fails says so at the toggle, without naming a file: here Claude Code's or Codex's
// settings cannot be rewritten, so that tool's hook stays. The row then shows what is still on, also after Settings
// is closed and opened again, and the button keeps the keyboard focus so Disable can be pressed again.

import { chmodSync } from "node:fs";
import { join } from "node:path";
import type { ElectronApplication, Locator, Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { openSettings } from "./helpers/settings";

const CLAUDE = "home/.claude";
const CODEX = "codex-home";
const BOTH_ON = "On. Claude Code and Codex report their turn state into each pane.";

const CASES = [
  {
    unwritable: "Claude Code's settings",
    dirs: [CLAUDE],
    alert: "Automatic status is still on for Claude Code: Aya could not change the Claude Code settings. Make sure Aya is allowed to change them, then press Disable again.",
    hint: "Partly on. Claude Code reports its status into each pane; Codex does not.",
  },
  {
    unwritable: "Codex's settings",
    dirs: [CODEX],
    alert: "Automatic status is still on for Codex: Aya could not change the Codex settings. Make sure Aya is allowed to change them, then press Disable again.",
    hint: "Partly on. Codex reports its status into each pane; Claude Code does not.",
  },
  {
    unwritable: "both tools' settings",
    dirs: [CLAUDE, CODEX],
    alert: "Automatic status is still on for Claude Code and Codex: Aya could not change the Claude Code and Codex settings. Make sure Aya is allowed to change them, then press Disable again.",
    hint: BOTH_ON,
  },
];

const statusRow = (settings: Locator) => settings.locator(".aya-settings-general-row").filter({ hasText: "Automatic status" });

/** Turns Automatic status on through its consent dialog, then makes `dirs` read-only and presses Disable; returns the
 *  row and how far below the top of the row's text its icon and button sit once the alert is there. */
async function failDisable(window: Page, app: ElectronApplication, root: string, dirs: string[]) {
  const row = statusRow(await openSettings(window, app));
  await row.getByRole("button", { name: "Enable" }).click();
  await window.getByRole("dialog", { name: "Enable automatic status?" }).getByRole("button", { name: "Enable" }).click();
  await expect(row).toContainText(BOTH_ON);
  const disable = row.getByRole("button", { name: "Disable" });
  await expect(disable).toBeEnabled();
  for (const dir of dirs) chmodSync(join(root, dir), 0o555);
  await disable.click();
  await expect(row.getByRole("alert")).toBeVisible();
  const top = async (el: Locator) => (await el.boundingBox())!.y;
  const text = await top(row.locator(".aya-settings-general-copy"));
  return { row, below: [(await top(row.locator(".aya-settings-row-icon"))) - text, (await top(disable)) - text] };
}

const unlock = (root: string) => {
  for (const dir of [CLAUDE, CODEX]) chmodSync(join(root, dir), 0o755);
};

for (const { unwritable, dirs, alert, hint } of CASES) {
  test(`${unwritable} cannot be rewritten -> a failed Disable says what is still on, at the toggle and after reopening`, async ({ window, app, seeded }, testInfo) => {
    try {
      const { row, below } = await failDisable(window, app, seeded.root, dirs);
      for (const offset of below) expect(Math.abs(offset), "the icon and button stay beside the title").toBeLessThan(1);
      const disable = row.getByRole("button", { name: "Disable" });
      await expect(row.getByRole("alert")).toHaveText(alert);
      await expect(row).toContainText(hint);
      await expect(disable).toBeFocused();
      await row.screenshot({ path: testInfo.outputPath("automatic-status-failed-disable.png") });

      await window.keyboard.press("Escape");
      const reopened = statusRow(await openSettings(window, app));
      await expect(reopened).toContainText(hint);
      await expect(reopened.getByRole("button", { name: "Disable" })).toBeEnabled();
      await expect(reopened.getByRole("alert")).toHaveCount(0);
      await reopened.screenshot({ path: testInfo.outputPath("automatic-status-reopened.png") });

      unlock(seeded.root);
      await reopened.getByRole("button", { name: "Disable" }).click();
      await expect(reopened.getByRole("button", { name: "Enable" })).toBeFocused();
      await expect(reopened).toContainText("Off.");
    } finally {
      unlock(seeded.root);
    }
  });
}

/** WCAG contrast of an element's text against the backgrounds painted under it, composited on a canvas. */
const textContrast = (el: Locator) =>
  el.evaluate((node) => {
    const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
    const paint = (colors: string[]) => {
      ctx.clearRect(0, 0, 1, 1);
      for (const fillStyle of colors) Object.assign(ctx, { fillStyle }).fillRect(0, 0, 1, 1);
      return [...ctx.getImageData(0, 0, 1, 1).data.slice(0, 3)];
    };
    const layers: string[] = [];
    for (let n: Element | null = node; n; n = n.parentElement) layers.unshift(getComputedStyle(n).backgroundColor);
    const luminance = (rgb: number[]) => {
      const [r, g, b] = rgb.map((v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const [hi, lo] = [luminance(paint([getComputedStyle(node).color])), luminance(paint(["#fff", ...layers]))].sort((a, b) => b - a);
    return (hi + 0.05) / (lo + 0.05);
  });

// WCAG AA asks 4.5:1 for this text size; the floor keeps a margin above it, as a computed colour can land on the line.
const CONTRAST_FLOOR = 5;

test("the alert at the toggle reads above WCAG AA contrast in each theme", async ({ window, app, seeded }) => {
  try {
    const { row } = await failDisable(window, app, seeded.root, [CODEX]);
    const appearance = window.locator(".aya-modal--settings").getByTestId("appearance-segment");
    for (const theme of ["Light", "Dark", "Violet"]) {
      await appearance.filter({ hasText: theme }).click();
      await expect.poll(() => textContrast(row.getByRole("alert")), { message: theme }).toBeGreaterThanOrEqual(CONTRAST_FLOOR);
    }
  } finally {
    unlock(seeded.root);
  }
});
