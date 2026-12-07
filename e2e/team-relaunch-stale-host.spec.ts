// A running team across a relaunch whose PTY host script was rebuilt:
// the original agents and their pending approval stay alive.

import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test, expect, hostPidsForHome, PTY_HOST_SCRIPT } from "./fixtures";
import type { SeededEnv } from "./helpers/seed";
import {
  agentPreset,
  RELAUNCH_MINUTE_MS,
  RELAUNCH_REDELIVERY_MS as E2E_REDELIVERY_MS,
  readAssignments,
  relaunchEnv,
  ROUND_WAIT_MS,
  roundsIn,
  TEAM_AGENT_READY_TIMEOUT_MS,
  TEAM_STATE_DIR,
  teamLog,
  heldEntry,
  runningTeam,
  RELAUNCH_TEAM,
} from "./helpers/team";
import { trackLaunches } from "./helpers/relaunch";
import { firstTerminalShown } from "./helpers/terminal";
import { TEAM_RELAUNCH_TEST_TIMEOUT_MS } from "./timeouts";

const OLD_ROUND_LOG = heldEntry(1, "aya", "implementer", "Round 1: old round");

test.use(
  // An earlier session's round for the implementer, never typed: it is Aya's, so it is stale.
  runningTeam(RELAUNCH_TEAM, agentPreset("relaunch", "claude"), { [`${TEAM_STATE_DIR}/log.jsonl`]: OLD_ROUND_LOG }),
);

const { launch: launchTracked, quit } = trackLaunches();

async function launch(seeded: SeededEnv) {
  const started = await launchTracked(seeded);
  await firstTerminalShown(started.window);
  return started;
}

test.describe("an authenticated stale PTY host kept at boot", () => {
  const hostScript = PTY_HOST_SCRIPT;
  const built = readFileSync(hostScript);
  // A host started from other bytes than the ones the next app life finds is stale.
  test.afterEach(() => writeFileSync(hostScript, built));

  test("the agents retain their process IDs, roles and pending approval", async ({ seeded }) => {
    test.setTimeout(TEAM_RELAUNCH_TEST_TIMEOUT_MS);
    const env = relaunchEnv(seeded, RELAUNCH_MINUTE_MS, "0", E2E_REDELIVERY_MS);
    const read = teamLog(seeded.projectDir);
    const first = await launch(env);
    await expect.poll(() => read("tab-left"), { timeout: TEAM_AGENT_READY_TIMEOUT_MS }).toMatch(/FAIL .*implementer: shows an approval prompt/);
    await expect.poll(() => roundsIn(read("tab-left")).length, { timeout: ROUND_WAIT_MS }).toBeGreaterThan(0);
    const assignments = readAssignments(seeded.ayaHome);
    const paneIds = () => (JSON.parse(readFileSync(join(seeded.ayaHome, "pty-owner", "record.json"), "utf8")).panes as { id: string; pid: number }[])
      .map(({ id, pid }) => [id, pid]);
    const before = paneIds();
    const hostsBefore = hostPidsForHome(seeded.ayaHome);
    expect(hostsBefore.length).toBeGreaterThan(0);
    await quit(first.app);
    expect(hostPidsForHome(seeded.ayaHome), "the host outlives the app").toEqual(hostsBefore);
    const lastRound = Math.max(...roundsIn(read("tab-left")));

    appendFileSync(hostScript, "\n// rebuilt\n");
    const second = await launch(env);
    await expect.poll(() => second.window.evaluate(() => window.aya.ptyBuffer("tab-right"))).toContain("Do you want to proceed?");
    expect(hostPidsForHome(seeded.ayaHome)).toEqual(hostsBefore);
    expect(paneIds()).toEqual(before);

    expect(readAssignments(seeded.ayaHome)).toEqual(assignments);
    await expect.poll(() => Math.max(...roundsIn(read("tab-left"))), { timeout: ROUND_WAIT_MS }).toBeGreaterThan(lastRound);
    expect(read("tab-right")).not.toMatch(/old round|peer report from life 1/);
  });
});
