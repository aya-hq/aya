import { test, expect } from "./fixtures";

test("the Teams button is an icon alone, still named Teams, and opens the window that says where teams are kept", async ({ window }) => {
  const button = window.getByTestId("teams-toggle");
  await expect(button).toHaveAccessibleName("Teams");
  await expect(button).toHaveText("groups"); // the icon font's ligature, not a word on screen
  await button.click();
  const dialog = window.getByRole("dialog", { name: "Teams" });
  const title = dialog.locator(".aya-modal-title");
  await expect(title).toContainText("groups"); // the button's icon stands for the word here too
  await expect(title).not.toContainText("Teams");
  await expect(dialog).toContainText("Team files are in .aya/teams in the project folder.");
});
