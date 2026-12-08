import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test as base, expect, launchApp, closeAndWait } from "./fixtures";
import { installFakeCodexGui } from "./helpers/codex-gui";

// A picture a conversation shows (a workspace file the agent wrote into its reply) has Copy and Save on right-click,
// in the message and in its enlarged preview, as an artifact's picture does.
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFklEQVR42mP8z8DwnwEJMDEQgBkFAgCVgAPgpIYTlwAAAABJRU5ErkJggg==", "base64");

const test = base.extend({
  app: async ({ seeded }, use) => {
    installFakeCodexGui(seeded);
    writeFileSync(join(seeded.projectDir, "sales-chart.png"), PNG);
    const history = join(seeded.ayaHome, "conversations"); mkdirSync(history, { recursive: true });
    writeFileSync(join(history, createHash("sha256").update(seeded.tabIds.left).digest("hex") + ".json"), JSON.stringify({ cwd: seeded.projectDir, agent: "codex", view: {
      messages: [{ id: "m1", type: "assistant", text: "Here is the chart:\n\n![Quarterly sales](sales-chart.png)" }], turnOutcome: "complete",
    } }));
    const app = await launchApp(seeded);
    try { await use(app); } finally { await closeAndWait(app); }
  },
});
test.use({ seedOptions: {
  singleTab: { presetId: "gui", name: "Codex GUI" },
  presetList: [{ id: "gui", name: "Codex GUI", icon: "◆", color: "", command: "codex", agent: "codex", interfaceMode: "gui" }],
} });

test("a picture in a message, and its enlarged preview, can be copied and saved from the right-click menu", async ({ app, window, seeded }) => {
  const gui = window.locator(".aya-conversation");
  await expect(gui.locator("header").getByRole("status")).toHaveText("Ready");
  const saved = join(seeded.root, "saved");
  await app.evaluate(({ Menu, BrowserWindow, dialog }, saved) => {
    const state = globalThis as unknown as { menus: { label?: string; click?: () => void }[][]; copies: number; defaults: string[] };
    const contents = BrowserWindow.getAllWindows()[0].webContents;
    state.menus = []; state.copies = 0; state.defaults = [];
    contents.copyImageAt = () => { state.copies++; };
    Menu.buildFromTemplate = items => { state.menus.push(items as (typeof state.menus)[number]); return { popup() {} } as unknown as Electron.Menu; };
    let n = 0;
    dialog.showSaveDialog = (async (_owner: unknown, options: { defaultPath?: string }) => { state.defaults.push(options.defaultPath ?? ""); return { canceled: false, filePath: `${saved}-${++n}.png` }; }) as typeof dialog.showSaveDialog;
  }, saved);
  const menus = () => app.evaluate(() => (globalThis as unknown as { menus: { label?: string }[][] }).menus.map(menu => menu.map(item => item.label)));
  const click = (menu: number, item: number) => app.evaluate((_electron, [menu, item]) => (globalThis as unknown as { menus: { click: () => void }[][] }).menus[menu][item].click(), [menu, item] as const);

  const picture = gui.getByRole("img", { name: "Quarterly sales" });
  await expect(picture).toBeVisible();
  await picture.click({ button: "right" });
  await expect.poll(menus).toEqual([["Copy image", "Save image…"]]);
  await click(0, 0);
  expect(await app.evaluate(() => (globalThis as unknown as { copies: number }).copies)).toBe(1);
  await click(0, 1);
  await expect.poll(() => { try { return readFileSync(`${saved}-1.png`).equals(PNG); } catch { return false; } }).toBe(true);
  expect(await app.evaluate(() => (globalThis as unknown as { defaults: string[] }).defaults)).toEqual(["Quarterly-sales.png"]);

  // The enlarged preview offers the same.
  await gui.getByRole("button", { name: "Enlarge image: Quarterly sales" }).click();
  const preview = window.getByRole("dialog", { name: "Quarterly sales" });
  await preview.getByRole("img").click({ button: "right" });
  await expect.poll(async () => (await menus()).length).toBe(2);
  await click(1, 1);
  await expect.poll(() => { try { return readFileSync(`${saved}-2.png`).equals(PNG); } catch { return false; } }).toBe(true);
});
