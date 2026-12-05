// A Disable of Automatic status that fails keeps the switch where it was and says so at the toggle, without naming
// a file: here Claude Code's or Codex's settings cannot be rewritten, so a hook stays and Aya cannot turn it off.

import { chmodSync } from "node:fs";
import { join } from "node:path";
import { test, expect } from "./fixtures";
import { openSettings } from "./helpers/settings";

const SETTINGS_DIRS = {
  "Claude Code's settings": "home/.claude",
  "Codex's settings": "codex-home",
};

for (const [unwritable, dir] of Object.entries(SETTINGS_DIRS)) {
  test(`${unwritable} cannot be rewritten -> a failed Disable of Automatic status shows an alert at the toggle and keeps it on`, async ({ window, app, seeded }, testInfo) => {
    const settings = await openSettings(window, app);
    const row = settings.locator(".aya-settings-general-row").filter({ hasText: "Automatic status" });
    await row.getByRole("button", { name: "Enable" }).click();
    await window.getByRole("dialog", { name: "Enable automatic status?" }).getByRole("button", { name: "Enable" }).click();
    const disable = row.getByRole("button", { name: "Disable" });
    await expect(disable).toBeEnabled();

    const locked = join(seeded.root, dir);
    chmodSync(locked, 0o555);
    try {
      await disable.click();
      await expect(disable).toBeEnabled();
      const alert = row.getByRole("alert");
      await expect(alert).toHaveText(/Automatic status could not be turned off/);
      await expect(alert).not.toHaveText(/\//);
      await row.screenshot({ path: testInfo.outputPath("automatic-status-failed-disable.png") });

      chmodSync(locked, 0o755);
      await disable.click();
      await expect(row.getByRole("button", { name: "Enable" })).toBeEnabled();
      await expect(alert).toHaveCount(0);
    } finally {
      chmodSync(locked, 0o755);
    }
  });
}
