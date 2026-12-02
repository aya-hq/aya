import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type ElectronApplication, type Page } from "@playwright/test";
import { test } from "./fixtures";
import { openMachinesSettings, seedBase, THREE_MACHINES } from "./helpers/machines";

// Machines: the status bar item and its popover, and Settings > Compute for setup.
// ssh is e2e/helpers/fake-ssh-machines.cjs (fixed answers, every call logged); no real host, no model touched.

const SHOTS = process.env.AYA_MACHINES_SHOTS;

async function shoot(app: ElectronApplication, window: Page, name: string) {
  if (!SHOTS) return;
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(1400, 900));
  await window.waitForTimeout(300);
  await window.screenshot({ path: join(SHOTS, name), scale: "css" });
}

const sshCalls = (root: string) => {
  const log = join(root, "ssh-calls.log");
  return existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : [];
};

test.describe("none added", () => {
  test.use({ seedOptions: seedBase });

  test("no status bar item; Settings suggests hosts without connecting, Add saves with no dialog, Remove takes it out", async ({ app, window, seeded }) => {
    await expect(window.getByTestId("machines-toggle")).toHaveCount(0);
    const panel = await openMachinesSettings(window, app);
    await expect(window.getByText("Monitor local and remote computers, GPU and memory use, model servers, and claims in the status bar. Aya never loads or unloads a model.")).toBeVisible();
    await expect(panel).toContainText("No machines yet.");
    const suggested = panel.locator(".aya-settings-suggested-btn");
    await expect(suggested).toHaveText(["Add this machine", "Add gpu-box", "Add mini-lab", "Add old-server", "Add me@devbox"]);
    expect(sshCalls(seeded.root), "listing suggestions connects to nothing").toEqual([]);
    await shoot(app, window, "settings-empty.png");

    // A click in Aya is the user's own yes: no native dialog.
    await app.evaluate(({ dialog }) => {
      (dialog as unknown as { showMessageBox: unknown }).showMessageBox = async () => {
        throw new Error("no dialog for a click in Aya");
      };
    });
    await panel.getByRole("button", { name: "Add gpu-box" }).click();
    await expect(panel.getByRole("status")).toHaveText("Added gpu-box.");
    await expect(panel.getByRole("list", { name: "Added machines" })).toContainText("gpu-box");
    await expect(panel).toContainText("ssh gpu-box · Ollama port 11434");
    const registry = join(seeded.ayaHome, "machines.json");
    expect(JSON.parse(readFileSync(registry, "utf8")).machines.map((m: { id: string }) => m.id)).toEqual(["gpu-box"]);
    await expect(suggested).toHaveText(["Add this machine", "Add mini-lab", "Add old-server", "Add me@devbox"]);
    const calls = sshCalls(seeded.root);
    expect(calls[0]).toContain("-o BatchMode=yes");
    expect(calls[0]).toContain("-o ClearAllForwardings=yes");
    expect(calls[0]).toMatch(/ -- gpu-box sh -s$/);

    // The typed form takes the same sentence as `aya machines add`, a port included.
    await panel.getByLabel("Machine to add").fill("mini-lab port 11435, and the laptop");
    await panel.getByRole("button", { name: "Add", exact: true }).click();
    await expect(panel.getByRole("status")).toHaveText('Added mini-lab. Did you mean this machine by "laptop"? Say local to add it, or name its ssh alias.');
    await expect(panel).toContainText("ssh mini-lab · Ollama port 11435");

    await window.keyboard.press("Escape");
    await expect(window.getByTestId("machines-toggle")).toHaveAccessibleName(/^Compute: gpu-box ready; mini-lab /);

    const again = await openMachinesSettings(window, app);
    await again.getByRole("listitem").filter({ hasText: "mini-lab" }).getByRole("button", { name: "Remove" }).click();
    await expect(again.getByRole("list", { name: "Added machines" })).not.toContainText("mini-lab");
    expect(JSON.parse(readFileSync(registry, "utf8")).machines.map((m: { id: string }) => m.id)).toEqual(["gpu-box"]);
  });
});

test.describe("three added", () => {
  test.use({ seedOptions: { ...seedBase, ayaHomeFiles: { ...seedBase.ayaHomeFiles, "machines.json": THREE_MACHINES } } });

  test("the status bar icon names each state in its name and tooltip; the popover says what is loaded and who claimed it; Release clears the claim", async ({ app, window, seeded }) => {
    const bar = window.getByTestId("machines-toggle");
    await expect(bar).toHaveAccessibleName("Compute: gpu-box ready, claimed; mini-lab ollama not running; old-server unreachable");
    // The bar shows the icon only, so many machines never fill it; their states are in the name, the tooltip and the popover.
    await expect(bar).toHaveText("dns");
    await expect(bar).toHaveAttribute("title", "Compute: gpu-box ready, claimed; mini-lab ollama not running; old-server unreachable");

    await bar.click();
    const popover = window.getByRole("dialog", { name: "Compute" });
    const entries = popover.getByTestId("machine-entry");
    await expect(entries).toHaveCount(3);
    await expect(popover).toContainText(/^Compute · 1 of 3 ready · checked \d\d:\d\d/);
    // The ready machine in full; each one in trouble is one line with its reason.
    await expect(entries.nth(0)).toContainText("gpu-box · RTX 4090");
    await expect(entries.nth(0)).not.toContainText("Ready");
    await expect(entries.nth(0).getByRole("img", { name: "Ready" })).toHaveCount(1);
    await expect(entries.nth(0)).toContainText("GPU 97% · VRAM 21.0/24.0 GiB · ssh gpu-box");
    await expect(entries.nth(0)).toContainText(/qwen3:32b · 19\.6 GiB \(reported by Ollama\) · until \d\d:\d\d \(1[34] min\)/);
    await expect(entries.nth(0)).toContainText("Claimed: run5 timed collection · justi · since");
    await expect(entries.nth(1)).toContainText("mini-lab · Ollama not running");
    await expect(entries.nth(2)).toContainText("old-server · Unreachable: Permission denied (publickey).");
    await shoot(app, window, "status-popover.png");

    await entries.nth(0).getByRole("button", { name: "Release" }).click();
    await expect(entries.nth(0)).not.toContainText("Claimed");
    await expect(bar).toHaveAccessibleName("Compute: gpu-box ready; mini-lab ollama not running; old-server unreachable");
    expect(JSON.parse(readFileSync(join(seeded.ayaHome, "machines.json"), "utf8")).machines[0].claim).toBeUndefined();

    // Terminal opens a tab running ssh to that machine, the first step of any fix there. The pane's ssh is the
    // user's own, not the fake one, so the spawn is recorded here instead of run: no test reaches a network.
    await app.evaluate(({ ipcMain }) => {
      const spawns: unknown[] = [];
      (globalThis as { machineSpawns?: unknown[] }).machineSpawns = spawns;
      ipcMain.removeHandler("pty:spawn");
      ipcMain.handle("pty:spawn", (_event, req) => {
        spawns.push(req);
      });
    });
    await entries.nth(1).getByRole("button", { name: "Open a terminal on mini-lab" }).click();
    await expect(popover).toHaveCount(0);
    await expect(window.locator(".aya-sidebar-row").filter({ hasText: "ssh mini-lab" })).toHaveCount(1);
    await expect
      .poll(() => app.evaluate(() => ((globalThis as { machineSpawns?: { command: string }[] }).machineSpawns ?? []).map((r) => r.command)))
      .toContain("ssh -- 'mini-lab'");
    await bar.click();
    await expect(window.getByRole("dialog", { name: "Compute" })).toBeVisible();
    await window.keyboard.press("Escape");
    await expect(popover).toHaveCount(0);
    await bar.click();
    await window.getByRole("dialog", { name: "Compute" }).getByRole("button", { name: "Manage" }).click();
    await expect(window.locator(".aya-machines-settings")).toBeVisible();
    await expect(window.locator(".aya-settings-actions-note")).toHaveText("Adding or removing a machine takes effect immediately. Use Save backend for each machine's settings.");
    const form = window.getByRole("form", { name: "Backend for gpu-box" });
    const backend = form.getByRole("combobox", { name: "Backend for gpu-box" });
    const port = form.getByRole("spinbutton", { name: "Ollama port for gpu-box" });
    const save = form.getByRole("button", { name: "Save backend" });
    const [backendBox, portBox, saveBox] = await Promise.all([backend.boundingBox(), port.boundingBox(), save.boundingBox()]);
    expect(backendBox && portBox && saveBox).toBeTruthy();
    expect(Math.abs(backendBox!.y - portBox!.y)).toBeLessThan(4);
    expect(Math.abs(portBox!.y - saveBox!.y)).toBeLessThan(4);
    expect(portBox!.width).toBeLessThan(160);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setMinimumSize(320, 400));
    for (const width of [640, 420, 320]) {
      await app.evaluate(({ BrowserWindow }, width) => BrowserWindow.getAllWindows()[0]?.setContentSize(width, 720), width);
      await expect.poll(() => window.evaluate(() => window.innerWidth)).toBe(width);
      const bounds = await form.boundingBox();
      for (const control of [backend, port, save]) {
        await expect(control).toBeVisible();
        const box = await control.boundingBox();
        expect(box!.x).toBeGreaterThanOrEqual(bounds!.x - 1);
        expect(box!.x + box!.width).toBeLessThanOrEqual(bounds!.x + bounds!.width + 1);
      }
      expect((await backend.boundingBox())!.width).toBeGreaterThanOrEqual(150);
      expect((await port.boundingBox())!.width).toBeGreaterThanOrEqual(90);
      if (width <= 420) expect((await port.boundingBox())!.y).toBeGreaterThan((await backend.boundingBox())!.y + 4);
      const overflow = await window.locator(".aya-settings-pane-shell").evaluate(el => ({ client: el.clientWidth, scroll: el.scrollWidth, overflowing: [...el.querySelectorAll('*')].filter(child => child.getBoundingClientRect().right > el.getBoundingClientRect().right + 1).map(child => `${child.tagName}.${child.className}`) }));
      expect(overflow.scroll, JSON.stringify(overflow)).toBeLessThanOrEqual(overflow.client);
      expect(await window.locator(".aya-settings-actions").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
      if (SHOTS && width === 320) await window.screenshot({ path: join(SHOTS, "settings-narrow.png"), scale: "css" });
    }
    await app.evaluate(({ BrowserWindow }) => {
      const main = BrowserWindow.getAllWindows()[0];
      main?.setContentSize(800, 720);
      main?.webContents.setZoomFactor(3);
    });
    await expect.poll(() => window.evaluate(() => window.innerWidth)).toBeLessThan(280);
    expect(await window.locator(".aya-settings-pane-shell").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    expect(await window.locator(".aya-settings-actions").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.webContents.setZoomFactor(1));
    await shoot(app, window, "settings-added.png");
  });
});

test.describe("API up, SSH telemetry down", () => {
  const ONE_MACHINE = JSON.stringify({
    version: 1,
    machines: [{ id: "api-box", reach: { ssh: "api-box" }, ollama: { port: 11434 } }],
  });
  test.use({ seedOptions: { ...seedBase, ayaHomeFiles: { ...seedBase.ayaHomeFiles, "machines.json": ONE_MACHINE } } });

  test("the popover states the SSH cause and tells the user to verify an unknown key in a terminal", async ({ app, window }) => {
    const bar = window.getByTestId("machines-toggle");
    await expect(bar).toBeVisible();
    await app.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler("machines:status");
      ipcMain.handle("machines:status", () => ({
        version: 1,
        machines: [{
          id: "api-box", reach: { ssh: "api-box" }, ollama: { port: 11434 },
          status: {
            reachable: false, checkedAt: new Date().toISOString(), error: "ssh: Host key verification failed.",
            cpuName: null, cpus: null, load1: null, memUsedBytes: null, memTotalBytes: null, gpus: [], gpuError: null,
            ollama: { up: false, version: null, loaded: null, modelsError: null, installed: null, running: null },
            api: { up: true, models: [], error: null },
          },
        }],
      }));
    });
    await window.evaluate(() => window.dispatchEvent(new Event("aya:machines-changed")));
    await bar.click();
    const entry = window.getByRole("dialog", { name: "Compute" }).getByTestId("machine-entry");
    await expect(entry.locator(".aya-machines-state--warn")).toHaveText("Host telemetry unavailable: ssh: Host key verification failed. Verify the host key once in a terminal: ssh api-box");
    await expect(entry).toContainText("API available (OpenAI-compatible)");
  });
});
