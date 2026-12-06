import { resolve } from "node:path";
import { test, expect } from "./fixtures";
import { installFakeCodexGui, readyCodexGui } from "./helpers/codex-gui";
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
    await expect(window.getByRole("dialog",{name:"Artifacts"})).toContainText("Capacity planner");
    await shelf.click();
    await window.getByTestId("sidebar-terminal").filter({hasText:"Review"}).click();
    await window.getByRole("combobox", {name:"Selected artifact"}).click();
    await window.getByRole("option", {name:/Shell metric/}).click();
    await expect(window.locator(".aya-gui-artifacts")).toContainText("Shell metric");
    await expect(window.locator(".aya-gui-artifacts")).toContainText("7");
  } finally { await app.close(); }
});
