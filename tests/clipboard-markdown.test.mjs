import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { clipboardMarkdown } = require("../dist-test/clipboard-markdown.js");

test("a web page's links, lists, headings and emphasis paste as Markdown", () => {
  const html = `<meta charset="utf-8"><h2>Setup</h2><p>Read <a href="https://example.com/docs">the docs</a> and keep <strong>tests</strong> <em>green</em>.</p><ul><li>one</li><li>two<ul><li>nested</li></ul></li></ul><ol start="3"><li>three</li><li>four</li></ol>`;
  assert.equal(clipboardMarkdown(html, "Setup\nRead the docs and keep tests green.\none\ntwo\nnested\nthree\nfour"),
    "## Setup\n\nRead [the docs](https://example.com/docs) and keep **tests** *green*.\n\n- one\n- two\n  - nested\n\n3. three\n4. four");
});

test("Google Docs' whole-document <b style=font-weight:normal> wrapper is not bold; its styled spans are", () => {
  const html = `<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-1"><p dir="ltr"><span style="font-weight:400;">Plain and </span><span style="font-weight:700;">bold</span><span style="font-weight:400;"> and </span><span style="font-style:italic;font-weight:400;">italic</span></p></b>`;
  assert.equal(clipboardMarkdown(html, "Plain and bold and italic"), "Plain and **bold** and *italic*");
});

test("a code editor's coloured spans keep the clipboard's plain text", () => {
  const html = `<meta charset="utf-8"><div style="color: #d4d4d4;background-color: #1e1e1e;font-family: Menlo;white-space: pre;"><div><span style="color: #569cd6;">const</span> a = <span style="color: #b5cea8;">1</span>;</div><div>    <b>indented</b></div></div>`;
  assert.equal(clipboardMarkdown(html, "const a = 1;\n    indented"), null);
});

test("text without structure, and structure that says nothing more than the plain text, stay plain", () => {
  assert.equal(clipboardMarkdown("<p>Just a sentence.</p>", "Just a sentence."), null);
  assert.equal(clipboardMarkdown("", "x"), null);
});

test("code blocks keep their language and whitespace; inline code, tables and quotes convert", () => {
  const html = `<pre><code class="language-ts">const x = 1;\n  if (x) run();\n</code></pre><p>Use <code>npm test</code>.</p><table><tr><th>Name</th><th>Age</th></tr><tr><td>A|B</td><td>3</td></tr></table><blockquote><p>Quoted</p></blockquote>`;
  assert.equal(clipboardMarkdown(html, "x"),
    "```ts\nconst x = 1;\n  if (x) run();\n```\n\nUse `npm test`.\n\n| Name | Age |\n| --- | --- |\n| A\\|B | 3 |\n\n> Quoted");
});

test("only web and mail links become links; scripts, styles and unsafe URLs are dropped", () => {
  const html = `<style>p{}</style><script>alert(1)</script><p><a href="javascript:alert(1)">click</a> <a href="mailto:a@b.c">mail</a> <a href="https://x.dev">https://x.dev</a> <img src="data:image/png;base64,AAA" alt="pic"></p>`;
  assert.equal(clipboardMarkdown(html, "click mail https://x.dev"), "click [mail](mailto:a@b.c) <https://x.dev> pic");
});
