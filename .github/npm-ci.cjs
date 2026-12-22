// Install packages in CI. npm ci sometimes prints that it is done and never exits (seen since 2026-12-21), so
// one that passes the limit is stopped with everything it started and tried once more. An npm ci that fails is not retried.
const { spawn } = require("node:child_process");

const ATTEMPTS = 2;
// The slowest install seen took 24 s.
const LIMIT_MS = Number(process.argv[2]) || 3 * 60_000;

function install(attempt) {
  // Its own process group, so that stopping it also stops what it started.
  const npm = spawn("npm", ["ci"], { stdio: "inherit", detached: true });
  let stalled = false;
  const limit = setTimeout(() => {
    stalled = true;
    process.kill(-npm.pid, "SIGKILL");
  }, LIMIT_MS);
  npm.on("error", (err) => {
    clearTimeout(limit);
    console.error(`npm ci could not start: ${err.message}`);
    process.exitCode = 1;
  });
  npm.on("exit", (code) => {
    clearTimeout(limit);
    if (!stalled) {
      process.exitCode = code ?? 1;
      return;
    }
    const again = attempt < ATTEMPTS;
    console.log(`::warning::npm ci did not finish in ${LIMIT_MS / 1000} s and was stopped (attempt ${attempt} of ${ATTEMPTS})${again ? "; trying again" : ""}`);
    if (again) install(attempt + 1);
    else process.exitCode = 1;
  });
}

install(1);
