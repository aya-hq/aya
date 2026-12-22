/** The check behind the Rules section of docs/user-stories.md, over its text and the files that cite it. Run it
 *  directly (`npm run stories`) to print the review sheet: the rules verbatim, then every ID with its fingerprint, its
 *  text and the test titles citing it. */

import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

export const STORIES_PATH = "docs/user-stories.md";
/** The fingerprint of the Rules section this check implements; the repo test fails once the section reads otherwise. */
export const RULES_FINGERPRINT = "5629f3";
/** The check and its own tests hold made-up IDs, not citations. */
const NOT_CITING = new Set(["tests/helpers/user-stories.mjs", "tests/user-stories-check.test.mjs", STORIES_PATH]);
const EXTENSIONS = new Set([".mjs", ".cjs", ".js", ".ts", ".md"]);
const ID = String.raw`US-\d[\w.]*`;
/** A cited ID runs to the end of its word, so a typo after an ID is its own unknown ID, never the ID's parent. */
const cited = (text) => (text.match(new RegExp(String.raw`\b${ID}`, "g")) ?? []).map((id) => id.replace(/\.+$/, ""));
/** Full-line and block comments, removed so a commented-out test title is no test. */
const uncommented = (text) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
/** The `ID@fingerprint` list opening a test title; a comment or loose mention is no test. */
const titled = (text) => [...uncommented(text).matchAll(new RegExp(String.raw`["'\`]\[(${ID}(?:@\w+)?(?: ${ID}(?:@\w+)?)*)\]`, "g"))]
  .flatMap((m) => m[1].split(" "))
  .map((ref) => { const [id, fingerprint = ""] = ref.split("@"); return { id: id.replace(/\.+$/, ""), fingerprint }; });
const parentOf = (id) => (id.includes(".") ? id.slice(0, id.lastIndexOf(".")) : "");
const numberOf = (id) => Number(id.slice(Math.max(id.lastIndexOf("."), id.indexOf("-")) + 1));
/** Cases (three levels deep and below) always need a test; a story or sub-story needs one only while it has no cases. */
const needsTest = (id, ids) => id.split(".").length >= 3 || !ids.some((other) => parentOf(other) === id);
const fingerprintOf = (text) => createHash("sha256").update(text).digest("hex").slice(0, 6);
const rulesSection = (stories) => /^## Rules\n([\s\S]*?)(?=^## |(?![\s\S]))/m.exec(stories)?.[1].trim() ?? "";

/** The fingerprint of the stories text's Rules section, the criterion this check implements. */
export const rulesFingerprint = (stories) => fingerprintOf(rulesSection(stories));

/** The tests, e2e specs (`test: true`) and docs under `root` that may cite story IDs. */
export function repoFiles(root) {
  return ["tests", "e2e", "docs"].flatMap((dir) => readdirSync(path.join(root, dir), { recursive: true })
    .map((name) => path.join(dir, name))
    .filter((file) => EXTENSIONS.has(path.extname(file)) && !NOT_CITING.has(file))
    .map((file) => ({ path: file, text: readFileSync(path.join(root, file), "utf8"), test: dir !== "docs" })));
}

/** Each story, sub-story and case the stories text declares: its text, that text's fingerprint, and whether it is
 *  withdrawn. */
export function declared(stories) {
  const entries = [];
  for (const line of stories.split("\n")) {
    const match = /^(?:#{2,6} |- \*\*)(US-\d+(?:\.\d+)*)\*{0,2}(?=\s|$)\s*(.*)$/.exec(line);
    if (match) entries.push({ id: match[1], text: match[2], fingerprint: fingerprintOf(match[2]), withdrawn: match[2].startsWith("Withdrawn.") });
  }
  return entries;
}

/** Every broken rule, one line each. `files` are `{ path, text, test }`; `previous` is the stories text on main, or
 *  null when main is not available. */
export function storyProblems({ stories, files, previous }) {
  const entries = declared(stories);
  const ids = entries.map((e) => e.id);
  const byId = new Map(entries.toReversed().map((e) => [e.id, e]));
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
  const tested = new Set();
  for (const file of files.filter((f) => f.test)) {
    for (const { id, fingerprint } of titled(file.text)) {
      const entry = byId.get(id);
      if (!entry) continue;
      if (fingerprint === entry.fingerprint) tested.add(id);
      else problems.push(`${file.path}: ${fingerprint ? `${id}@${fingerprint}` : id} cites old text; the case now reads ${id}@${entry.fingerprint}`);
    }
  }
  for (const e of entries.filter((e) => needsTest(e.id, ids))) {
    if (!e.withdrawn && !tested.has(e.id)) problems.push(`${e.id} has no test`);
    if (e.withdrawn && tested.has(e.id)) problems.push(`withdrawn ${e.id} still has a test`);
  }
  return problems;
}

if (import.meta.main) {
  const stories = readFileSync(STORIES_PATH, "utf8");
  const titles = repoFiles(".").filter((f) => f.test).flatMap((f) => [...uncommented(f.text).matchAll(/(["'`])(\[US-[^\]]+\].*?)\1/g)].map((m) => `${f.path}: ${m[2]}`));
  console.log(`Rules@${rulesFingerprint(stories)}, verbatim from ${STORIES_PATH}:\n\n${rulesSection(stories)}\n`);
  console.log("For each case, confirm that the tests citing it together prove its whole text.\n");
  for (const e of declared(stories)) {
    console.log(`${e.id}@${e.fingerprint}  ${e.text}`);
    for (const title of titles.filter((t) => t.includes(`${e.id}@`))) console.log(`    ${title}`);
  }
}
