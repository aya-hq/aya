import { test as base } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, isAlive, test } from "./fixtures";

// A remote terminal host that never gets ready (and ignores SIGTERM) fails the app fixture, which must still SIGKILL it and
// wait for its exit: the first test fails there as expected and notes the pid at teardown; the second then looks.
let hostPid = 0;
const noted = test.extend({
  seeded: async ({ seeded }, use) => {
    await use(seeded);
    hostPid = Number(readFileSync(join(seeded.root, "remote-terminal-main.pid"), "utf8"));
  },
});

test.describe.configure({ mode: "serial" });
test.afterAll(() => void (hostPid && isAlive(hostPid) && process.kill(hostPid, "SIGKILL")));
noted.use({ seedOptions: { remoteTerminalHost: "never-ready" } });

noted.fail("a remote terminal host that never gets ready fails the app fixture", async ({ app }) => void app);

base("after that teardown the host is no longer running", () => {
  expect(hostPid, "the first test did not run").toBeGreaterThan(0);
  expect(isAlive(hostPid)).toBe(false);
});
