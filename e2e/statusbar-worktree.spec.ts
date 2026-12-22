import { execFileSync } from "node:child_process";
import { test, expect } from "./fixtures";
import { sidebarRow } from "./helpers/sidebar";
import { GIT_STATUS_POLL_INTERVAL_MS } from "../src/ui-timing";

/** The cwd poll runs on the git cadence; a few ticks cover a loaded machine. */
const GIT_TICKS_TIMEOUT_MS = 5 * GIT_STATUS_POLL_INTERVAL_MS;

// The status bar's git surface describes the ACTIVE TERMINAL's checkout. With a
// tab bound to a git worktree, the project directory's branch and diff are the
// wrong answer - before this, selecting that tab still showed the main
// checkout, so the diff for the work happening in the worktree was invisible.

test.use({ seedOptions: { gitRepo: true, gitWorktree: true, split: false } });

test("[US-1.1.1@1d4fc5 US-1.1.2@c9bbc7 US-1.1.4@ca7249 US-1.2.1@7fd6da US-1.8.1@8fdd46] status bar git follows the active terminal's worktree", async ({ window }) => {
  const statusbar = window.locator(".aya-statusbar");
  const dirtyBtn = window.locator(".aya-statusbar-button", { hasText: "dirty" });

  // shell 1 runs in the project directory: its branch, its 2 dirty files.
  await expect(statusbar.locator(".aya-statusbar-item", { hasText: "feature/foo" })).toBeVisible();
  await expect(dirtyBtn).toContainText("2 dirty");
  await expect(statusbar.locator(".aya-statusbar-worktree")).toHaveText("⑂ project");
  const counts = dirtyBtn.getByTestId("line-counts");
  await expect(dirtyBtn).toHaveAccessibleName(/2 dirty ?, 2 lines added, 1 removed since the last commit$/);
  await expect(counts.locator(".aya-line-counts-added")).toHaveText("+2");
  await expect(counts.locator(".aya-line-counts-removed")).toHaveText("−1");
  const themeColor = (name: string) => window.evaluate((v) => {
    const probe = document.createElement("span");
    probe.style.color = `var(${v})`;
    document.body.append(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  }, name);
  await expect(counts.locator(".aya-line-counts-added")).toHaveCSS("color", await themeColor("--aya-diff-add-fg"));
  await expect(counts.locator(".aya-line-counts-removed")).toHaveCSS("color", await themeColor("--aya-diff-del-fg"));

  // shell 2 is bound to the worktree -> branch, dirty count and the worktree
  // chip all switch over.
  await sidebarRow(window, "shell 2").click();
  await expect(statusbar.locator(".aya-statusbar-item", { hasText: "wt/bar" })).toBeVisible();
  await expect(dirtyBtn).toContainText("1 dirty");
  await expect(statusbar.locator(".aya-statusbar-worktree")).toContainText("wt-bar");
  await expect(dirtyBtn).toHaveAccessibleName(/1 dirty ?, 1 line added, 1 removed since the last commit$/);

  // The diff is the worktree's ("twoWT"), not the project directory's ("twoX").
  await dirtyBtn.click();
  const popover = window.locator(".aya-statusbar-popover");
  await expect(popover.locator(".aya-dirty-file-row")).toHaveCount(1);
  await popover.locator(".aya-dirty-file-row", { hasText: "committed.txt" }).click();
  const diff = popover.locator(".aya-diff-view");
  await expect(diff).toContainText("twoWT");
  await expect(diff).not.toContainText("twoX");

  // Back to shell 1: the project directory's state comes back, no stale
  // worktree file list left over in the popover.
  await sidebarRow(window, "shell 1").click();
  await expect(statusbar.locator(".aya-statusbar-item", { hasText: "feature/foo" })).toBeVisible();
  await expect(popover).toHaveCount(0);
  await expect(statusbar.locator(".aya-statusbar-worktree")).toHaveText("⑂ project");
  await expect(dirtyBtn).toContainText("2 dirty");
  await expect(dirtyBtn).toHaveAccessibleName(/2 dirty ?, 2 lines added, 1 removed since the last commit$/);
});

// The case this was actually built for: nobody bound a tab to anything. You run
// an agent (or yourself) in the project directory, a worktree gets created, and
// the console moves into it. The status bar has to follow the console, because
// the cwd Aya spawned the terminal with says nothing about where it is now.
test("[US-1.1.3@7b5d2f US-1.7.1@605e9a] status bar follows a `cd` into a worktree", async ({ window, seeded }) => {
  const statusbar = window.locator(".aya-statusbar");
  await expect(statusbar.locator(".aya-statusbar-item", { hasText: "feature/foo" })).toBeVisible();

  // shell 1 was spawned in the project directory; move it into the worktree.
  const pane = window.locator(".aya-pane").first();
  await pane.locator(".xterm-screen").click();
  await window.keyboard.insertText(`cd ${seeded.worktreeDir}`);
  await window.keyboard.press("Enter");

  await expect(statusbar.locator(".aya-statusbar-item", { hasText: "wt/bar" })).toBeVisible({
    timeout: GIT_TICKS_TIMEOUT_MS,
  });
  await expect(statusbar.locator(".aya-statusbar-worktree")).toContainText("wt-bar");
  const dirtyBtn = window.locator(".aya-statusbar-button", { hasText: "dirty" });
  await expect(dirtyBtn).toContainText("1 dirty");
  await expect(dirtyBtn).toHaveAccessibleName(/1 line added, 1 removed since the last commit$/);

  await window.keyboard.insertText("printf 'a\\nb\\nc\\n' > fresh.txt");
  await window.keyboard.press("Enter");
  await expect(dirtyBtn).toHaveAccessibleName(/4 lines added, 1 removed since the last commit$/, {
    timeout: GIT_TICKS_TIMEOUT_MS,
  });

  // And back: the console leaves, the status bar leaves with it.
  await window.keyboard.insertText(`cd ${seeded.projectDir}`);
  await window.keyboard.press("Enter");
  await expect(statusbar.locator(".aya-statusbar-item", { hasText: "feature/foo" })).toBeVisible({
    timeout: GIT_TICKS_TIMEOUT_MS,
  });
  await expect(dirtyBtn).toHaveAccessibleName(/2 lines added, 1 removed since the last commit$/);
});

test("[US-1.1.5@52e77d US-1.4.1@25787c US-1.4.2@8e5f4c US-1.8.1@8fdd46] the checkout picker pins a worktree until you follow the terminal again", async ({
  window,
  seeded,
}) => {
  const statusbar = window.locator(".aya-statusbar");
  const picker = window.locator('[data-testid="checkout-picker"]');
  // Two worktrees exist, so the branch chip is a picker.
  await expect(picker).toBeVisible();
  await expect(picker).toContainText("feature/foo");

  await picker.click();
  const rows = window.locator(".aya-checkout-row");
  await expect(rows).toHaveCount(2);
  // Each row carries that checkout's own branch and dirty count.
  await expect(rows.filter({ hasText: "wt-bar" })).toContainText("wt/bar");
  await expect(rows.filter({ hasText: "wt-bar" })).toContainText("1 dirty");
  await expect(rows.filter({ hasText: "feature/foo" })).toContainText("2 dirty");
  await expect(rows.filter({ hasText: "wt-bar" })).toHaveAccessibleName(/1 dirty ?, 1 line added, 1 removed since the last commit$/);
  await expect(rows.filter({ hasText: "feature/foo" })).toHaveAccessibleName(/2 dirty ?, 2 lines added, 1 removed since the last commit$/);

  // Pin the worktree while the console stays in the project directory.
  await rows.filter({ hasText: "wt-bar" }).click();
  await expect(picker).toContainText("wt/bar");
  await expect(statusbar.locator(".aya-statusbar-worktree")).toContainText("wt-bar");
  await expect(
    window.locator(".aya-statusbar-button", { hasText: "dirty" }),
  ).toContainText("1 dirty");

  // Un-pin: back to what the terminal is in.
  await picker.click();
  await window.locator(".aya-statusbar-popover-action", { hasText: "Follow terminal" }).click();
  await expect(picker).toContainText("feature/foo");

  execFileSync("git", ["-C", seeded.worktreeDir!, "checkout", "--", "committed.txt"]);
  await picker.click();
  const cleanRow = rows.filter({ hasText: "wt-bar" });
  await expect(cleanRow).toContainText("clean", { timeout: GIT_TICKS_TIMEOUT_MS });
  await expect(cleanRow.getByTestId("line-counts")).toHaveCount(0);
});
