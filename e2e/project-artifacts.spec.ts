import { execFile } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { test, expect } from "./fixtures";
import { installFakeCodexGui, readyCodexGui, seedCodexGui } from "./helpers/codex-gui";
import { launchApp } from "./helpers/relaunch";
import { seedEnv } from "./helpers/seed";

test("terminal and Conversation share project artifacts in both directions", async () => {
  const script = `${JSON.stringify(resolve("bin/aya"))} present --title "Shell metric" --metric 7 --no-open\nexec sleep 300`;
  const seed = seedEnv({
    singleTab: {presetId:"gui", name:"Review"},
    presetList: [
      {id:"gui", name:"Codex GUI", icon:"◆", color:"", command:"codex", agent:"codex", interfaceMode:"gui"},
      {id:"report", name:"Report terminal", icon:"$", color:"", command:"sh report.sh"},
    ],
    projectFiles: {"report.sh":script},
  });
  installFakeCodexGui(seed);
  const {app, window} = await launchApp(seed);
  try {
    const {prompt} = await readyCodexGui(app);
    await prompt.fill("html-widget");
    await prompt.press("Enter");
    await expect(window.locator(".aya-gui-artifacts")).toBeVisible();
    await window.getByRole("button", {name:"Report terminal",exact:false}).first().click();
    const shelf = window.locator(".aya-tui-artifacts-button:visible");
    await expect(shelf).toHaveAccessibleName(/Artifacts \(2\)/);
    await shelf.click();
    const drawer = window.locator(".aya-pane:visible .aya-gui-artifacts");
    await drawer.getByRole("combobox", {name:"Selected artifact"}).click();
    await expect(drawer.getByRole("option", {name:/Capacity planner/})).toBeVisible();
    await shelf.click();
    await window.getByTestId("sidebar-terminal").filter({hasText:"Review"}).click();
    await window.getByRole("combobox", {name:"Selected artifact"}).click();
    await window.getByRole("option", {name:/Shell metric/}).click();
    await expect(window.locator(".aya-gui-artifacts")).toContainText("Shell metric");
    await expect(window.locator(".aya-gui-artifacts")).toContainText("7");
  } finally { await app.close(); }
});

test("aya present run by a Conversation's agent opens that Conversation's drawer, not a window", async () => {
  const seed = seedCodexGui();
  const {app} = await launchApp(seed);
  try {
    const {window, prompt} = await readyCodexGui(app);
    await prompt.fill("hello");
    await prompt.press("Enter");
    const saved = join(seed.ayaHome, "conversations");
    const threadId = () => existsSync(saved) ? readdirSync(saved).filter(file => file.endsWith(".json")).map(file => /"threadId":"([^"]+)"/.exec(readFileSync(join(saved, file), "utf8"))?.[1]).find(Boolean) : undefined;
    await expect.poll(threadId).toBeTruthy();
    // Codex gives its commands no Aya pane id, only its thread.
    const env = {...process.env, AYA_HOME: seed.ayaHome, AYA_SOCKET: join(seed.ayaHome, "aya.sock"), AYA_TERMINAL_ID: "", AYA_PRESET_ID: "", CODEX_THREAD_ID: threadId()!};
    const {stdout} = await promisify(execFile)(resolve("bin/aya"), ["present", "--title", "From the CLI", "--metric", "12"], {env});
    expect(stdout).toContain("opened beside this pane");
    await expect(window.locator(".aya-gui-artifacts").getByRole("heading", {name: "From the CLI"})).toBeVisible();
    expect(app.windows().some(w => w.url().startsWith("data:text/html"))).toBe(false);
  } finally { await app.close(); }
});
