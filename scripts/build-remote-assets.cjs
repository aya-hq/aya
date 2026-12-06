// Ship the small native owner's build inputs with the desktop app, for Linux SSH hosts.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { readPtyPaneLimit } = require("./read-pty-pane-limit.cjs");
const root = path.resolve(__dirname, "..");
const out = path.join(root, "dist-electron", "remote-runtime-assets");
fs.rmSync(out, { recursive: true, force: true });
for (const relative of ["electron/native/pty-owner", "electron/pty-pane-limits.ts", "scripts/build-pty-owner.cjs", "scripts/read-pty-pane-limit.cjs", "scripts/pty-owner-build-id.cjs", "scripts/setup-remote-runtime.cjs"]) {
  const destination = path.join(out, relative);
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.cpSync(path.join(root, relative), destination, { recursive: true });
}
// Validate with the desktop build's TS parser, then ship a hash-bound value.
// The SSH host needs neither TypeScript nor the desktop's dev dependencies.
const source = fs.readFileSync(path.join(root, "electron/pty-pane-limits.ts"), "utf8");
const limit = readPtyPaneLimit(source);
const sourceHash = crypto.createHash("sha256").update(source).digest("hex");
fs.writeFileSync(path.join(out, "scripts/read-pty-pane-limit.cjs"), `const {createHash}=require("node:crypto");\nmodule.exports.readPtyPaneLimit=source=>{if(createHash("sha256").update(source).digest("hex")!==${JSON.stringify(sourceHash)})throw Error("Shared PTY pane limit source changed after packaging");return ${limit};};\n`);
