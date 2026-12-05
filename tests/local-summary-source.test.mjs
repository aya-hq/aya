// The Swift summary helper is generated from a template; its length cap must be
// the main process's SUMMARY_TEXT_MAX_CHARS, not a second literal.

import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { SUMMARY_TEXT_MAX_CHARS } from "../dist-electron/local-summary-errors.js";

const require = createRequire(import.meta.url);
const { renderLocalSummarySource } = require("../scripts/local-summary-source.cjs");
const templatePath = new URL("../electron/native/aya-local-summary.swift.in", import.meta.url);
const builtPath = new URL("../dist-electron/aya-local-summary.swift", import.meta.url);
const template = readFileSync(templatePath, "utf8");

test("the rendered helper caps, trims and prompts with the main-process limit", () => {
  const source = renderLocalSummarySource(template, 123);
  assert.match(source, /^let summaryMaxChars = 123$/m);
  assert.match(source, /cleaned\.count <= summaryMaxChars\b/);
  assert.match(source, /cleaned\.prefix\(summaryMaxChars - 3\)/);
  assert.match(source, /Keep summary under \\\(summaryMaxChars\) characters/);
  assert.doesNotMatch(source, /@SUMMARY_MAX_CHARS@/);
});

test("the template holds no other length literal", () => {
  assert.doesNotMatch(template, /\b1[0-9]{2}\b/);
});

test("rendering refuses a template without the placeholder", () => {
  assert.throws(() => renderLocalSummarySource("let x = 1\n", 160), /@SUMMARY_MAX_CHARS@/);
});

test("the built helper source is the template rendered with SUMMARY_TEXT_MAX_CHARS", {
  skip: !existsSync(builtPath) && "helper source is built on macOS only",
}, () => {
  assert.equal(
    readFileSync(builtPath, "utf8"),
    renderLocalSummarySource(template, SUMMARY_TEXT_MAX_CHARS),
  );
});

// A failed Swift step lets the build go on, so the earlier summary helper must go; a failed clang++
// stops the build, so nothing gets packaged and the earlier helpers stay for `npm run dev`.
for (const [failing, kept] of [["swiftc", ["macos-window-hack.node"]], ["clang++", ["macos-window-hack.node", "aya-local-summary"]]]) test(`a ${failing} that fails keeps only ${kept.join(" and ")} from an earlier build`, { skip: process.platform !== "darwin" }, () => {
  const root = mkdtempSync(join(tmpdir(), "aya-helper-build-"));
  try {
    for (const dir of ["scripts", "electron/native", "dist-electron", "bin"]) mkdirSync(join(root, dir), { recursive: true });
    for (const file of ["scripts/build-macos-window-hack.cjs", "scripts/local-summary-source.cjs", "electron/native/aya-local-summary.swift.in", "dist-electron/local-summary-errors.js"]) {
      cpSync(new URL(`../${file}`, import.meta.url), join(root, file));
    }
    for (const tool of ["clang++", "swiftc"]) writeFileSync(join(root, "bin", tool), `#!/bin/sh\nexit ${tool === failing ? 1 : 0}\n`, { mode: 0o755 });
    for (const helper of ["macos-window-hack.node", "aya-local-summary"]) writeFileSync(join(root, "dist-electron", helper), "earlier build");
    const run = spawnSync(process.execPath, [join(root, "scripts/build-macos-window-hack.cjs")],
      { env: { ...process.env, PATH: `${join(root, "bin")}:${process.env.PATH}` }, encoding: "utf8" });
    assert.equal(run.status === 0, failing === "swiftc", run.stderr);
    assert.deepEqual(["macos-window-hack.node", "aya-local-summary"].filter(helper => existsSync(join(root, "dist-electron", helper))), kept);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
