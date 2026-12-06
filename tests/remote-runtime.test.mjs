import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, fork } from "node:child_process";
import { once } from "node:events";
import * as net from "node:net";
import { mkdtemp, mkdir, writeFile, readFile, rm, chmod } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const localHome = await mkdtemp(join(tmpdir(), "aya-runtime-client-"));
process.env.AYA_HOME = localHome;
const { RemoteTerminalClient } = await import("../dist-electron/remote-client.js");
const { exportRemoteProfile } = await import("../dist-electron/remote-profiles.js");
test.after(() => rm(localHome, { recursive: true, force: true }));

async function waitFor(predicate, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await predicate()) return; await new Promise(r => setTimeout(r, 30)); }
  throw Error("Remote runtime condition timed out");
}
async function rpc(socketPath, message) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection(socketPath);
    let buffer = "";
    const timer = setTimeout(() => { socket.destroy(); reject(Error("RPC timeout")); }, 10000);
    socket.setEncoding("utf8");
    socket.on("error", reject);
    socket.on("close", () => clearTimeout(timer));
    socket.on("data", data => {
      buffer += data;
      while (buffer.includes("\n")) {
        const i = buffer.indexOf("\n"), value = JSON.parse(buffer.slice(0, i)); buffer = buffer.slice(i + 1);
        if (value.type === "snapshot") socket.write(JSON.stringify({ ...message, id: "request" }) + "\n");
        if (value.id === "request") { socket.destroy(); value.type === "error" ? reject(Error(value.message)) : resolve(value); return; }
      }
    });
  });
}

test("headless runtime keeps its real PTY across bridge loss and graceful runtime replacement, with scoped config", { timeout: 90000 }, async t => {
  const root = await mkdtemp(join(tmpdir(), "aya-rt-"));
  const home = join(root, "host");
  const userHome = join(root, "user");
  const project = join(root, "project");
  const source = join(root, "source");
  const bin = join(root, "bin");
  for (const dir of [home, userHome, project, source, bin]) await mkdir(dir);
  const launches = join(root, "launches");
  const trigger = join(root, "trigger");
  const shell = join(bin, "shell");
  await writeFile(shell, '#!/bin/sh\nwhile [ "$1" != "-c" ] && [ "$#" -gt 0 ]; do shift; done\nexec /bin/sh "$@"\n');
  await chmod(shell, 0o700);
  await writeFile(join(bin, "claude"), `#!/bin/sh\nprintf '%s|%s\\n' "$$" "$CLAUDE_CONFIG_DIR" >> '${launches}'\nprintf 'REMOTE-READY\\n'\n(while [ ! -e '${trigger}' ]; do sleep 0.05; done; printf 'OFFLINE-WORK-DONE\\n') &\nexec cat\n`);
  await chmod(join(bin, "claude"), 0o700);
  await mkdir(join(userHome, ".claude"));
  await writeFile(join(userHome, ".claude", "settings.json"), '{"model":"host-default"}');
  await writeFile(join(source, "settings.json"), '{"model":"local-first"}');
  const preset = { id: "local-claude", name: "My Claude", icon: "*", color: "", agent: "claude", command: "claude", configDir: source };
  let child;
  const clients = [];
  let stderr = "";
  const start = async () => {
    const next = fork(resolve("tests/helpers/remote-runtime.cjs"), [], { execArgv: [], env: { ...process.env, AYA_HOME: home, HOME: userHome, SHELL: shell, PATH: `${bin}:${process.env.PATH}`, AYA_DEV: "", AYA_REMOTE_SOCKET: "" }, stdio: ["ignore", "ignore", "pipe", "ipc"] });
    child = next;
    next.stderr.on("data", data => { stderr += data; });
    await Promise.race([once(next, "message").then(([m]) => { assert.equal(m.ready, true, stderr); }), once(next, "exit").then(([code]) => { throw Error(`Runtime exited (${code}): ${stderr}`); })]);
  };
  const client = () => {
    const bridge = spawn(resolve("bin/aya"), ["remote", "--stdio"], { env: { ...process.env, AYA_HOME: home, AYA_REMOTE_SOCKET: join(home, "aya-remote.sock") }, stdio: ["pipe", "pipe", "pipe"] });
    const connection = new RemoteTerminalClient(bridge);
    connection.on("error", () => {});
    clients.push(connection);
    return { connection, bridge };
  };
  t.after(async () => {
    for (const c of clients) c.destroy();
    if (child && child.exitCode === null) { child.send("shutdown"); await once(child, "exit"); }
    await rm(root, { recursive: true, force: true });
  });
  await start();
  const socket = join(home, "aya-remote.sock");
  const b = await exportRemoteProfile(preset, userHome);
  const sync = await rpc(socket, { type: "profile:sync", profiles: [b] });
  const projectReply = await rpc(socket, { type: "project:create", name: "Work", directory: project });
  const first = client();
  const output = [];
  first.connection.on("output", e => output.push(e));
  assert.notEqual(projectReply.project.slug, project);
  await first.connection.spawnTerminal(project, sync.presets[0].id, 80, 24, "persistent-agent");
  await first.connection.attach("persistent-agent", 0);
  await waitFor(async () => { try { return (await readFile(launches, "utf8")).includes("|"); } catch { return false; } });
  const [pidText, configDir] = (await readFile(launches, "utf8")).trim().split("|");
  const pid = Number(pidText);
  assert.equal(JSON.parse(await readFile(join(configDir, "settings.json"), "utf8")).model, "local-first");
  assert.ok(configDir.startsWith(home));
  assert.notEqual(configDir, join(userHome, ".claude"));
  first.bridge.kill("SIGKILL");
  await once(first.bridge, "exit");
  assert.doesNotThrow(() => process.kill(pid, 0));
  await writeFile(trigger, "go");
  await new Promise(r => setTimeout(r, 200));
  const recovered = once(child, "message");
  child.send("crash");
  assert.equal((await recovered)[0].ready, true, stderr);
  assert.doesNotThrow(() => process.kill(pid, 0), "worker recovery kept the agent's original PID");
  const oldRuntime = child;
  oldRuntime.send("stop");
  assert.deepEqual(await once(oldRuntime, "exit"), [0, null], stderr);
  assert.doesNotThrow(() => process.kill(pid, 0));
  await start();
  const second = client();
  const replay = [];
  second.connection.on("output", e => replay.push(e.data));
  await second.connection.attach("persistent-agent", 0);
  await waitFor(() => replay.join("").includes("OFFLINE-WORK-DONE"));
  await second.connection.write("persistent-agent", "AFTER-RECONNECT\n");
  await waitFor(() => replay.join("").includes("AFTER-RECONNECT"));
  assert.doesNotThrow(() => process.kill(pid, 0));
  assert.equal((await readFile(launches, "utf8")).trim().split("\n").length, 1, "reattach did not spawn another agent");
  await writeFile(join(source, "settings.json"), '{"model":"local-second"}');
  const next = await exportRemoteProfile(preset, userHome);
  await rpc(socket, { type: "profile:sync", profiles: [next] });
  assert.equal(JSON.parse(await readFile(join(configDir, "settings.json"), "utf8")).model, "local-first");
  assert.equal(await readFile(join(userHome, ".claude", "settings.json"), "utf8"), '{"model":"host-default"}');
  await second.connection.exit("persistent-agent");
  await waitFor(() => { try { process.kill(pid, 0); return false; } catch { return true; } });
});
