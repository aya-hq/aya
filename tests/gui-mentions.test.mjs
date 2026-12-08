import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { mentionQueryAt, rankMentions, insertMention } = require("../dist-test/gui-mentions.js");

test("an @ at the start of a word opens the file picker; an e-mail address or a finished word does not", () => {
  assert.deepEqual(mentionQueryAt("look at @src/ap", 15), { start: 8, end: 15, query: "src/ap" });
  assert.deepEqual(mentionQueryAt("@", 1), { start: 0, end: 1, query: "" });
  assert.deepEqual(mentionQueryAt("(@App) x", 5), { start: 1, end: 6, query: "App" }); // the caret inside the word: the whole word is replaced
  assert.equal(mentionQueryAt("mail me@example.com", 19), null);
  assert.equal(mentionQueryAt("@src/a.ts done", 14), null);
});

test("file name matches rank above path matches, and letters in order match last", () => {
  const files = ["src/components/ConversationView.tsx", "src/conversation-scroll.ts", "docs/conversation.md", "electron/main.ts", "src/main.tsx"];
  assert.deepEqual(rankMentions(files, "main").slice(0, 2), ["src/main.tsx", "electron/main.ts"]);
  assert.deepEqual(rankMentions(files, "convview").slice(0, 1), ["src/components/ConversationView.tsx"]);
  assert.deepEqual(rankMentions(files, "zzz"), []);
  assert.equal(rankMentions(files, "", 2).length, 2);
});

test("picking replaces the @word with the path and a space, quoting a path with spaces", () => {
  assert.deepEqual(insertMention("see @ap now", { start: 4, end: 7, query: "ap" }, "src/App.tsx"), { prompt: "see @src/App.tsx now", caret: 17 });
  assert.deepEqual(insertMention("@my", { start: 0, end: 3, query: "my" }, "My Notes/a b.md"), { prompt: '@"My Notes/a b.md" ', caret: 19 });
});
