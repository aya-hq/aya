import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { storyProblems } from "./helpers/user-stories.mjs";

const ROOT = path.join(import.meta.dirname, "..");
const read = (dir, pattern) => readdirSync(path.join(ROOT, dir)).filter((name) => pattern.test(name))
  .map((name) => ({ path: `${dir}/${name}`, text: readFileSync(path.join(ROOT, dir, name), "utf8") }));

test("the user stories and the tests citing them agree", () => {
  const stories = read("docs/user-stories", /^US-\d+-.*\.md$/);
  assert.ok(stories.length > 0);
  // This file's own titles are made up.
  const tests = [...read("tests", /\.test\.mjs$/), ...read("e2e", /\.spec\.ts$/)].filter((file) => file.path !== "tests/user-stories.test.mjs");
  assert.deepEqual(storyProblems(stories, tests), []);
});

test("the check reports each broken rule", () => {
  const story = (...lines) => [{ path: "docs/user-stories/US-1-x.md", text: lines.join("\n") }];
  const cites = (text) => [{ path: "tests/a.test.mjs", text }];
  const two = story("# US-1 X", "- **US-1.1.1** One.", "- **US-1.1.2** Two.");
  assert.deepEqual(storyProblems(two, cites('test("[US-1.1.1 US-1.1.2] x")')), []);
  assert.deepEqual(storyProblems(two, cites('test("[US-1.1.1] x")\n// test("[US-1.1.2] off")')), ["US-1.1.2 has no test"]);
  assert.deepEqual(storyProblems(two, cites('test("[US-1.1.1 US-1.1.2 US-1.1.9] x")')), ["tests/a.test.mjs: unknown US-1.1.9"]);
  assert.deepEqual(storyProblems(story("- **US-1.1.1** One.", "- **US-1.1.1** Again."), cites('test("[US-1.1.1] x")')), ["duplicate US-1.1.1"]);
  assert.deepEqual(storyProblems(story("- **US-2.1.1** One."), cites('test("[US-2.1.1] x")')), ["docs/user-stories/US-1-x.md: US-2.1.1 belongs in another file"]);
  assert.deepEqual(storyProblems(story("- **US-1.1.1** Withdrawn. Gone."), []), []);
  assert.deepEqual(storyProblems(story("- **US-1.1.1** Withdrawn. Gone."), cites('test("[US-1.1.1] x")')), ["withdrawn US-1.1.1 still has a test"]);
});
