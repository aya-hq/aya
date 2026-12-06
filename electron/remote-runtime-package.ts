import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { runSsh, sshFailure, requireSshTarget } from "./ssh";
import { remoteClientId, saveRemoteConnection } from "./remote-connections";
import type { RemoteRuntimeInstallResult } from "../shared/ipc-types";

const exec = promisify(execFile);
let packageFlight: Promise<{ data: Buffer; build: string }> | undefined;

// Electron can read files in app.asar, but fs.cp cannot traverse its virtual directories.
async function copyPackageTree(source: string, destination: string, include: (file: string) => boolean = () => true): Promise<void> {
  await fs.mkdir(destination, { recursive: true });
  for (const entry of await fs.readdir(source, { withFileTypes: true })) {
    const file = path.join(source, entry.name);
    if (!include(file)) continue;
    const target = path.join(destination, entry.name);
    if (entry.isDirectory()) await copyPackageTree(file, target, include);
    else await fs.writeFile(target, await fs.readFile(file));
  }
}

async function buildPackage(): Promise<{ data: Buffer; build: string }> {
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "aya-ssh-package-"));
  const stage = path.join(temporary, "package");
  try {
    await fs.mkdir(stage);
    await copyPackageTree(path.join(__dirname, "remote-runtime-assets"), stage);
    await copyPackageTree(__dirname, path.join(stage, "dist-electron"),
      source => !source.includes(`${path.sep}remote-runtime-assets`) && !/\.(?:node|tsbuildinfo|map)$/.test(source) && !source.endsWith(".d.ts") && !source.endsWith("aya-pty-owner"));
    await copyPackageTree(path.join(__dirname, "..", "shared"), path.join(stage, "shared"), source => !source.endsWith(".ts"));
    await fs.mkdir(path.join(stage, "bin"));
    await fs.copyFile(path.join(__dirname, "..", "bin", "aya"), path.join(stage, "bin", "aya"));
    await fs.chmod(path.join(stage, "bin", "aya"), 0o700);
    const version = (require("../package.json") as { version: string }).version;
    await fs.writeFile(path.join(stage, "package.json"), JSON.stringify({ name: "aya-remote-runtime", version, private: true, type: "commonjs" }));
    for (const name of ["@xterm/headless", "smol-toml"]) {
      const entry = require.resolve(name);
      let root = path.dirname(entry);
      while (path.dirname(root) !== root) {
        try { if ((JSON.parse(await fs.readFile(path.join(root, "package.json"), "utf8")) as { name: string }).name === name) break; }
        catch { /* walk to the package root */ }
        root = path.dirname(root);
      }
      await copyPackageTree(root, path.join(stage, "node_modules", name), source => !/\.(?:map|ts)$/.test(source));
    }
    const archive = path.join(temporary, "runtime.tar.gz");
    await exec("tar", [...(process.platform === "darwin" ? ["--no-xattrs", "--no-mac-metadata"] : []), "-czf", archive, "-C", stage, "."], { timeout: 30000, env: { ...process.env, COPYFILE_DISABLE: "1" } });
    const data = await fs.readFile(archive);
    if (data.length > 20 * 1024 * 1024) throw new Error("Aya runtime package exceeds 20 MiB.");
    return { data, build: createHash("sha256").update(data).digest("hex") };
  } finally { await fs.rm(temporary, { recursive: true, force: true }); }
}

export async function runtimePackage(): Promise<{ data: Buffer; build: string }> {
  return packageFlight ??= buildPackage().catch(error => { packageFlight = undefined; throw error; });
}

/** All substituted values are generated hex IDs; tar bytes are sent on stdin, never in shell arguments. */
export function runtimeInstallCommand(build: string, clientId: string): string {
  if (!/^[a-f0-9]{64}$/.test(build) || !/^[a-f0-9]{16}$/.test(clientId)) throw new Error("Invalid runtime package identity.");
  return `set -eu
umask 077
command -v node >/dev/null || { echo 'Install Node.js 24 or 26 on the host, then retry.' >&2; exit 1; }
root="$HOME/.aya/remote-runtime"
mkdir -p "$root"
stage=$(mktemp -d "$root/.install-XXXXXXXX")
trap 'rm -rf "$stage"' EXIT HUP INT TERM
cat > "$stage/runtime.tar.gz"
node -e 'const fs=require("node:fs"),c=require("node:crypto"); if(c.createHash("sha256").update(fs.readFileSync(process.argv[1])).digest("hex")!==process.argv[2])process.exit(1)' "$stage/runtime.tar.gz" '${build}'
if [ ! -f "$root/${build}/dist-electron/pty-owner-build.json" ]; then
  tar -xzf "$stage/runtime.tar.gz" -C "$stage"
  rm "$stage/runtime.tar.gz"
  node "$stage/scripts/setup-remote-runtime.cjs"
  if [ -e "$root/${build}" ]; then echo 'Another runtime installation is in progress. Retry.' >&2; exit 1; fi
  mv "$stage" "$root/${build}"
fi
node "$root/${build}/dist-electron/remote-runtime-cli.js" install --home "$HOME/.aya/r/${clientId}"`;
}

export async function installRemoteRuntime(sshTarget: string): Promise<RemoteRuntimeInstallResult> {
  const target = requireSshTarget(sshTarget);
  const [clientId, bundle] = await Promise.all([remoteClientId(), runtimePackage()]);
  const result = await runSsh(target, [runtimeInstallCommand(bundle.build, clientId)], { input: bundle.data, deadlineMs: 240000, maxOutputBytes: 256 * 1024, failOnOutputLimit: true });
  const failure = sshFailure(result, target, 240000);
  if (failure || result.code !== 0) throw new Error(failure ?? result.stderr.trim().slice(-2000) ?? "Remote runtime installation failed.");
  const last = result.stdout.trim().split("\n").at(-1);
  const response = JSON.parse(last ?? "null") as { ok?: boolean; message?: string } | null;
  if (!response?.ok || typeof response.message !== "string") throw new Error("Remote runtime did not confirm installation.");
  const connection = { sshTarget: target, label: target, mode: "managed" as const, clientId, build: bundle.build, lastConnectedAt: new Date().toISOString() };
  await saveRemoteConnection(connection);
  return { connection, message: response.message };
}
