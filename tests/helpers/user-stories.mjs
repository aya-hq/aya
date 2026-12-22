/** The check behind docs/user-stories/README.md. */

/** Every broken rule, one line each. `stories` and `tests` are `{ path, text }`. */
export function storyProblems(stories, tests) {
  const problems = [], cases = new Map(), cited = new Set();
  for (const { path, text } of stories) {
    const story = /US-\d+(?=-)/.exec(path)?.[0];
    for (const [, id, body] of text.matchAll(/^- \*\*(US-[\d.]+)\*\* (.*)$/gm)) {
      if (cases.has(id)) problems.push(`duplicate ${id}`);
      if (!id.startsWith(`${story}.`)) problems.push(`${path}: ${id} belongs in another file`);
      cases.set(id, body.startsWith("Withdrawn."));
    }
  }
  for (const { path, text } of tests) {
    // The IDs that open a title; a commented-out test does not count.
    for (const [, ids] of text.matchAll(/^(?!\s*\/\/).*?["'`]\[(US-[^\]]+)\]/gm)) {
      for (const id of ids.split(" ")) {
        cited.add(id);
        if (!cases.has(id)) problems.push(`${path}: unknown ${id}`);
      }
    }
  }
  for (const [id, withdrawn] of cases) {
    if (!withdrawn && !cited.has(id)) problems.push(`${id} has no test`);
    if (withdrawn && cited.has(id)) problems.push(`withdrawn ${id} still has a test`);
  }
  return problems;
}
