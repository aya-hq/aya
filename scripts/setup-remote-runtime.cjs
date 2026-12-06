// Runs in the uploaded staging package on the host. Never downloads or runs an installer shell script.
const fs = require("node:fs/promises");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const exec = promisify(execFile);
async function main() {
  if (process.platform !== "linux") throw Error("Managed Aya Remote requires Linux.");
  if (![24, 26].includes(Number(process.versions.node.split(".")[0]))) throw Error("Install Node.js 24 or 26 on the host, then retry.");
  await exec("cc", ["--version"], { timeout: 5000 }).catch(() => { throw Error("Install a C compiler (for example build-essential) on the host, then retry."); });
  const candidates = [path.resolve(path.dirname(process.execPath), "../include/node"), "/usr/include/node", "/usr/local/include/node"];
  let headers;
  for (const candidate of candidates) {
    try { await fs.access(path.join(candidate, "node_api.h")); headers = candidate; break; } catch {}
  }
  const root = path.resolve(__dirname, "..");
  const temporary = path.join(root, ".node-headers");
  try {
    if (!headers) {
      const version = process.version;
      const name = `node-${version}-headers.tar.gz`;
      const base = `https://nodejs.org/dist/${version}/`;
      const options = { signal: AbortSignal.timeout(30000), redirect: "error" };
      const [sums, archive] = await Promise.all([fetch(base + "SHASUMS256.txt", options), fetch(base + name, options)]);
      if (!sums.ok || !archive.ok) throw Error("Node headers are unavailable. Install matching Node development headers on the host and retry.");
      const checksum = (await sums.text()).split("\n").map(line => line.trim().split(/\s+/)).find(row => row[1] === name)?.[0];
      const data = Buffer.from(await archive.arrayBuffer());
      if (data.length > 20 * 1024 * 1024 || !checksum || createHash("sha256").update(data).digest("hex") !== checksum) throw Error("Node header checksum verification failed.");
      await fs.mkdir(temporary, { mode: 0o700 });
      const file = path.join(temporary, name);
      await fs.writeFile(file, data, { mode: 0o600 });
      await exec("tar", ["-xzf", file, "-C", temporary], { timeout: 10000 });
      headers = path.join(temporary, `node-${version}`, "include", "node");
    }
    await exec(process.execPath, [path.join(__dirname, "build-pty-owner.cjs")], {
      cwd: root, timeout: 120000, maxBuffer: 1024 * 1024,
      env: { ...process.env, AYA_NODE_HEADERS: headers, AYA_OWNER_BUILD_DIR: path.join(root, "dist-electron") },
    });
  } finally { await fs.rm(temporary, { recursive: true, force: true }); }
}
main().catch(error => { process.stderr.write(error.message + "\n"); process.exitCode = 1; });
