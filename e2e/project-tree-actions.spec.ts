import { reloadWithKanban } from "./helpers/board";
import { test, expect, handleRendererDialogs } from "./fixtures";
import { setWindowLayout } from "./helpers/layout";

test.use({ seedOptions: { secondProject: true } });

test("tree menu and double-click edit the same terminal in an inactive project", async ({ app, window }, info) => {
  await setWindowLayout(window, app, "Project tree");
  const other = window.locator('[data-project-slug="e2e-proj-2"]');
  await other.getByTestId("tree-project").click();
  await expect(other).toHaveAttribute("aria-selected", "false");
  const row = other.getByTestId("tree-terminal");
  await row.click({ button: "right" });
  await window.getByRole("menuitem", { name: "Rename terminal" }).click();
  const editor = row.getByRole("textbox");
  await expect(editor).toBeFocused();
  expect(await editor.evaluate((input: HTMLInputElement) => input.value.slice(input.selectionStart!, input.selectionEnd!))).toBe("shell 3");
  await window.screenshot({ path: info.outputPath("rename.png"), scale: "css" });
  await editor.fill("build output");
  await editor.press("Enter");
  await expect(row).toContainText("build output");
  await row.getByText("build output", { exact: true }).dblclick();
  await editor.fill("discard");
  await editor.press("Escape");
  await expect(row).toContainText("build output");
  await expect.poll(() => window.evaluate(async () =>
    (await window.aya.listProjects()).find(p => p.slug === "e2e-proj-2")?.tabs[0].name,
  )).toBe("build output");
  await window.reload();
  await expect(row).toHaveAttribute("data-terminal-id", "tab-p2");
  await expect(row).toContainText("build output");
});

test("Close Others excludes Kanban with two, one or zero terminals", async ({ window, seeded }, info) => {
  await reloadWithKanban(window, "tree");
  const project = window.locator('[data-project-slug="e2e-proj"]');
  await project.getByTestId("tree-project").click({ button: "right" });
  await window.getByRole("menuitem", { name: "Show Kanban board" }).click();
  const rows = project.getByTestId("tree-terminal");
  const board = rows.filter({ hasText: /kanban|board/i });
  const closeOthers = window.getByRole("menuitem", { name: "Close Others" });
  const checkBoard = async (count: number) => {
    await expect(rows).toHaveCount(count + 1);
    await board.click({ button: "right" });
    await expect(closeOthers).toBeDisabled();
    await expect(closeOthers).toHaveCSS("cursor", "default");
    if (count === 2) await window.screenshot({ path: info.outputPath("board.png"), scale: "css" });
    await window.keyboard.press("Escape");
  };
  await checkBoard(2);
  const dialogs = await handleRendererDialogs(window, seeded);
  await dialogs.respond("renderer.confirm", { messagePrefix: "Close 1 other terminal in this project", response: true });
  const keep = rows.filter({ hasText: "shell 2" });
  await keep.click({ button: "right" });
  await closeOthers.click();
  await checkBoard(1);
  await expect(keep).toBeVisible();
  await keep.press("Delete");
  await checkBoard(0);
  const other = window.locator('[data-project-slug="e2e-proj-2"]');
  await other.getByTestId("tree-project").click();
  await expect(other.getByTestId("tree-terminal")).toHaveAttribute("data-terminal-id", "tab-p2");
});
