/** The user-story check itself, on small made-up story files: each rule it promises, and no false alarm. */

import { test } from "node:test";
import assert from "node:assert/strict";
import { storyProblems } from "./helpers/user-stories.mjs";

const STORIES = ["## US-1 Story", "### US-1.1 Sub-story", "- **US-1.1.1** First case.", "- **US-1.1.2** Second case.", ""].join("\n");
const titled = (ids) => ({ path: "tests/a.test.mjs", test: true, text: `test("[${ids}] does it", () => {});` });
const check = (over = {}) => storyProblems({ stories: STORIES, files: [titled("US-1.1.1 US-1.1.2")], previous: null, ...over });

test("a complete story file with every case tested has no problem", () => {
  assert.deepEqual(check(), []);
});

test("an ID in a comment is not a test, and a withdrawn ID in a comment is no alarm", () => {
  const files = [titled("US-1.1.1"), { path: "tests/a.test.mjs", test: true, text: "// US-1.1.2 was here" }];
  assert.deepEqual(check({ files }), ["US-1.1.2 has no test"]);
  const stories = STORIES.replace("Second case.", "Withdrawn. No longer holds.");
  assert.deepEqual(check({ stories, files }), []);
});

test("a case keeps needing a test after it gets sub-cases", () => {
  const stories = `${STORIES}- **US-1.1.2.1** A sub-case.\n`;
  assert.deepEqual(check({ stories, files: [titled("US-1.1.1 US-1.1.2.1")] }), ["US-1.1.2 has no test"]);
});

test("a malformed declaration in the stories file is caught", () => {
  const stories = `${STORIES}  * US-1.1.3 indented, not bold\n`;
  assert.deepEqual(check({ stories }), ["docs/user-stories.md: unknown US-1.1.3"]);
});

test("a typo after an ID is not read as its parent", () => {
  const files = [titled("US-1.1.1 US-1.1.2"), { path: "docs/x.md", test: false, text: "See US-1.1.9x." }];
  assert.deepEqual(check({ files }), ["docs/x.md: unknown US-1.1.9x"]);
});

test("an ID declared on main must still be declared", () => {
  const stories = STORIES.replace("- **US-1.1.2** Second case.\n", "");
  assert.deepEqual(check({ stories, files: [titled("US-1.1.1")], previous: STORIES }), ["US-1.1.2 was declared on main and is gone"]);
});

test("duplicates, gaps, missing parents and unknown IDs are each caught", () => {
  assert.deepEqual(check({ stories: `${STORIES}- **US-1.1.2** Again.\n` }), ["duplicate US-1.1.2"]);
  assert.deepEqual(check({ stories: STORIES.replace("US-1.1.2**", "US-1.1.3**"), files: [titled("US-1.1.1 US-1.1.3")] }), ["gap under US-1.1"]);
  assert.deepEqual(check({ stories: `${STORIES}- **US-1.2.1** Orphan.\n`, files: [titled("US-1.1.1 US-1.1.2 US-1.2.1")] }), ["US-1.2.1 has no parent"]);
  assert.deepEqual(check({ files: [titled("US-1.1.1 US-1.1.2 US-1.1.7")] }), ["tests/a.test.mjs: unknown US-1.1.7"]);
});
