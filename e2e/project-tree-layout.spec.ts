import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test, expect, launchApp, cleanUpSeeded } from "./fixtures";
import { seedEnv } from "./helpers/seed";
import { LAYOUT_MODE_STORAGE_KEY } from "../src/storage-keys";

// The "Project tree" layout: no tabs on top; every open project expands in place into its terminals, and a terminal
// off its repository's default branch carries that branch.
const SHOTS = process.env.AYA_TREE_SHOTS;
const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=Aya", "-c", "user.email=aya@example.com", ...args], { cwd, stdio: "ignore" });
function repo(dir: string, branch: string | null) {
  git(dir, "init", "-q", "-b", "main");
  writeFileSync(join(dir, "README.md"), "x\n");
  git(dir, "add", "README.md"); git(dir, "commit", "-q", "-m", "init");
  if (branch) git(dir, "checkout", "-q", "-b", branch);
}

test("Project tree: projects expand into terminals, branch labels off main, rows keep their size, close from the tree", async () => {
  const seed = seedEnv({ secondProject: true });
  repo(seed.projectDir, null);
  repo(join(seed.root, "project2"), "feat/tree-labels");
  const app = await launchApp(seed);
  try {
    const page = await app.firstWindow();
    await page.setViewportSize({ width: 1200, height: 760 });
    await page.evaluate(([key]) => localStorage.setItem(key, "tree"), [LAYOUT_MODE_STORAGE_KEY]);
    await page.reload();
    const tree = page.getByRole("tree", { name: "Projects and terminals" });
    await expect(tree).toBeVisible();
    // No terminal tabs on top: the active terminal's header is in the top bar. No board toggle by the projects:
    // each project has its own board.
    await expect(page.locator(".aya-termtabs")).toHaveCount(0);
    await expect(page.locator(".aya-tree-head").getByRole("button", { name: /kanban|board/i })).toHaveCount(0);
    const projects = tree.getByTestId("tree-project");
    await expect(projects).toHaveCount(2);
    const first = tree.locator('[data-project-slug="e2e-proj"]'), second = tree.locator('[data-project-slug="e2e-proj-2"]');
    // The active project is open; the other is collapsed and shows its count.
    await expect(first.getByTestId("tree-terminal")).toHaveCount(2);
    await expect(second.getByTestId("tree-terminal")).toHaveCount(0);
    await expect(second.locator(".aya-tree-count")).toHaveText("1");

    // A plain tree: clicking a project only opens or closes it; the terminal on screen stays.
    await second.getByTestId("tree-project").click();
    const other = second.getByTestId("tree-terminal");
    await expect(other).toHaveCount(1);
    await expect(first).toHaveAttribute("aria-selected", "true");
    await expect(first.locator('[data-terminal-name="shell 1"]')).toHaveAttribute("aria-selected", "true");
    // The active project closes like any other, and its terminal stays on screen.
    await first.getByTestId("tree-project").click();
    await expect(first.getByTestId("tree-terminal")).toHaveCount(0);
    await expect(first).toHaveAttribute("aria-selected", "true");
    await expect(page.locator(".aya-stacked-headerslot")).toContainText("shell 1");
    await first.getByTestId("tree-project").press("Enter");
    await expect(first.getByTestId("tree-terminal")).toHaveCount(2);
    // On main: no label. On another branch: the branch, refreshed from git.
    await expect(other.getByTestId("tree-branch")).toHaveText(/feat\/tree-labels/, { timeout: 15000 });
    await expect(first.getByTestId("tree-branch")).toHaveCount(0);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/tree-dark.png` });

    // Selecting a terminal of another project switches to it.
    await other.click();
    await expect(second).toHaveAttribute("aria-selected", "true");
    await expect(other).toHaveAttribute("aria-selected", "true");
    await expect(first).toHaveAttribute("aria-expanded", "true"); // it stays as the user left it

    // Pointing at a project or a terminal changes no row's place or size.
    const boxes = () => tree.locator(".aya-tree-prow, .aya-tree-trow").evaluateAll(rows => rows.map(r => { const b = r.getBoundingClientRect(); return `${b.top}/${b.height}`; }).join(","));
    const before = await boxes();
    await first.getByTestId("tree-project").hover();
    await expect(first.getByRole("button", { name: "New terminal in e2e" })).toBeVisible();
    expect(await boxes()).toBe(before);
    await first.getByTestId("tree-terminal").first().hover();
    await expect(first.getByRole("button", { name: "Close terminal shell 1" })).toBeVisible();
    expect(await boxes()).toBe(before);

    // The project's ⋯ opens its menu, with Close project.
    await first.getByTestId("tree-project").hover();
    await first.getByRole("button", { name: "More actions for e2e" }).click();
    await expect(page.getByRole("menuitem", { name: "Close project" })).toBeVisible();
    await page.keyboard.press("Escape");

    // Expansion is remembered.
    await first.getByRole("button", { name: "Collapse e2e" }).click();
    await expect(first.getByTestId("tree-terminal")).toHaveCount(0);
    await page.reload();
    await expect(tree.locator('[data-project-slug="e2e-proj"]')).toHaveAttribute("aria-expanded", "false");
    await expect(tree.locator('[data-project-slug="e2e-proj-2"]')).toHaveAttribute("aria-expanded", "true");

    // Close a terminal from the tree.
    const shell3 = tree.locator('[data-terminal-name="shell 3"]');
    await shell3.hover();
    await shell3.getByRole("button", { name: "Close terminal shell 3" }).click();
    await expect(tree.locator('[data-terminal-name="shell 3"]')).toHaveCount(0);
  } finally {
    await app.close();
    cleanUpSeeded(seed);
  }
});
