/** The user-story check itself, on small made-up story files: each rule it promises, and no false alarm. */

import { test } from "node:test";
import assert from "node:assert/strict";
import { declared, rulesFingerprint, storyProblems } from "./helpers/user-stories.mjs";

const STORIES = ["## US-1 Story", "### US-1.1 Sub-story", "- **US-1.1.1** First case.", "- **US-1.1.2** Second case.", ""].join("\n");
const ref = (stories, id) => `${id}@${declared(stories).find((e) => e.id === id).fingerprint}`;
const titled = (ids, stories = STORIES) => ({ path: "tests/a.test.mjs", test: true, text: `test("[${ids.map((id) => ref(stories, id)).join(" ")}] does it", () => {});` });
const check = (over = {}) => storyProblems({ stories: STORIES, files: [titled(["US-1.1.1", "US-1.1.2"])], previous: null, ...over });

test("a complete story file with every case tested has no problem", () => {
  assert.deepEqual(check(), []);
});

test("each declaration carries the fingerprint of its own text", () => {
  const [first, second] = declared(STORIES).slice(2);
  assert.match(first.fingerprint, /^[0-9a-f]{6}$/);
  assert.notEqual(first.fingerprint, second.fingerprint);
  assert.equal(declared(STORIES.replace("First case.", "First case, reworded."))[2].fingerprint === first.fingerprint, false);
});

test("a test citing a case's old text is stale, and does not count as its test", () => {
  const files = [titled(["US-1.1.1", "US-1.1.2"])];
  const stories = STORIES.replace("Second case.", "Second case, now stricter.");
  assert.deepEqual(check({ stories, files }), [
    `tests/a.test.mjs: ${ref(STORIES, "US-1.1.2")} cites old text; the case now reads ${ref(stories, "US-1.1.2")}`,
    "US-1.1.2 has no test",
  ]);
});

test("a test title citing an ID without a fingerprint is stale", () => {
  const files = [{ path: "tests/a.test.mjs", test: true, text: `test("[${ref(STORIES, "US-1.1.1")} US-1.1.2] does it", () => {});` }];
  assert.deepEqual(check({ files }), [`tests/a.test.mjs: US-1.1.2 cites old text; the case now reads ${ref(STORIES, "US-1.1.2")}`, "US-1.1.2 has no test"]);
});

test("an ID in a comment is not a test, and a withdrawn ID in a comment is no alarm", () => {
  const files = [titled(["US-1.1.1"]), { path: "tests/a.test.mjs", test: true, text: "// US-1.1.2 was here" }];
  assert.deepEqual(check({ files }), ["US-1.1.2 has no test"]);
  const stories = STORIES.replace("Second case.", "Withdrawn. No longer holds.");
  assert.deepEqual(check({ stories, files: [titled(["US-1.1.1"], stories), files[1]] }), []);
});

test("a case keeps needing a test after it gets sub-cases", () => {
  const stories = `${STORIES}- **US-1.1.2.1** A sub-case.\n`;
  assert.deepEqual(check({ stories, files: [titled(["US-1.1.1", "US-1.1.2.1"], stories)] }), ["US-1.1.2 has no test"]);
});

test("a malformed declaration in the stories file is caught", () => {
  const stories = `${STORIES}  * US-1.1.3 indented, not bold\n`;
  assert.deepEqual(check({ stories }), ["docs/user-stories.md: unknown US-1.1.3"]);
});

test("a typo after an ID is not read as its parent", () => {
  const files = [titled(["US-1.1.1", "US-1.1.2"]), { path: "docs/x.md", test: false, text: "See US-1.1.9x." }];
  assert.deepEqual(check({ files }), ["docs/x.md: unknown US-1.1.9x"]);
});

test("an ID declared on main must still be declared", () => {
  const stories = STORIES.replace("- **US-1.1.2** Second case.\n", "");
  assert.deepEqual(check({ stories, files: [titled(["US-1.1.1"])], previous: STORIES }), ["US-1.1.2 was declared on main and is gone"]);
});

test("duplicates, gaps, missing parents and unknown IDs are each caught", () => {
  const dup = `${STORIES}- **US-1.1.2** Again.\n`;
  assert.deepEqual(check({ stories: dup, files: [titled(["US-1.1.1", "US-1.1.2"], dup)] }), ["duplicate US-1.1.2"]);
  const gap = STORIES.replace("US-1.1.2**", "US-1.1.3**");
  assert.deepEqual(check({ stories: gap, files: [titled(["US-1.1.1", "US-1.1.3"], gap)] }), ["gap under US-1.1"]);
  const orphan = `${STORIES}- **US-1.2.1** Orphan.\n`;
  assert.deepEqual(check({ stories: orphan, files: [titled(["US-1.1.1", "US-1.1.2", "US-1.2.1"], orphan)] }), ["US-1.2.1 has no parent"]);
  const unknown = { path: "tests/a.test.mjs", test: true, text: `test("[${ref(STORIES, "US-1.1.1")} ${ref(STORIES, "US-1.1.2")} US-1.1.7@abcdef] x")` };
  assert.deepEqual(check({ files: [unknown] }), ["tests/a.test.mjs: unknown US-1.1.7"]);
});

test("a commented-out test title is no test", () => {
  const files = [titled(["US-1.1.1"]), { path: "tests/a.test.mjs", test: true, text: `// test("[${ref(STORIES, "US-1.1.2")}] gone")\n/* test("[${ref(STORIES, "US-1.1.2")}] gone too") */` }];
  assert.deepEqual(check({ files }), ["US-1.1.2 has no test"]);
});

test("the rules fingerprint covers the Rules section only", () => {
  const doc = (rules, story = STORIES) => `# User stories\n\n## Rules\n\n${rules}\n\n${story}`;
  assert.match(rulesFingerprint(doc("- One rule.")), /^[0-9a-f]{6}$/);
  assert.notEqual(rulesFingerprint(doc("- One rule.")), rulesFingerprint(doc("- One rule, changed.")));
  assert.equal(rulesFingerprint(doc("- One rule.")), rulesFingerprint(doc("- One rule.", STORIES.replace("First case.", "Other."))));
});
