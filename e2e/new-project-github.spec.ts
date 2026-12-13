import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test, expect } from "./fixtures";
import { terminalLayouts, setWindowLayout } from "./helpers/layout";

for (const [layout, split] of terminalLayouts) {
  test.describe(layout + (split ? " split" : " single"), () => {
    test.use({ seedOptions: { split, launchEnv: { GIT_ALLOW_PROTOCOL: "file", GIT_TERMINAL_PROMPT: "0" } } });
    test("clone GitHub URL and open its project", async ({ window, app, seeded }, info) => {
      const home = join(seeded.root, "home");
      const source = join(seeded.root, "source");
      const url = "https://github.com/aya-fixture/orbit.git";
      mkdirSync(source);
      const git = (...args: string[]) => execFileSync("git", args, { cwd: source, env: { ...process.env, HOME: home, GIT_CONFIG_NOSYSTEM: "1" } });
      git("init", "-q");
      writeFileSync(join(source, "README.md"), "orbit fixture");
      git("add", "README.md");
      git("-c", "user.name=Fixture", "-c", "user.email=test@example.invalid", "commit", "-qm", "seed");
      git("config", "--file", join(home, ".gitconfig"), "url.file://" + source + ".insteadOf", url);
      await setWindowLayout(window, app, layout);
      await window.getByRole("button", { name: "New project" }).click();
      const dialog = window.locator(".aya-modal").filter({ has: window.locator(".aya-modal-input") });
      const input = dialog.locator(".aya-modal-input").first();
      await input.fill("aya-fixture/orbit");
      await expect(dialog.getByText("Clone & Open")).toHaveCount(0);
      await input.fill("~/");
      await input.evaluate((field, value) => {
        const clipboardData = new DataTransfer();
        clipboardData.setData("text/plain", value);
        field.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData }));
      }, url);
      await expect(input).toHaveValue(url);
      await expect(dialog).toContainText("Projects/orbit");
      for (const name of ["Browse", "Remote"]) {
        const button = dialog.getByRole("button", { name, exact: true });
        expect(await button.evaluate(el => {
          const range = document.createRange();
          range.selectNodeContents(el);
          return range.getClientRects().length;
        })).toBe(1);
      }
      await window.screenshot({ path: info.outputPath("github.png"), scale: "css" });
      await dialog.getByRole("button", { name: "Clone & Open" }).click();
      await expect(window.locator(".aya-tab--active:not(.aya-termtab) .aya-tab-name, .aya-railtab--active, .aya-tree-project--active > .aya-tree-prow")).toContainText("orbit");
      await expect(dialog).toHaveCount(0);
      expect(readFileSync(join(home, "Projects/orbit/README.md"), "utf8")).toBe("orbit fixture");
    });
  });
}

test.describe("GitHub clone errors", () => {
  test.use({ seedOptions: { launchEnv: { GIT_ALLOW_PROTOCOL: "file", GIT_TERMINAL_PROMPT: "0" } } });
  test("Browse retains URL, refuses existing folders and recovers after failure", async ({ app, window, seeded }) => {
    const parent = join(seeded.root, "custom");
    const file = join(parent, "orbit", "keep.txt");
    mkdirSync(join(parent, "orbit"), { recursive: true });
    writeFileSync(file, "keep");
    await app.evaluate(({ ipcMain }, folder) => {
      ipcMain.removeHandler("env:pick-dir");
      ipcMain.handle("env:pick-dir", () => folder);
    }, parent);
    await window.getByRole("button", { name: "New project" }).click();
    const modal = window.locator(".aya-modal");
    const input = modal.locator(".aya-modal-input").first();
    const url = "https://github.com/aya-fixture/orbit";
    await input.fill(url);
    await modal.getByRole("button", { name: "Browse" }).click();
    await expect(input).toHaveValue(url);
    await expect(modal).toContainText("already exists");
    const clone = modal.getByRole("button", { name: "Clone & Open" });
    await expect(clone).toBeDisabled();
    expect(readFileSync(file, "utf8")).toBe("keep");
    await input.fill(url + "-missing");
    await clone.click();
    await expect(modal.locator(".aya-modal-error")).toBeVisible();
    await expect(input).toHaveValue(url + "-missing");
    await input.fill(parent);
    await modal.getByRole("button", { name: "Open", exact: true }).click();
    await expect(window.locator(".aya-tab--active .aya-tab-name")).toHaveText(/custom/);
  });
});

test("keyboard users can cancel a pending clone without opening a project", async ({ app, window }) => {
  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler("env:clone-github");
    ipcMain.removeHandler("env:cancel-github-clone");
    ipcMain.handle("env:clone-github", () => new Promise(resolve => {
      ipcMain.handleOnce("env:cancel-github-clone", () => resolve(null));
    }));
  });
  await window.getByRole("button", { name: "New project" }).click();
  const dialog = window.locator(".aya-modal");
  await dialog.locator(".aya-modal-input").first().fill("https://github.com/aya-fixture/orbit");
  await dialog.getByRole("button", { name: "Clone & Open" }).click();
  await expect(dialog.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
  await window.keyboard.press("Enter");
  await expect(dialog).toHaveCount(0);
  await expect(window.locator(".aya-topbar .aya-tab-name")).toHaveText(["e2e"]);
});
