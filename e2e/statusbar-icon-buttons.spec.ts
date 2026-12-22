import type { Locator } from "@playwright/test";
import { test, expect } from "./fixtures";

/** The icon font draws the ligature as one square glyph; any other font spells the word, several times wider. */
const expectOneGlyph = (icon: Locator) =>
  expect.poll(() => icon.evaluate((el) => el.getBoundingClientRect().width / parseFloat(getComputedStyle(el).fontSize))).toBeCloseTo(1, 1);

test("the Teams button is an icon alone, still named Teams, and opens the window that says where teams are kept", async ({ window }) => {
  const button = window.getByTestId("teams-toggle");
  await expect(button).toHaveAccessibleName("Teams");
  await expect(button).toHaveText("groups"); // the icon font's ligature, not a word on screen
  await expectOneGlyph(button.locator("span"));
  await button.click();
  const dialog = window.getByRole("dialog", { name: "Teams" });
  const title = dialog.locator(".aya-modal-title");
  await expect(title).toContainText("groups"); // the button's icon stands for the word here too
  await expect(title).not.toContainText("Teams");
  await expectOneGlyph(title.locator("span"));
  await expect(dialog).toContainText("Team files are in .aya/teams in the project folder.");
});

test("the Snippets button is an icon alone, still named Snippets, and says whether the drawer is open", async ({ window }) => {
  const button = window.getByTestId("snippet-toggle");
  await expect(button).toHaveAccessibleName("Snippets");
  await expect(button).toHaveText("bolt"); // the icon alone: no word, no arrow
  await expectOneGlyph(button.locator("span"));
  await expect(button).toHaveAttribute("aria-expanded", "false");
  await button.click();
  await expect(window.locator(".aya-snippetbar--open")).toHaveCount(1);
  await expect(button).toHaveAttribute("aria-expanded", "true");
  await button.click();
  await expect(window.locator(".aya-snippetbar--open")).toHaveCount(0);
  await expect(button).toHaveAttribute("aria-expanded", "false");
});
