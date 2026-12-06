import { test } from "node:test";
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { createProjectCatalog } from "../dist-electron/remote-project-catalog.js";

test("windows share a refresh, an offline host retains results, and forgotten hosts disappear", async t => {
  let calls = 0;
  let now = 0;
  t.mock.method(Date, "now", () => now);
  const projects = [{ name: "Library", directory: "/src/library" }, { name: "Another host", remote: {} }];
  const catalog = createProjectCatalog(async () => {
    if (++calls === 2) throw Error("offline");
    return { host: { id: "host" }, projects };
  });
  const targets = new Map([["dev", "Development"]]);
  assert.equal(catalog(targets)[0].status, "refreshing");
  catalog(targets);
  await setImmediate();
  assert.equal(calls, 1);
  assert.deepEqual(catalog(targets)[0].projects, projects.slice(0, 1));
  now += 300_001;
  assert.equal(catalog(targets)[0].status, "refreshing");
  await setImmediate();
  assert.equal(catalog(targets)[0].status, "unavailable");
  assert.deepEqual(catalog(targets)[0].projects, projects.slice(0, 1));
  assert.deepEqual(catalog(new Map()), []);
});
