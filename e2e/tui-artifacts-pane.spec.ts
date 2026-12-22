// A terminal pane's aya present artifacts show in the drawer beside its terminal, in every window layout; its header
// ("Artifacts (N)") opens and closes it, a window opens only on request, and they come back after a real quit and relaunch (kept under AYA_HOME/tui-artifacts).
import { existsSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { ElectronApplication, Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { LAYOUT_MODE_STORAGE_KEY } from "../src/storage-keys";
import { conversationLayouts } from "./helpers/codex-gui";
import { launchApp } from "./helpers/relaunch";
import { seedEnv } from "./helpers/seed";

const AYA = resolve("bin/aya");
// The pane's own process presents, so the artifact is the pane's; once only, so the relaunch adds nothing.
const SCRIPT = `#!/bin/sh
if [ ! -f presented ]; then
  printf '%s' '{"columns":["Team","Score"],"rows":[["Red","3"],["Blue","5"]]}' > t.json
  ${JSON.stringify(AYA)} present --title Quarterly --table t.json --no-open && touch presented
fi
echo pane-ready
exec sleep 100000
`;

const previewTitled = (app: ElectronApplication, title: string): Page | undefined =>
  app.windows().find((w) => w.url().startsWith("data:text/html") && decodeURIComponent(w.url()).includes(`<title>${title}</title>`));

test.use({
  seedOptions: {
    singleTab: { presetId: "presenter", name: "Presenter" },
    presetList: [{ id: "presenter", name: "Presenter", icon: "◆", color: "", command: "sh present.sh" }],
    projectFiles: { "present.sh": SCRIPT },
  },
});

test("a pane's artifact is listed in its header, opens from there and survives a relaunch", async ({ seeded }) => {
  test.setTimeout(120_000);
  const first = await launchApp(seeded);
  let second: Awaited<ReturnType<typeof launchApp>> | undefined;
  try {
    const header = first.window.locator(".aya-pane-header");
    // Stored with --no-open, so it arrives unseen.
    const unseen = header.getByRole("button", { name: "Artifacts (1), 1 new" });
    await expect(unseen).toBeVisible({ timeout: 30_000 });
    await expect(unseen).toHaveAttribute("data-unseen", "true");
    await unseen.click();
    const drawer = first.window.locator(".aya-pane:visible .aya-gui-artifacts");
    await expect(drawer.getByRole("heading", { name: "Quarterly" })).toBeVisible();
    await expect(drawer.locator("tbody tr")).toHaveCount(2);
    await expect(header.getByRole("button", { name: "Artifacts (1)", exact: true })).toHaveAttribute("aria-expanded", "true");
    expect(previewTitled(first.app, "Quarterly")).toBeUndefined();
    // Its own window, on request.
    await drawer.getByRole("button", { name: /Open window/ }).click();
    await expect.poll(() => Boolean(previewTitled(first.app, "Quarterly"))).toBe(true);
    await expect(previewTitled(first.app, "Quarterly")!.locator("tbody tr")).toHaveCount(2);
    const kept = join(seeded.ayaHome, "tui-artifacts");
    await expect.poll(() => existsSync(kept) && readdirSync(kept).length).toBe(1);

    await first.app.close();
    second = await launchApp(seeded);
    const again = second.window.locator(".aya-pane-header").getByRole("button", { name: "Artifacts (1)", exact: true });
    await expect(again).toBeVisible({ timeout: 30_000 });
    await again.click();
    await expect(second.window.locator(".aya-gui-artifacts").getByRole("heading", { name: "Quarterly" })).toBeVisible();
  } finally {
    await first.app.close().catch(() => undefined);
    await second?.app.close().catch(() => undefined);
  }
});

// Runs, in the pane's own process, the command a test writes to <pane>.1, then <pane>.2, …
const ON_REQUEST = `#!/bin/sh
echo pane-ready
n=0
while :; do
  n=$((n + 1))
  while [ ! -f "$1.$n" ]; do sleep 0.1; done
  sh -c "$(cat "$1.$n")"
done
`;
const presenter = (id: string, name: string) => ({ id, name, icon: "◆", color: "", command: `sh on-request.sh ${name}` });
/** Two presenting panes, "left" and "right". */
const presenters = (split: boolean) => seedEnv({
  split, rightTab: { presetId: "right", name: "shell 2" },
  presetList: [presenter("shell", "left"), presenter("right", "right")],
  projectFiles: { "on-request.sh": ON_REQUEST },
});

for (const layout of conversationLayouts) {
  test(`${layout}: aya present opens the drawer beside its terminal and leaves the keyboard there`, async () => {
    const seed = seedEnv({
      singleTab: { presetId: "one", name: "Presenter" },
      presetList: [presenter("one", "one")],
      projectFiles: { "on-request.sh": ON_REQUEST },
    });
    const { app, window } = await launchApp(seed);
    try {
      await window.evaluate(([key, mode]) => localStorage.setItem(key, mode), [LAYOUT_MODE_STORAGE_KEY, layout]);
      await window.reload();
      const pane = window.locator(".aya-pane:visible"), terminal = pane.locator(".aya-xterm-host"), drawer = pane.locator(".aya-gui-artifacts");
      await expect(terminal).toContainText("pane-ready");
      await terminal.click();
      const wide = (await terminal.boundingBox())!.width;
      writeFileSync(join(seed.projectDir, "one.1"), `${JSON.stringify(AYA)} present --title Users --metric 1204`);
      await expect(drawer.getByRole("heading", { name: "Users" })).toBeVisible();
      await expect(drawer.locator(".aya-artifact-metric strong")).toHaveText("1204");
      await expect(terminal).toContainText("opened beside this pane");
      expect(previewTitled(app, "Users")).toBeUndefined();
      expect((await terminal.boundingBox())!.width).toBeLessThan(wide);
      expect(await terminal.evaluate((el) => el.contains(document.activeElement))).toBe(true);
      const button = window.getByRole("button", { name: "Artifacts (1)", exact: true });
      await expect(button).toHaveAttribute("aria-expanded", "true");

      // An HTML artifact runs in its isolated frame there.
      writeFileSync(join(seed.projectDir, "w.html"), "<h1 id='x'>widget ok</h1>");
      writeFileSync(join(seed.projectDir, "one.2"), `${JSON.stringify(AYA)} present --title Widget --html w.html`);
      await expect(drawer.frameLocator("iframe").locator("#x")).toHaveText("widget ok");

      // Escape inside it closes it and gives the terminal its width and the keyboard back.
      await drawer.getByRole("combobox", { name: "Selected artifact" }).focus();
      await window.keyboard.press("Escape");
      await expect(drawer).toHaveCount(0);
      await expect.poll(async () => (await terminal.boundingBox())!.width).toBe(wide);
      expect(await terminal.evaluate((el) => el.contains(document.activeElement))).toBe(true);
      await window.getByRole("button", { name: "Artifacts (2)", exact: true }).click();
      await expect(drawer.getByRole("heading", { name: "Widget" })).toBeVisible();
    } finally { await app.close(); }
  });
}

test("split panes: the drawer opens in the pane that presented, and its search takes the keyboard", async () => {
  const seed = presenters(true);
  const { app, window } = await launchApp(seed);
  try {
    const pane = (id: string) => window.locator(`.aya-pane[data-terminal-id="${id}"]`);
    const left = pane(seed.tabIds.left), right = pane(seed.tabIds.right);
    await expect(right.locator(".aya-xterm-host")).toContainText("pane-ready");
    await left.locator(".aya-xterm-host").click();
    writeFileSync(join(seed.projectDir, "right.1"), `${JSON.stringify(AYA)} present --title Right --metric 2`);
    await expect(right.getByRole("heading", { name: "Right" })).toBeVisible();
    await expect(left.locator(".aya-gui-artifacts")).toHaveCount(0);
    await right.getByRole("combobox", { name: "Selected artifact" }).click();
    await window.keyboard.type("righ");
    await expect(right.getByRole("searchbox", { name: "Search artifacts" })).toHaveValue("righ");
  } finally { await app.close(); }
});

test("a pane that is not on screen keeps its artifact for later, unseen, and no window opens", async () => {
  const seed = presenters(false);
  const { app, window } = await launchApp(seed);
  try {
    await window.getByTestId("sidebar-terminal").nth(1).click();
    await expect(window.locator(".aya-pane:visible .aya-xterm-host")).toContainText("pane-ready");
    await window.getByTestId("sidebar-terminal").nth(0).click();
    writeFileSync(join(seed.projectDir, "right.1"), `${JSON.stringify(AYA)} present --title Later --metric 3`);
    await expect(window.locator(".aya-pane:visible").getByRole("button", { name: "Artifacts (1), 1 new" })).toBeVisible();
    await expect(window.locator(".aya-gui-artifacts:visible")).toHaveCount(0);
    expect(previewTitled(app, "Later")).toBeUndefined();
    await window.getByTestId("sidebar-terminal").nth(1).click();
    await expect(window.locator(".aya-gui-artifacts:visible").getByRole("heading", { name: "Later" })).toBeVisible();
    await expect(window.locator(".aya-pane:visible").getByRole("button", { name: "Artifacts (1)", exact: true })).toBeVisible();
  } finally { await app.close(); }
});
