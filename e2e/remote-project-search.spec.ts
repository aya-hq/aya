import { test, expect } from "./fixtures";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

test.use({ seedOptions: { remoteProject: true, remoteTerminalHost: "v2" } });
test.beforeEach(({ seeded }) => {
  const projects = join(seeded.root, "remote-terminal-host-home", "projects");
  mkdirSync(projects, { recursive: true });
  writeFileSync(join(projects, "atlas.json"), JSON.stringify({
    slug: "atlas", name: "Atlas", directory: "/srv/atlas", tabs: [],
  }));
});

test("finds a never-opened remote project by SSH host and opens it from recents", async ({ window }) => {
  const recent = window.getByRole("button", { name: "Recent projects", exact: true });
  await recent.click();
  const menu = window.getByRole("menu").filter({ has: window.getByText("Recent projects", { exact: true }) });
  const filter = menu.getByRole("textbox");
  await filter.fill("me@fakehost");
  const atlas = menu.getByRole("menuitem", { name: /Atlas.*me@fakehost/i });
  await expect(atlas).toContainText("/srv/atlas");
  await atlas.click();
  await expect(menu).toBeHidden();
  await recent.click();
  await expect(menu.getByRole("menuitem", { name: /Atlas.*me@fakehost/i })).toHaveCount(1);
  await expect(menu.getByText("Projects on saved hosts")).toHaveCount(0);
});
