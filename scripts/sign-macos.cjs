const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { signAsync } = require("@electron/osx-sign");
function ownerOptions(file, fallback) {
  return path.basename(file) === "aya-pty-owner"
    ? { ...fallback, hardenedRuntime: true, entitlements: path.resolve(__dirname, "../build/entitlements.pty-owner.mac.plist") }
    : fallback;
}
const OWNER_IN_APP = "Contents/Resources/app.asar.unpacked/dist-electron/aya-pty-owner";
// The signed owner of the previous release. An updated Aya adopts the running owner only when its file hash equals the
// new owner file's, and every signature carries a fresh timestamp: identical code signed again never matches.
exports.PINNED_OWNER = path.resolve(__dirname, "../build/pty-owner-pinned/aya-pty-owner-darwin-arm64");

exports.signature = (file, run = spawnSync) => {
  const result = run("codesign", ["--display", "--verbose=4", file], { encoding: "utf8" });
  const text = `${result.stderr ?? ""}\n${result.stdout ?? ""}`;
  const cdHash = /^CDHash=([0-9a-f]{40})$/m.exec(text)?.[1];
  const team = /^TeamIdentifier=([A-Z0-9]{10})$/m.exec(text)?.[1] ?? null;
  return result.status === 0 && cdHash ? { cdHash, team } : null;
};

/** A signed arm64 Mach-O's bytes before its signature, without the two fields a newer linker changes in the same code:
 * the UUID and the versions of the build tools. Null for anything else. */
exports.linkedCode = (file) => {
  const data = fs.readFileSync(file);
  if (data.length < 32 || data.readUInt32LE(0) !== 0xfeedfacf) return null;
  let end = null;
  for (let i = 0, at = 32; i < data.readUInt32LE(16); i++) {
    const command = data.readUInt32LE(at), size = data.readUInt32LE(at + 4);
    if (command === 0x1b) data.fill(0, at + 8, at + 24); // LC_UUID
    if (command === 0x32) for (let tool = 0; tool < data.readUInt32LE(at + 20); tool++) data.writeUInt32LE(0, at + 28 + tool * 8); // LC_BUILD_VERSION
    if (command === 0x1d) end = data.readUInt32LE(at + 8); // LC_CODE_SIGNATURE
    at += size;
  }
  return end === null ? null : data.subarray(0, end);
};

/** What a signature says besides the hashes of the code itself: identifier, flags, entitlements, authority and team. */
const signedAs = (file, run) => {
  const result = run("codesign", ["--display", "--verbose=6", file], { encoding: "utf8" });
  return `${result.stderr ?? ""}\n${result.stdout ?? ""}`.split("\n")
    .filter((line) => line && !/^(Executable=|CandidateCDHash|CMSDigest=|CDHash=|Timestamp=|Signed Time=|Signature size=)/.test(line) && !/^\s+\d+=/.test(line)).join("\n");
};

const sameOwner = (pinned, owner, run) => {
  const code = exports.linkedCode(pinned), fresh = exports.linkedCode(owner);
  return !!code && !!fresh && code.equals(fresh) && signedAs(pinned, run) === signedAs(owner, run);
};

/** After a normal signing pass: the pinned owner replaces the fresh one only when both are the same but for the linker's
 * version and UUID (code pages, entitlements, flags, identifier and team). Returns whether the app must be signed again around it. */
exports.pinOwner = (app, { pinned = exports.PINNED_OWNER, identity, run = spawnSync, log = console.log } = {}) => {
  const owner = path.join(app, OWNER_IN_APP);
  if (!fs.existsSync(owner) || identity === "-") return false;
  const signed = exports.signature(owner, run);
  if (!signed) throw new Error(`Cannot read the code directory of ${owner}`);
  // An ad-hoc or unsigned local package neither uses nor replaces the release pin.
  if (!signed.team) return false;
  const fresh = signed.cdHash;
  if (fs.existsSync(pinned)) {
    const verified = run("codesign", ["--verify", "--strict", pinned], { encoding: "utf8" }).status === 0;
    if (verified && (exports.signature(pinned, run)?.cdHash === fresh || sameOwner(pinned, owner, run))) {
      fs.copyFileSync(pinned, owner);
      fs.chmodSync(owner, 0o755);
      log(`  • kept the previous release's signed aya-pty-owner (code directory ${fresh}): running terminals move to this update`);
      return true;
    }
  }
  fs.mkdirSync(path.dirname(pinned), { recursive: true });
  fs.copyFileSync(owner, pinned);
  log(`  • aya-pty-owner changed (code directory ${fresh}): an update to this build restarts terminals. Commit ${path.relative(process.cwd(), pinned)}.`);
  return false;
};

exports.default = async function sign(options) {
  const previous = options.optionsForFile;
  const signOptions = { ...options, optionsForFile: (file) => ownerOptions(file, previous?.(file) || {}) };
  await signAsync(signOptions);
  if (exports.pinOwner(options.app, { identity: options.identity })) {
    // osx-sign walks absolute paths, while electron-builder may hand over a relative app path.
    const owner = path.resolve(options.app, OWNER_IN_APP);
    // One function: @electron/osx-sign 1.3.3 drops an `ignore` given as an array.
    const before = options.ignore ? [options.ignore].flat() : [];
    const ignore = (file) => path.resolve(file) === owner ||
      before.some((rule) => (typeof rule === "function" ? rule(file) : new RegExp(rule).test(file)));
    await signAsync({ ...signOptions, ignore });
    if (!fs.readFileSync(owner).equals(fs.readFileSync(exports.PINNED_OWNER))) throw new Error("Signing changed the pinned aya-pty-owner");
  }
  exports.verifyStagedApp(options.app);
};
exports.signStagedAdHoc = (app) => exports.default({ app, identity: "-", identityValidation: false,
  platform: "darwin", preAutoEntitlements: false, preEmbedProvisioningProfile: false,
  optionsForFile: () => ({ hardenedRuntime: true, timestamp: "none", entitlements: path.resolve(__dirname, "../build/entitlements.mac.plist") }) });

exports.verifyStagedApp = (app, run = spawnSync) => {
  const result = run("codesign", ["--verify", "--deep", "--strict", app], { encoding: "utf8" });
  if (result.error || result.status !== 0) {
    throw new Error(`codesign verification failed for ${app}: ${result.stderr || result.stdout || result.error || `exit ${result.status}`}`);
  }
};
