// aya present / aya artifact against a stub control socket: the JSON the app receives.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync, realpathSync } from "node:fs";
import * as net from "node:net";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { startControlServerOn, CONTROL_REQUEST_MAX_SIZE_BYTES, ARTIFACT_REQUEST_MAX_SIZE_BYTES } from "../dist-electron/control.js";
import { TuiArtifactStore } from "../dist-electron/tui-artifacts.js";

const cli = resolve("bin/aya");

async function run(args, stdin = "", files = {}) {
  const dir = mkdtempSync(join(tmpdir(), "aya-present-"));
  for (const [name, content] of Object.entries(files)) writeFileSync(join(dir, name), content);
  const socket = join(dir, "aya.sock");
  let request = null;
  const server = net.createServer((conn) => {
    let buffer = "";
    conn.setEncoding("utf8");
    conn.on("data", (chunk) => {
      buffer += chunk;
      const newline = buffer.indexOf("\n");
      if (newline === -1) return;
      request = JSON.parse(buffer.slice(0, newline));
      conn.end(`${JSON.stringify({ ok: true, output: "created artifact x\n" })}\n`);
    });
  });
  await new Promise((done) => server.listen(socket, done));
  try {
    const result = await new Promise((done, fail) => {
      const child = spawn(cli, args, { env: { ...process.env, AYA_SOCKET: socket, AYA_PROJECT_SLUG: "" }, cwd: dir, stdio: ["pipe", "pipe", "pipe"] });
      let err = "";
      child.stderr.on("data", (d) => (err += d));
      child.on("error", fail);
      child.on("close", (status) => done({ status, err }));
      child.stdin.end(stdin);
    });
    return { ...result, request, dir: realpathSync(dir) };
  } finally {
    await new Promise((done) => server.close(done));
    rmSync(dir, { recursive: true, force: true });
  }
}

test("present --html - reads stdin and opens by default", async () => {
  const { status, request, dir } = await run(["present", "--title", "Plan", "--html", "-"], "<h1>hi</h1>");
  assert.equal(status, 0);
  assert.equal(request.type, "artifact-present");
  assert.deepEqual(request.input, { kind: "html", title: "Plan", html: "<h1>hi</h1>", workspaceDir: dir });
  assert.equal(request.open, true);
});

test("present HTML preserves its base directory and explicit media declarations", async () => {
  const { status, request, dir } = await run(["present", "--title", "Video", "--html", "report.html", "--asset", "clip.webm", "--asset", "clip.mp4"], "", { "report.html": "<video controls></video>" });
  assert.equal(status, 0);
  assert.deepEqual(request.input, { kind: "html", title: "Video", html: "<video controls></video>", workspaceDir: dir, htmlBaseDir: dir, assets: ["clip.webm", "clip.mp4"] });
});

test("present --table reads JSON, --id updates, --no-open stores", async () => {
  const { status, request } = await run(["present", "--title", "T", "--table", "-", "--id", "abc", "--no-open"], JSON.stringify({ columns: ["a"], rows: [["1"]] }));
  assert.equal(status, 0);
  assert.deepEqual(request.input, { kind: "table", title: "T", columns: ["a"], rows: [["1"]], artifactId: "abc" });
  assert.equal(request.open, false);
});

test("present --image sends an absolute path; --metric sends value and description", async () => {
  const image = await run(["present", "--title", "I", "--image", "pic.png"]);
  assert.match(image.request.input.imagePath, /^\/.*pic\.png$/);
  const metric = await run(["present", "--title", "M", "--metric", "42", "--description", "users"]);
  assert.deepEqual(metric.request.input, { kind: "metric", title: "M", value: "42", description: "users" });
});

test("present refuses a missing kind, a missing title and mixed kinds without contacting Aya", async () => {
  for (const args of [["present", "--title", "x"], ["present", "--metric", "1"], ["present", "--title", "x", "--metric", "1", "--image", "a.png"], ["present", "--title", "x", "--bogus"]]) {
    const { status, request, err } = await run(args);
    assert.notEqual(status, 0, args.join(" "));
    assert.equal(request, null);
    assert.match(err, /aya:/);
  }
});

test("artifact list and open", async () => {
  const list = (await run(["artifact", "list", "--json"])).request;
  assert.equal(list.type, "artifact-list");
  assert.equal(list.json, true);
  const open = await run(["artifact", "open", "abc"]);
  assert.equal(open.request.type, "artifact-open");
  assert.equal(open.request.artifactId, "abc");
  assert.notEqual((await run(["artifact", "bogus"])).status, 0);
});

/** bin/aya against the real control server and artifact store. */
async function withAya(body) {
  const dir = mkdtempSync(join(tmpdir(), "aya-present-real-"));
  const socket = join(dir, "aya.sock"), store = new TuiArtifactStore();
  const stop = startControlServerOn(socket, { getWindow: () => null, openProject: () => {}, tuiArtifacts: { store, show: () => {} } });
  const aya = (args, stdin = "") => new Promise((done, fail) => {
    const child = spawn(cli, args, { env: { ...process.env, AYA_SOCKET: socket, AYA_PROJECT_SLUG: "", AYA_TERMINAL_ID: "" }, cwd: dir, stdio: ["pipe", "pipe", "pipe"] });
    let out = "", err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.stdin.on("error", () => {}); // the CLI stops reading at the limit
    child.on("error", fail);
    child.on("close", (status) => done({ status, out, err }));
    child.stdin.end(stdin);
  });
  const file = (name, content) => { writeFileSync(join(dir, name), content); return name; };
  try { await body({ aya, file, store, socket }); } finally { stop(); rmSync(dir, { recursive: true, force: true }); }
}
const HTML_LIMIT = 2 * 1024 * 1024;
/** A page of exactly `bytes`, filled with `fill`. */
const page = (bytes, fill) => "<p>" + fill.repeat(bytes - 3);
const table = (cell, rows = 200) => ({ columns: Array(12).fill("c"), rows: Array.from({ length: rows }, () => Array(12).fill(cell)) });

test("HTML of exactly 2 MiB is stored from a file, from stdin and as an update, however much JSON escaping adds", async () => {
  await withAya(async ({ aya, file, store }) => {
    // A quote is 2 bytes on the wire, a control character 6: the largest request a legal page makes.
    const quotes = page(HTML_LIMIT, '"'), controls = page(HTML_LIMIT, "\u0001");
    const created = await aya(["present", "--title", "P", "--html", file("p.html", quotes)]);
    assert.equal(created.err, "");
    const id = /artifact (\S+) /.exec(created.out)[1];
    assert.ok(store.get(id).artifact.html === quotes);
    const updated = await aya(["present", "--title", "P", "--html", "-", "--id", id], controls);
    assert.equal(updated.err, "");
    assert.match(updated.out, /updated artifact .* \(r2\)/);
    assert.ok(store.get(id).artifact.html === controls);
  });
});

test("HTML one byte over 2 MiB is refused with the limit, from a file and from stdin", async () => {
  await withAya(async ({ aya, file, store }) => {
    const over = page(HTML_LIMIT + 1, "x");
    for (const [source, stdin] of [[file("p.html", over), ""], ["-", over]]) {
      const { status, err } = await aya(["present", "--title", "P", "--html", source], stdin);
      assert.equal(status, 1);
      assert.equal(err, "aya: --html is over the 2 MiB limit\n");
    }
    assert.equal(store.list().length, 0);
  });
});

test("the largest table is stored from a file and from stdin; a row or a character more is refused with the limits", async () => {
  await withAya(async ({ aya, file, store }) => {
    const largest = table("\u0001".repeat(2000)), json = JSON.stringify(largest);
    for (const [source, stdin] of [[file("t.json", json), ""], ["-", json]]) {
      const { err } = await aya(["present", "--title", "T", "--table", source], stdin);
      assert.equal(err, "");
      assert.ok(JSON.stringify(store.list()[0].artifact.rows) === JSON.stringify(largest.rows));
    }
    for (const bad of [table("x", 201), table("x".repeat(2001))]) {
      const { status, err } = await aya(["present", "--title", "T", "--table", "-"], JSON.stringify(bad));
      assert.equal(status, 1);
      assert.match(err, /12 columns and 200 rows, with up to 2000 characters per cell/);
    }
    assert.equal(store.list().length, 2);
  });
});

test("only an artifact request may be larger than the control socket's usual limit", async () => {
  await withAya(async ({ aya, store, socket }) => {
    const send = (frame) => new Promise((done, fail) => {
      const client = net.createConnection(socket);
      let reply = "";
      client.setEncoding("utf8");
      client.on("data", (d) => (reply += d));
      client.on("error", fail);
      client.on("close", () => done(JSON.parse(reply)));
      client.write(frame);
    });
    const big = "x".repeat(CONTROL_REQUEST_MAX_SIZE_BYTES);
    const status = await aya(["status", "active", big]);
    assert.equal(status.status, 1);
    assert.match(status.err, /request too large/);
    // Starts as an artifact, but its last "type" is the one that counts.
    assert.deepEqual(await send(`{"type":"artifact-present","type":"focus","pad":"${big}"}\n`), { ok: false, error: "request too large" });
    // An artifact that never ends is cut off too, and says what the limits are.
    const endless = await send('{"type":"artifact-present","input":"' + "x".repeat(ARTIFACT_REQUEST_MAX_SIZE_BYTES));
    assert.equal(endless.ok, false);
    assert.match(endless.error, /artifact too large: HTML can be up to 2 MiB, a table up to 12 columns and 200 rows/);
    assert.equal(store.list().length, 0);
  });
});
