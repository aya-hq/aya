import { test, expect, launchApp, cleanUpSeeded } from "./fixtures";
import { seedEnv } from "./helpers/seed";
import { copyFileSync, chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { LAYOUT_MODE_STORAGE_KEY } from "../src/storage-keys";

// In the layouts without tabs the pane header moves into the top bar, away from the pane's own styles. Its buttons
// must still be the pane's quiet icon buttons in the app's typeface, not the browser's default grey buttons.
for (const layout of ["stacked", "tree"]) for (const theme of ["studio", "dark"]) test(`a conversation's header buttons in the ${layout} top bar keep their look (${theme})`, async () => {
  const seed = seedEnv({ singleTab: { presetId: "gui", name: "Claude GUI" }, presetList: [
    { id: "gui", name: "Claude GUI", icon: "✦", color: "", command: "claude", agent: "claude", interfaceMode: "gui" },
  ] });
  const bin = join(seed.root, "bin"); mkdirSync(bin);
  copyFileSync(resolve("tests/helpers/fake-claude-gui.cjs"), join(bin, "claude")); chmodSync(join(bin, "claude"), 0o755);
  writeFileSync(join(bin, "package.json"), '{"type":"commonjs"}');
  seed.launchEnv = { ...seed.launchEnv, AYA_E2E_CLAUDE_BIN: join(bin, "claude") };
  const app = await launchApp(seed);
  try {
    const page = await app.firstWindow();
    await page.evaluate(([key, layout, theme]) => { localStorage.setItem(key, layout); localStorage.setItem("aya:app-theme", theme); }, [LAYOUT_MODE_STORAGE_KEY, layout, theme]);
    await page.reload();
    const slot = page.locator(".aya-stacked-headerslot");
    await expect(slot.getByRole("button", { name: "Restart agent session" })).toBeVisible();
    const looks = await slot.locator(".aya-gui-icon-button").evaluateAll(buttons => buttons.map(b => {
      const c = getComputedStyle(b);
      return { label: b.getAttribute("aria-label"), background: c.backgroundColor, border: `${c.borderTopWidth} ${c.borderTopStyle}`, font: c.fontFamily, appearance: c.appearance };
    }));
    expect(looks.length).toBeGreaterThanOrEqual(3);
    for (const look of looks) {
      expect(look.background, `${look.label} background`).toBe("rgba(0, 0, 0, 0)");
      expect(look.border, `${look.label} border`).toBe("1px solid");
      expect(look.font, `${look.label} font`).not.toMatch(/^Arial/);
      expect(look.appearance, `${look.label} appearance`).toBe("none");
    }
    const fonts = await slot.locator(".aya-pane-header-title, .aya-pane-mode-option").evaluateAll(nodes => nodes.map(n => getComputedStyle(n).fontFamily));
    for (const font of fonts) expect(font).not.toMatch(/^Arial|SF Mono|ui-monospace/);
  } finally {
    await app.close();
    cleanUpSeeded(seed);
  }
});
