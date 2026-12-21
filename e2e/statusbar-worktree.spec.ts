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

test("status bar git follows the active terminal's worktree", async ({ window }) => {
  const statusbar = window.locator(".aya-statusbar");
  const dirtyBtn = window.locator(".aya-statusbar-button", { hasText: "dirty" });

  // shell 1 runs in the project directory: its branch, its 2 dirty files.
  await expect(statusbar.locator(".aya-statusbar-item", { hasText: "feature/foo" })).toBeVisible();
  await expect(dirtyBtn).toContainText("2 dirty");
  // The checkout's folder shows without a click, the main checkout's too.
  await expect(statusbar.locator(".aya-statusbar-worktree")).toHaveText("⑂ project");
  // Lines against that checkout's HEAD: committed.txt +1 -1, the new added.txt +1.
  const counts = dirtyBtn.getByTestId("line-counts");
  await expect(counts).toHaveAccessibleName("2 lines added, 1 removed");
  await expect(counts.locator(".aya-line-counts-added")).toHaveText("+2");
  await expect(counts.locator(".aya-line-counts-removed")).toHaveText("−1");
  // Green and red: the theme's diff colours, the ones the diff view uses for + and - lines.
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
  // The worktree's own lines (committed.txt +1 -1), not the project directory's.
  await expect(counts).toHaveAccessibleName("1 line added, 1 removed");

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
  await expect(counts).toHaveAccessibleName("2 lines added, 1 removed");
});

// The case this was actually built for: nobody bound a tab to anything. You run
// an agent (or yourself) in the project directory, a worktree gets created, and
// the console moves into it. The status bar has to follow the console, because
// the cwd Aya spawned the terminal with says nothing about where it is now.
test("status bar follows a `cd` into a worktree", async ({ window, seeded }) => {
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
  await expect(dirtyBtn.getByTestId("line-counts")).toHaveAccessibleName("1 line added, 1 removed");

  // The agent keeps working in the worktree: the count follows within a poll.
  await window.keyboard.insertText("printf 'a\\nb\\nc\\n' > fresh.txt");
  await window.keyboard.press("Enter");
  await expect(dirtyBtn.getByTestId("line-counts")).toHaveAccessibleName("4 lines added, 1 removed", {
    timeout: GIT_TICKS_TIMEOUT_MS,
  });

  // And back: the console leaves, the status bar leaves with it.
  await window.keyboard.insertText(`cd ${seeded.projectDir}`);
  await window.keyboard.press("Enter");
  await expect(statusbar.locator(".aya-statusbar-item", { hasText: "feature/foo" })).toBeVisible({
    timeout: GIT_TICKS_TIMEOUT_MS,
  });
  await expect(dirtyBtn.getByTestId("line-counts")).toHaveAccessibleName("2 lines added, 1 removed");
});

test("the checkout picker pins a worktree until you follow the terminal again", async ({
  window,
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
  // ...and its own line counts.
  await expect(rows.filter({ hasText: "wt-bar" }).getByTestId("line-counts")).toHaveAccessibleName("1 line added, 1 removed");
  await expect(rows.filter({ hasText: "feature/foo" }).getByTestId("line-counts")).toHaveAccessibleName("2 lines added, 1 removed");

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
});
