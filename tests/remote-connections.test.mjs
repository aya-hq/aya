import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { remoteClientId, saveRemoteConnection, listRemoteConnections, remoteConnection, forgetRemoteConnection, managedRemotePaths } from "../dist-electron/remote-connections.js";
import { runtimeServiceUnit, runtimeServiceName } from "../dist-electron/remote-runtime-cli.js";
import { runtimeInstallCommand } from "../dist-electron/remote-runtime-package.js";

test("saved hosts keep a stable client identity and survive concurrent updates", async t => {
  const home = await mkdtemp(join(tmpdir(), "aya-connections-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const ids = await Promise.all(Array.from({ length: 8 }, () => remoteClientId(home)));
  assert.equal(new Set(ids).size, 1);
  await Promise.all(["one", "two"].map(target => saveRemoteConnection({ sshTarget: target, label: target, mode: "existing" }, home)));
  assert.deepEqual(listRemoteConnections(home).map(c => c.sshTarget).sort(), ["one", "two"]);
  assert.equal((await stat(join(home, "remote-connections.json"))).mode & 0o777, 0o600);
  assert.doesNotMatch(await readFile(join(home, "remote-connections.json"), "utf8"), /password|token|privateKey/);
});

test("successful probes cannot downgrade managed routing; hiding a connection preserves saved-project routing", async t => {
  const home = await mkdtemp(join(tmpdir(), "aya-connections-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const c = { sshTarget: "box", label: "Box", mode: "managed", clientId: "a".repeat(16), build: "b".repeat(64) };
  await saveRemoteConnection(c, home);
  await saveRemoteConnection({ sshTarget: "box", label: "New label", mode: "existing", lastConnectedAt: "now" }, home);
  assert.equal(remoteConnection("box", home).mode, "managed");
  assert.equal(remoteConnection("box", home).label, "New label");
  await forgetRemoteConnection("box", home);
  assert.deepEqual(listRemoteConnections(home), []);
  assert.equal(remoteConnection("box", home).build, c.build);
  assert.match(managedRemotePaths(c).home, /\.aya\/r\/a{16}/);
  await assert.rejects(saveRemoteConnection({ ...c, sshTarget: "-oProxyCommand=bad" }, home), /ssh target/);
  assert.throws(() => managedRemotePaths({ ...c, build: "../../elsewhere" }), /Invalid managed/);
});

test("corrupt registries fail closed instead of deleting saved environments", async t => {
  const home = await mkdtemp(join(tmpdir(), "aya-connections-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  await writeFile(join(home, "remote-connections.json"), "broken");
  await assert.rejects(remoteClientId(home), /could not be read/);
  assert.equal(await readFile(join(home, "remote-connections.json"), "utf8"), "broken");
});

test("runtime service escapes systemd expansion and never kills its surviving PTY processes on service stop", () => {
  const home = "/home/with space/.aya/r/" + "a".repeat(16);
  const unit = runtimeServiceUnit(home, "/node%/$bin", "/some path/runtime.js");
  assert.match(unit, /KillMode=process/);
  assert.match(unit, /Restart=on-failure/);
  assert.match(unit, /node%%\/\$\$bin/);
  assert.match(unit, /"\/some path\/runtime.js" "serve" "--home"/);
  assert.equal(runtimeServiceName(home), "aya-remote-" + "a".repeat(16) + ".service");
  assert.throws(() => runtimeServiceName("/wrong"), /Invalid/);
  assert.throws(() => runtimeServiceUnit(home, "/node\nExecStart=bad"), /Invalid service/);
});

test("bootstrap validates generated identifiers and streams the archive instead of interpolating data", () => {
  const script = runtimeInstallCommand("a".repeat(64), "b".repeat(16));
  assert.match(script, /cat > "\$stage\/runtime.tar.gz"/);
  assert.match(script, /createHash\("sha256"\)/);
  assert.match(script, /mktemp -d/);
  assert.match(script, /trap .*rm -rf/);
  assert.doesNotMatch(script, /curl.*\|.*sh|sudo|StrictHostKeyChecking=no/);
  assert.throws(() => runtimeInstallCommand("$(attack)", "b".repeat(16)), /Invalid/);
});
