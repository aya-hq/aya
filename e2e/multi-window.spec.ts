import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test, expect, expectHeadlessUiEvents, handleRendererDialogs } from "./fixtures";

// Multi-window (P1+P2): tearing a project tab out into a new window via the
// tab context menu. The moved project must appear in the second window with
// its terminal attached (PTYs survive the move - they live in the detached
// host), and disappear from the first window without landing in "recent".

test.use({ seedOptions: { split: false } });

/** The whole alert for a failed move: plain words, no reason from main (that goes to the log). */
const MOVE_FAILED = "Aya could not move e2e to the other window, so it stays here.";

/** The pid of the seeded shell, from the PTY owner's record. */
function shellPid(ayaHome: string): number {
  try { return JSON.parse(readFileSync(join(ayaHome, "pty-owner/record.json"), "utf8")).panes.find((p: { id: string }) => p.id === "tab-left")?.pid ?? 0; } catch { return 0; }
}

test("Move to New Window tears the project out; terminals survive", async ({
  window,
  app,
  seeded,
}) => {
  expectHeadlessUiEvents(seeded, [{ kind: "window.focus", detail: "Aya" }]);
  // Seeded: one project "e2e" with one shell tab in window 1.
  const tab = window.locator(".aya-tab");
  await expect(tab).toHaveCount(1);
  await expect(window.locator('[data-testid="terminal-pane"]:visible')).toHaveCount(1);

  await expect.poll(() => shellPid(seeded.ayaHome)).toBeGreaterThan(0);
  const pid = shellPid(seeded.ayaHome);
  // Right-click the tab -> Move to New Window.
  await tab.first().click({ button: "right" });
  const menuItem = window.locator(".aya-context-menu-item", {
    hasText: "Move to New Window",
  });
  await expect(menuItem).toBeVisible();
  const windowPromise = app.waitForEvent("window");
  await menuItem.click();

  // A second window opens and adopts the project...
  const win2 = await windowPromise;
  await win2.waitForLoadState("domcontentloaded");
  await expect(win2.locator(".aya-tab")).toHaveCount(1);
  await expect(win2.locator(".aya-tab").first()).toContainText("e2e");
  // ...with the terminal re-attached: the same shell process, not a fresh one.
  await expect(
    win2.locator('[data-testid="terminal-pane"][data-terminal-name="shell 1"]'),
  ).toBeVisible();
  expect(shellPid(seeded.ayaHome)).toBe(pid);

  // Chrome semantics: the source window lost its last tab, so it closes
  // itself instead of lingering as a hidden empty window (which would show up
  // as a phantom "Move to window…" target).
  await expect.poll(() => window.isClosed()).toBe(true);
});

test("round-trip: detach, reattach, no phantom window target remains", async ({
  window,
  app,
  seeded,
}) => {
  expectHeadlessUiEvents(seeded, [{ kind: "window.focus", detail: "Aya" }]);
  // Detach the (only) project into a new window; the source window closes.
  await window.locator(".aya-tab").first().click({ button: "right" });
  const win2Promise = app.waitForEvent("window");
  await window
    .locator(".aya-context-menu-item", { hasText: "Move to New Window" })
    .click();
  const win2 = await win2Promise;
  await win2.waitForLoadState("domcontentloaded");
  await expect(win2.locator(".aya-tab")).toHaveCount(1);
  await expect.poll(() => window.isClosed()).toBe(true);

  // Detach AGAIN from the surviving window: the context menu must offer ONLY
  // "Move to New Window" - no phantom entry for the closed source window
  // (the reported bug: a hidden/dead window kept showing up as a target).
  await win2.locator(".aya-tab").first().click({ button: "right" });
  const moveToNewWindow = win2.getByRole("menuitem", { name: "Move to New Window", exact: true });
  await expect(moveToNewWindow).toHaveCount(1);
  await win2.keyboard.press("Escape");

  // And the app is down to exactly one live window.
  const windowCount = await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed()).length,
  );
  expect(windowCount).toBe(1);
});

test("File menu New Window opens an empty second window", async ({
  window,
  app,
}) => {
  await expect(window.locator(".aya-tab")).toHaveCount(1);
  const windowPromise = app.waitForEvent("window");
  await app.evaluate(({ Menu }) => {
    const item = Menu.getApplicationMenu()
      ?.items.find((i) => i.label === "File")
      ?.submenu?.items.find((i) => i.label === "New Window");
    item?.click();
  });
  const win2 = await windowPromise;
  await win2.waitForLoadState("domcontentloaded");
  // Empty window: no project tabs; the original window is untouched.
  await expect(win2.locator(".aya-tab")).toHaveCount(0);
  await expect(window.locator(".aya-tab")).toHaveCount(1);
});

for (const gone of ["closed before the move", "crashed before confirming it"] as const) {
  test(`a move to a window that ${gone} keeps the project and its terminal here`, async ({ window, app, seeded }) => {
    const dialogs = await handleRendererDialogs(window, seeded, { "renderer.alert": { messagePrefix: "Aya could not move e2e ", response: undefined } });
    // The target is focused when it takes the project; a crashed page gets Aya's "stopped responding" box.
    if (gone !== "closed before the move") expectHeadlessUiEvents(seeded, [{ kind: "window.focus", allowAny: true }, { kind: "dialog.showMessageBox", allowAny: true }]);
    const winPromise = app.waitForEvent("window");
    await app.evaluate(({ Menu }) => Menu.getApplicationMenu()?.items.find((i) => i.label === "File")?.submenu?.items.find((i) => i.label === "New Window")?.click());
    const win2 = await winPromise;
    await window.locator(".aya-tab").first().click({ button: "right" });
    const moveToOther = window.getByRole("menuitem", { name: "Move to Window: (empty)" });
    await expect(moveToOther).toBeVisible();
    const target = () => app.evaluate(({ BrowserWindow, ipcMain }, gone) => {
      const win = BrowserWindow.getAllWindows().reduce((a, b) => (a.id > b.id ? a : b));
      if (gone === "closed before the move") win.destroy(); else ipcMain.removeAllListeners("open-project:done");
    }, gone);
    await target();
    await moveToOther.click();
    if (gone !== "closed before the move") {
      await expect(win2.locator(".aya-tab")).toHaveCount(1);
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().reduce((a, b) => (a.id > b.id ? a : b)).webContents.forcefullyCrashRenderer());
    }
    await expect.poll(async () => (await dialogs.read()).map((d) => d.message)).toEqual([MOVE_FAILED]);
    await expect(window.locator(".aya-tab")).toHaveCount(1);
    await expect(window.locator('[data-testid="terminal-pane"][data-terminal-name="shell 1"]')).toBeVisible();
  });
}

test("a move to a window that cannot open the project keeps it here", async ({ window, app, seeded }) => {
  const dialogs = await handleRendererDialogs(window, seeded, { "renderer.alert": { messagePrefix: "Aya could not move e2e ", response: undefined } });
  expectHeadlessUiEvents(seeded, [{ kind: "window.focus", allowAny: true }]);
  await app.evaluate(({ Menu }) => Menu.getApplicationMenu()?.items.find((i) => i.label === "File")?.submenu?.items.find((i) => i.label === "New Window")?.click());
  await expect.poll(() => app.windows().length).toBe(2);
  // The target's open of this project fails where it checks the directory, once this window has checked it.
  await expect(window.locator('[data-testid="terminal-pane"][data-terminal-name="shell 1"]')).toBeVisible();
  await app.evaluate(({ ipcMain }, dirTail) => {
    const handlers = ipcMain as unknown as { _invokeHandlers: Map<string, (...args: unknown[]) => unknown> };
    const exists = handlers._invokeHandlers.get("env:dir-exists")!;
    ipcMain.removeHandler("env:dir-exists");
    ipcMain.handle("env:dir-exists", (event, p) => { if (String(p).endsWith(dirTail)) throw new Error("planted open failure"); return exists(event, p); });
  }, seeded.projectDir.split("/").slice(-2).join("/"));
  await window.locator(".aya-tab").first().click({ button: "right" });
  await window.getByRole("menuitem", { name: "Move to Window: (empty)" }).click();
  await expect.poll(async () => (await dialogs.read()).map((d) => d.message)).toEqual([MOVE_FAILED]);
  await expect(window.locator('[data-testid="terminal-pane"][data-terminal-name="shell 1"]')).toBeVisible();
});

test("a second move of a project still on its way is ignored", async ({ window, app, seeded }) => {
  const dialogs = await handleRendererDialogs(window, seeded, { "renderer.alert": { messagePrefix: "Aya could not move e2e ", response: undefined } });
  expectHeadlessUiEvents(seeded, [{ kind: "window.focus", allowAny: true }, { kind: "dialog.showMessageBox", allowAny: true }]);
  const winPromise = app.waitForEvent("window");
  await app.evaluate(({ Menu }) => Menu.getApplicationMenu()?.items.find((i) => i.label === "File")?.submenu?.items.find((i) => i.label === "New Window")?.click());
  const win2 = await winPromise;
  // The target never confirms, so the first move stays on its way.
  await app.evaluate(({ ipcMain }) => ipcMain.removeAllListeners("open-project:done"));
  await window.locator(".aya-tab").first().click({ button: "right" });
  await window.getByRole("menuitem", { name: "Move to Window: (empty)" }).click();
  await expect(win2.locator(".aya-tab")).toHaveCount(1);
  await window.locator(".aya-tab").first().click({ button: "right" });
  await window.getByRole("menuitem", { name: /^Move to Window: / }).click();
  // Ending the target fails the first move: one alert, none from the second.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().reduce((a, b) => (a.id > b.id ? a : b)).webContents.forcefullyCrashRenderer());
  await expect.poll(async () => (await dialogs.read()).map((d) => d.message)).toEqual([MOVE_FAILED]);
  await expect(window.locator(".aya-tab")).toHaveCount(1);
});
