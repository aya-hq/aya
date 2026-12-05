import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { test, expect, expectHeadlessUiEvents, handleRendererDialogs } from "./fixtures";
import { sendControl } from "./helpers/control";
import { waitForShellReady } from "./helpers/terminal";

// Several `aya open` requests into a window that has already loaded must all become projects.

// Every `aya open` focuses the window it lands in, and a headless run logs that instead of doing it.
test.beforeEach(({ seeded }) => expectHeadlessUiEvents(seeded, [{ kind: "window.focus", allowAny: true }]));

const tabNames = (window: Page) => window.locator(".aya-topbar .aya-tab .aya-tab-name");

function makeDirs(root: string, count: number): string[] {
  return Array.from({ length: count }, (_, i) => {
    const dir = join(root, `burst-${i}`);
    mkdirSync(dir);
    return dir;
  });
}

for (const count of [2, 3, 5]) {
  test(`${count} back-to-back opens into a loaded window keep every project and its shell`, async ({
    window,
    seeded,
  }) => {
    const dirs = makeDirs(seeded.root, count);
    await expect(tabNames(window)).toHaveText(["e2e"]);

    await Promise.all(dirs.map((path) => sendControl(seeded.ayaHome, { type: "open", path })));

    const names = dirs.map((_, i) => `burst-${i}`);
    await expect(tabNames(window)).toHaveText(["e2e", ...names]);
    for (const name of names) {
      await window.locator(".aya-topbar .aya-tab", { hasText: name }).click();
      await waitForShellReady(window);
    }
  });
}

test("opens sent one after another keep every project", async ({ window, seeded }) => {
  const dirs = makeDirs(seeded.root, 3);
  await expect(tabNames(window)).toHaveText(["e2e"]);
  for (const path of dirs) await sendControl(seeded.ayaHome, { type: "open", path });
  await expect(tabNames(window)).toHaveText(["e2e", "burst-0", "burst-1", "burst-2"]);
});

test("opening the same directory twice at once yields one project", async ({ window, seeded }) => {
  const [dir] = makeDirs(seeded.root, 1);
  await expect(tabNames(window)).toHaveText(["e2e"]);
  await Promise.all([1, 2, 3].map(() => sendControl(seeded.ayaHome, { type: "open", path: dir })));
  await expect(tabNames(window)).toHaveText(["e2e", "burst-0"]);
  await window.waitForTimeout(500);
  await expect(tabNames(window)).toHaveText(["e2e", "burst-0"]);
});

test("opens racing the removal of a project keep the new ones and drop only the removed", async ({
  window,
  seeded,
}) => {
  const dirs = makeDirs(seeded.root, 3);
  await expect(tabNames(window)).toHaveText(["e2e"]);
  await sendControl(seeded.ayaHome, { type: "open", path: dirs[0] });
  await expect(tabNames(window)).toHaveText(["e2e", "burst-0"]);

  const doomed = window.locator(".aya-topbar .aya-tab", { hasText: "burst-0" });
  await doomed.hover();
  const opens = Promise.all(
    dirs.slice(1).map((path) => sendControl(seeded.ayaHome, { type: "open", path })),
  );
  await doomed.locator(".aya-tab-close").click();
  await opens;

  await expect(tabNames(window)).toHaveText(["e2e", "burst-1", "burst-2"]);
});

test("opens sent while the window is still loading all land once it is ready", async ({
  app,
  seeded,
}) => {
  const dirs = makeDirs(seeded.root, 3);
  const socket = join(seeded.ayaHome, "aya.sock");
  await expect.poll(() => existsSync(socket), { intervals: [10] }).toBe(true);
  await Promise.all(dirs.map((path) => sendControl(seeded.ayaHome, { type: "open", path })));

  const window = await app.firstWindow();
  await expect(tabNames(window)).toHaveText(["e2e", "burst-0", "burst-1", "burst-2"]);
});

for (const reloadAfterMs of [0, 150]) {
  test(`acked opens survive the window reloading ${reloadAfterMs} ms after they were sent`, async ({ window, seeded }) => {
    const dirs = makeDirs(seeded.root, 4);
    await expect(tabNames(window)).toHaveText(["e2e"]);

    const replies = Promise.all(dirs.map((path) => sendControl(seeded.ayaHome, { type: "open", path })));
    await window.waitForTimeout(reloadAfterMs);
    await window.reload();
    await replies;

    // Order is not asserted: a project the old page was still creating when it reloaded
    // is finished by the replayed open, after the ones the new page created at once.
    await expect
      .poll(async () => (await tabNames(window).allTextContents()).sort())
      .toEqual(["burst-0", "burst-1", "burst-2", "burst-3", "e2e"]);
  });
}

// A replayed open after a reload: the old page's create of the directory reached main after the new page read the
// project list, so this page's create fails on the name. Main's create is made to fail that way, after creating the
// project or without it.
for (const mainHasIt of [true, false]) {
  test(`an open whose create says "already exists" ${mainHasIt ? "opens main's project for that directory" : "alerts when main has none"}`, async ({ app, window, seeded }) => {
    const [dir] = makeDirs(seeded.root, 1);
    await expect(tabNames(window)).toHaveText(["e2e"]);
    const dialogs = await handleRendererDialogs(window, seeded, { "renderer.alert": { messagePrefix: "Error invoking remote method 'projects:create'", response: undefined } });
    await app.evaluate(({ ipcMain }, mainHasIt) => {
      const create = (ipcMain as unknown as { _invokeHandlers: Map<string, (...args: unknown[]) => Promise<unknown>> })._invokeHandlers.get("projects:create")!;
      ipcMain.removeHandler("projects:create");
      ipcMain.handle("projects:create", async (...args) => {
        if (mainHasIt) await create(...args);
        throw new Error('Project "burst-0" already exists.');
      });
    }, mainHasIt);
    await sendControl(seeded.ayaHome, { type: "open", path: dir });
    if (mainHasIt) await expect(tabNames(window)).toHaveText(["e2e", "burst-0"]);
    else await expect.poll(async () => (await dialogs.read()).map((d) => d.message).join()).toContain('Project "burst-0" already exists.');
    expect((await dialogs.read()).length, "alerts").toBe(mainHasIt ? 0 : 1);
    await expect(tabNames(window)).toHaveText(mainHasIt ? ["e2e", "burst-0"] : ["e2e"]);
    // The old page never gave that project its first tab: the open adds the shell.
    if (mainHasIt) await waitForShellReady(window);
  });
}

/** Time for the page to save a project change and confirm it to main. */
const SAVE_SETTLE_MS = 1_000;

test("a project opened, then closed by the user, is not opened again by a reload", async ({ window, seeded }) => {
  const [dir] = makeDirs(seeded.root, 1);
  await expect(tabNames(window)).toHaveText(["e2e"]);
  await sendControl(seeded.ayaHome, { type: "open", path: dir });
  await expect(tabNames(window)).toHaveText(["e2e", "burst-0"]);
  await window.waitForTimeout(SAVE_SETTLE_MS);

  const opened = window.locator(".aya-topbar .aya-tab", { hasText: "burst-0" });
  await opened.hover();
  await opened.locator(".aya-tab-close").click();
  await expect(tabNames(window)).toHaveText(["e2e"]);
  await window.waitForTimeout(SAVE_SETTLE_MS);

  await window.reload();
  await expect(tabNames(window)).toHaveText(["e2e"]);
  await window.waitForTimeout(SAVE_SETTLE_MS);
  await expect(tabNames(window)).toHaveText(["e2e"]);
});

test("an open that fails is not confirmed, so a reload sends it again", async ({ window, app, seeded }) => {
  await handleRendererDialogs(window, seeded, { "renderer.alert": { messagePrefix: "Error invoking remote method 'projects:create'", response: undefined } });
  const [dir, next] = makeDirs(seeded.root, 2);
  await expect(tabNames(window)).toHaveText(["e2e"]);
  await app.evaluate(({ ipcMain }, dir) => {
    const handlers = ipcMain as unknown as { _invokeHandlers: Map<string, (...args: unknown[]) => unknown> };
    const create = handlers._invokeHandlers.get("projects:create")!;
    const state = globalThis as unknown as { openFailed: boolean };
    ipcMain.removeHandler("projects:create");
    ipcMain.handle("projects:create", (event, name, directory) => {
      if (directory !== dir || state.openFailed) return create(event, name, directory);
      state.openFailed = true;
      throw new Error("planted create failure");
    });
  }, dir);
  await sendControl(seeded.ayaHome, { type: "open", path: dir });
  await expect.poll(() => app.evaluate(() => (globalThis as unknown as { openFailed?: boolean }).openFailed)).toBe(true);
  // The queue goes on past the failed open.
  await sendControl(seeded.ayaHome, { type: "open", path: next });
  await expect(tabNames(window)).toHaveText(["e2e", "burst-1"]);
  await window.waitForTimeout(SAVE_SETTLE_MS);
  await window.reload();
  await expect(tabNames(window)).toHaveText(["e2e", "burst-1", "burst-0"]);
});
