import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { conversationImageFile } = require("../dist-electron/gui-artifact-image-menu.js");

test("a shown data-URL picture saves under its description, with the extension of its real format", () => {
  const png = "data:image/png;base64,iVBORw0KGgo=";
  assert.deepEqual(conversationImageFile(png, "Quarterly sales"), { name: "Quarterly-sales.png", extension: "png", bytes: Buffer.from("iVBORw0KGgo=", "base64") });
  assert.equal(conversationImageFile("data:image/jpeg;base64,/9j/", "photo.png").name, "photo.jpg");
  assert.equal(conversationImageFile("data:image/svg+xml;base64,PHN2Zz4=", "").name, "image.svg");
  assert.equal(conversationImageFile("data:image/png;base64,AA==", "../../etc/passwd").name, "etc-passwd.png");
});

test("only inline pictures Aya shows are offered; web and file addresses are not", () => {
  for (const url of ["https://example.com/a.png", "file:///etc/passwd", "data:text/html;base64,PGI+", "data:image/png,raw", "aya-widget://x/a.png"]) assert.equal(conversationImageFile(url, "x"), null, url);
});
