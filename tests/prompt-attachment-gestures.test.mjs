import { test } from "node:test";
import assert from "node:assert/strict";
import { installPromptAttachmentGestures } from "../dist-electron/prompt-attachment-gestures.js";

function harness() {
  const listeners = new Map();
  const paneElement = { contains: (node) => node === activeElement };
  const activeElement = {};
  const pane = { id: "pane-gesture", element: paneElement };
  paneElement.getAttribute = () => pane.id;
  const pasteButton = {};
  const target = { closest: (selector) => selector === "[data-terminal-id]" ? paneElement : selector === "[data-aya-terminal-paste]" ? pasteButton : null };
  const doc = {
    activeElement,
    addEventListener: (type, listener) => listeners.set(type, listener),
    removeEventListener: (type) => listeners.delete(type),
  };
  const calls = [];
  const reports = [];
  const cleanup = installPromptAttachmentGestures({
    document: doc,
    getPathForFile: (file) => `/selected/${file.name}`,
    invoke: async (channel, ...args) => {
      calls.push([channel, ...args]);
      if (channel.startsWith("prompt-attachments:register-")) return "opaque-one-use-token";
      return { status: "added" };
    },
    report: (report) => reports.push(report),
  });
  return { listeners, pane, target, doc, calls, reports, cleanup };
}

function event(overrides = {}) {
  return {
    isTrusted: false,
    target: null,
    defaultPrevented: false,
    propagationStopped: false,
    preventDefault() { this.defaultPrevented = true; },
    stopImmediatePropagation() { this.propagationStopped = true; },
    ...overrides,
  };
}

test("renderer-created drop and paste events cannot request file or clipboard authority", () => {
  const h = harness();
  const drop = event({ target: h.target, dataTransfer: { files: [{ name: "secret.txt", type: "text/plain" }] } });
  const paste = event({ target: h.target, clipboardData: { types: ["image/png"], getData: () => "" } });
  h.listeners.get("drop")(drop);
  h.listeners.get("paste")(paste);
  assert.deepEqual(h.calls, []);
  assert.deepEqual(h.reports, []);
  assert.equal(drop.defaultPrevented, false);
  assert.equal(paste.defaultPrevented, false);
  h.cleanup();
});

test("trusted file drop resolves OS paths in preload and uses only a one-use token", async () => {
  const h = harness();
  const drop = event({ isTrusted: true, target: h.target, dataTransfer: { files: [{ name: "report.txt", type: "text/plain" }] } });
  h.listeners.get("drop")(drop);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(drop.defaultPrevented, true);
  assert.deepEqual(h.calls, [
    ["prompt-attachments:register-drop", "pane-gesture", [{ name: "report.txt", mimeType: "text/plain", path: "/selected/report.txt" }]],
    ["prompt-attachments:drop", "opaque-one-use-token"],
  ]);
  assert.equal(h.reports[0].phase, "started");
  assert.equal(h.reports[1].phase, "finished");
  h.cleanup();
});

test("trusted no-text paste in a focused terminal is checked by main even without image MIME types", async () => {
  const h = harness();
  const paste = event({ isTrusted: true, target: h.target, clipboardData: { types: [], getData: () => "" } });
  h.listeners.get("paste")(paste);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(paste.defaultPrevented, true);
  assert.deepEqual(h.calls, [
    ["prompt-attachments:register-paste", "pane-gesture"],
    ["prompt-attachments:clipboard-image", "opaque-one-use-token"],
  ]);
  assert.equal(h.reports.at(-1).kind, "image");
  h.cleanup();
});

test("a trusted text paste stays with the terminal instead of requesting clipboard image access", () => {
  const h = harness();
  const paste = event({ isTrusted: true, target: h.target, clipboardData: { types: ["text/plain"], getData: (type) => type === "text/plain" ? "hello" : "" } });
  h.listeners.get("paste")(paste);
  assert.deepEqual(h.calls, []);
  assert.equal(paste.defaultPrevented, false);
  h.cleanup();
});

test("an image paste outside the focused terminal does not request clipboard access", () => {
  const h = harness();
  h.doc.activeElement = {};
  const paste = event({ isTrusted: true, target: h.target, clipboardData: { types: ["image/png"], getData: () => "" } });
  h.listeners.get("paste")(paste);
  assert.deepEqual(h.calls, []);
  assert.equal(paste.defaultPrevented, false);
  h.cleanup();
});

test("the trusted terminal context-menu Paste checks the clipboard through a pane-bound one-use token", async () => {
  const h = harness();
  h.listeners.get("click")(event({ isTrusted: true, target: h.target }));
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(h.calls, [
    ["prompt-attachments:register-paste", "pane-gesture"],
    ["prompt-attachments:context-menu-image", "opaque-one-use-token"],
  ]);
  assert.deepEqual(h.reports.map(({ phase, kind }) => [phase, kind]), [["started", "image"], ["finished", "image"]]);
  h.cleanup();
});

test("an untrusted context-menu Paste click cannot inspect the clipboard", () => {
  const h = harness();
  h.listeners.get("click")(event({ target: h.target }));
  assert.deepEqual(h.calls, []);
  assert.deepEqual(h.reports, []);
  h.cleanup();
});

function guiHarness({ path = (file) => `/picked/${file.name}` } = {}) {
  const listeners = new Map();
  const target = { closest: (selector) => selector === "[data-gui-pane-id]" ? { getAttribute: () => "gui-pane" } : null };
  const calls = [], guiReports = [];
  const cleanup = installPromptAttachmentGestures({
    document: { activeElement: {}, addEventListener: (type, listener) => listeners.set(type, listener), removeEventListener: (type) => listeners.delete(type) },
    getPathForFile: path,
    invoke: async (channel, ...args) => { calls.push([channel, ...args]); return [{ id: "a1", name: "x" }]; },
    report: () => assert.fail("a conversation pane's files are not typed into a terminal"),
    reportGui: (report) => guiReports.push(report),
  });
  return { listeners, target, calls, guiReports, cleanup };
}

test("a conversation pane's trusted drop and file paste attach the files' paths; renderer-made events and path-less files do nothing", async () => {
  const h = guiHarness();
  const fake = event({ target: h.target, dataTransfer: { files: [{ name: "a.png" }] } });
  h.listeners.get("drop")(fake);
  const drop = event({ isTrusted: true, target: h.target, dataTransfer: { files: [{ name: "a.png" }, { name: "b.txt" }] } });
  h.listeners.get("drop")(drop);
  const paste = event({ isTrusted: true, target: h.target, clipboardData: { files: [{ name: "c.pdf" }], types: ["Files", "text/plain"], getData: () => "c.pdf" } });
  h.listeners.get("paste")(paste);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(fake.defaultPrevented, false);
  assert.equal(drop.defaultPrevented && drop.propagationStopped && paste.defaultPrevented, true);
  assert.deepEqual(h.calls, [
    ["gui-attachments:adopt-paths", "gui-pane", [{ name: "a.png", path: "/picked/a.png" }, { name: "b.txt", path: "/picked/b.txt" }]],
    ["gui-attachments:adopt-paths", "gui-pane", [{ name: "c.pdf", path: "/picked/c.pdf" }]],
  ]);
  assert.deepEqual(h.guiReports.map((r) => r.terminalId), ["gui-pane", "gui-pane"]);
  h.cleanup();

  // A picture dragged out of a web page has no path: the pane's own handler explains it; a text paste is the composer's.
  const pathless = guiHarness({ path: () => "" });
  const webImage = event({ isTrusted: true, target: pathless.target, dataTransfer: { files: [{ name: "web.png" }] } });
  pathless.listeners.get("drop")(webImage);
  const text = event({ isTrusted: true, target: pathless.target, clipboardData: { files: [], types: ["text/plain"], getData: () => "hi" } });
  pathless.listeners.get("paste")(text);
  assert.equal(webImage.defaultPrevented || text.defaultPrevented, false);
  assert.deepEqual(pathless.calls, []);
  pathless.cleanup();
});
