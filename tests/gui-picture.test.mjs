import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { pictureForAgent, pictureFormat, MAX_PICTURE_BYTES } = require("../dist-electron/gui-picture.js");

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

test("PNG, JPEG and WebP are kept as they are; the format comes from the bytes", () => {
  assert.equal(pictureFormat(PNG), "png");
  assert.equal(pictureFormat(Buffer.from([0xff, 0xd8, 0xff, 0xe0])), "jpg");
  assert.equal(pictureFormat(Buffer.from("RIFF\0\0\0\0WEBPVP8 ", "latin1")), "webp");
  assert.deepEqual(pictureForAgent(PNG, () => assert.fail("no conversion")), { bytes: PNG, extension: "png" });
});

test("other formats are converted to PNG; unreadable, empty and oversized pictures are refused", () => {
  const gif = Buffer.from("GIF89a....", "latin1");
  assert.deepEqual(pictureForAgent(gif, () => PNG), { bytes: PNG, extension: "png" });
  assert.throws(() => pictureForAgent(gif, () => null), /format cannot be read/);
  assert.throws(() => pictureForAgent(Buffer.alloc(0), () => PNG), /empty/);
  assert.throws(() => pictureForAgent(Buffer.alloc(MAX_PICTURE_BYTES + 1, 1), () => PNG), /larger than 25 MB/);
});

const { downloadPicture } = require("../dist-electron/gui-picture.js");
const response = (status, body, headers = {}) => ({ ok: status < 400, status, headers: { get: (k) => headers[k.toLowerCase()] ?? null }, arrayBuffer: async () => body });

test("a dragged picture's address is downloaded over https only, within the size limit, named after the URL", async () => {
  let fetched = null;
  const got = await downloadPicture("https://cdn.example.com/a/cat%20photo.png?x=1", async (url, init) => { fetched = [String(url), init.credentials]; return response(200, PNG); });
  assert.deepEqual(fetched, ["https://cdn.example.com/a/cat%20photo.png?x=1", "omit"]);
  assert.equal(got.name, "cat photo.png");
  assert.deepEqual(got.bytes, PNG);
  await assert.rejects(downloadPicture("http://example.com/a.png", async () => assert.fail("no plain http")), /https/);
  await assert.rejects(downloadPicture("file:///etc/passwd", async () => assert.fail("no files")), /https/);
  await assert.rejects(downloadPicture("https://e.com/a.png", async () => response(404, new ArrayBuffer(0))), /HTTP 404/);
  await assert.rejects(downloadPicture("https://e.com/a.png", async () => response(200, new ArrayBuffer(0), { "content-length": String(MAX_PICTURE_BYTES + 1) })), /larger than 25 MB/);
});
