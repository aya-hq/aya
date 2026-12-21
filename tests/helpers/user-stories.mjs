/** The rules docs/user-stories.md keeps, as a pure check over its text and the files that cite it. */

export const STORIES_PATH = "docs/user-stories.md";
const ID = String.raw`US-\d[\w.]*`;
/** A cited ID runs to the end of its word, so a typo after an ID is its own unknown ID, never the ID's parent. */
const cited = (text) => (text.match(new RegExp(String.raw`\b${ID}`, "g")) ?? []).map((id) => id.replace(/\.+$/, ""));
/** Only a bracketed ID list opening a test title counts as a test of those IDs; a comment or loose mention does not. */
const titled = (text) => [...text.matchAll(new RegExp(String.raw`["'\`]\[(${ID}(?: ${ID})*)\]`, "g"))].flatMap((m) => m[1].split(" "));
const parentOf = (id) => (id.includes(".") ? id.slice(0, id.lastIndexOf(".")) : "");
const numberOf = (id) => Number(id.slice(Math.max(id.lastIndexOf("."), id.indexOf("-")) + 1));
/** Cases (three levels deep and below) always need a test; a story or sub-story needs one only while it has no cases. */
const needsTest = (id, ids) => id.split(".").length >= 3 || !ids.some((other) => parentOf(other) === id);

/** Each story, sub-story and case the stories text declares, with whether it is withdrawn. */
export function declared(stories) {
  const entries = [];
  for (const line of stories.split("\n")) {
    const match = /^(?:#{2,6} |- \*\*)(US-\d+(?:\.\d+)*)\*{0,2}(?=\s|$)/.exec(line);
    if (match) entries.push({ id: match[1], withdrawn: line.includes("Withdrawn.") });
  }
  return entries;
}

/** Every broken rule, one line each. `files` are `{ path, text, test }`; `previous` is the stories text on main, or
 *  null when main is not available. */
export function storyProblems({ stories, files, previous }) {
  const entries = declared(stories);
  const ids = entries.map((e) => e.id);
  const problems = [];
  for (const [i, id] of ids.entries()) if (ids.indexOf(id) !== i) problems.push(`duplicate ${id}`);
  for (const id of ids) if (parentOf(id) && !ids.includes(parentOf(id))) problems.push(`${id} has no parent`);
  for (const [parent, children] of Map.groupBy(new Set(ids), parentOf)) {
    const numbers = children.map(numberOf).sort((a, b) => a - b);
    if (numbers.some((n, i) => n !== i + 1)) problems.push(`gap under ${parent || "the root"}`);
  }
  for (const id of previous ? declared(previous).map((e) => e.id) : []) if (!ids.includes(id)) problems.push(`${id} was declared on main and is gone`);
  for (const file of [{ path: STORIES_PATH, text: stories }, ...files]) {
    for (const id of new Set(cited(file.text))) if (!ids.includes(id)) problems.push(`${file.path}: unknown ${id}`);
  }
  const tested = new Set(files.filter((f) => f.test).flatMap((f) => titled(f.text)));
  for (const e of entries.filter((e) => needsTest(e.id, ids))) {
    if (!e.withdrawn && !tested.has(e.id)) problems.push(`${e.id} has no test`);
    if (e.withdrawn && tested.has(e.id)) problems.push(`withdrawn ${e.id} still has a test`);
  }
  return problems;
}
