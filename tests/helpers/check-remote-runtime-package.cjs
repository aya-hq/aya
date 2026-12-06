// Standalone package smoke test, also runnable in a Linux container without Electron/npm install.
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const exec = promisify(execFile);
async function main() {
  const [archive, testRoot] = process.argv.slice(2);
  if (!archive || !testRoot) throw Error("Pass an Aya runtime .tar.gz and the repository tests directory.");
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "aya-package-check-"));
  try {
    await exec("tar", ["-xzf", archive, "-C", root]);
    await exec(process.execPath, [path.join(root, "scripts", "setup-remote-runtime.cjs")], { cwd: root, timeout: 180000, maxBuffer: 1024 * 1024 });
    for (const relative of ["remote-runtime.test.mjs", "remote-profiles.test.mjs", "helpers/remote-runtime.cjs"]) {
      await fs.mkdir(path.dirname(path.join(root, "tests", relative)), { recursive: true });
      await fs.copyFile(path.join(testRoot, relative), path.join(root, "tests", relative));
    }
    const result = await exec(process.execPath, ["--test", "tests/remote-runtime.test.mjs", "tests/remote-profiles.test.mjs"], { cwd: root, timeout: 120000, maxBuffer: 1024 * 1024 });
    process.stdout.write(result.stdout);
    process.stderr.write(result.stderr);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
}
main().catch(error => { process.stderr.write((error.stderr || error.stack || String(error)) + "\n"); process.exitCode = 1; });
