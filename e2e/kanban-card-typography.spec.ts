import { test, expect } from "./fixtures";
import { populatedBoard, seedBoard, reloadWithKanban } from "./helpers/board";

// A card's description is the card's small print: the global paragraph rule must not make it larger than the title.
test.use({ seedOptions: seedBoard(populatedBoard(1), { pane: "right" }) });
for (const theme of ["dark", "studio"]) test(`a card's description stays below its title in ${theme}`, async ({ window }) => {
  await reloadWithKanban(window, "classic", { "aya:app-theme": theme });
  const toggle = window.getByRole("button", { name: "Kanban", exact: true });
  if (await toggle.isVisible().catch(() => false)) await toggle.click();
  const card = window.locator('[data-testid^="kanban-card-"]').first();
  await expect(card).toBeVisible();
  const sizes = await card.evaluate((el) => {
    const px = (sel: string) => parseFloat(getComputedStyle(el.querySelector(sel)!).fontSize);
    return { title: px(".aya-kanban-card-title"), desc: px(".aya-kanban-card-desc"), paragraph: px(".aya-kanban-card-desc p") };
  });
  expect(sizes.paragraph).toBe(sizes.desc);
  expect(sizes.desc).toBeLessThan(sizes.title);
});
