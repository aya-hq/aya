// `@` in a conversation composer names a workspace file. Claude Code reads an `@path` in a message itself; other
// agents see the path and open the file with their own tools.

export interface MentionQuery { start: number; end: number; query: string }

/** The `@word` the caret is in: an `@` at the start or after whitespace or an opening bracket, up to the caret. */
export function mentionQueryAt(prompt: string, caret: number): MentionQuery | null {
  const before = prompt.slice(0, caret);
  const match = /(^|[\s([{"'])@([^\s@]*)$/.exec(before);
  if (!match) return null;
  const start = caret - match[2].length - 1;
  const rest = /^[^\s]*/.exec(prompt.slice(caret))![0];
  return { start, end: caret + rest.length, query: match[2] };
}

function score(file: string, query: string): number | null {
  if (!query) return 1000 - file.split("/").length * 10 - file.length / 100;
  const path = file.toLowerCase(), q = query.toLowerCase();
  const base = path.slice(path.lastIndexOf("/") + 1);
  if (base === q) return 5000 - path.length;
  if (base.startsWith(q)) return 4000 - path.length;
  if (base.includes(q)) return 3000 - path.length;
  if (path.includes(q)) return 2000 - path.length;
  // Each character in order, closer together and later in the path scoring higher.
  let at = -1, gaps = 0;
  for (const char of q) {
    const next = path.indexOf(char, at + 1);
    if (next < 0) return null;
    gaps += next - at - 1;
    at = next;
  }
  return 1000 - gaps - path.length / 10;
}

/** The best matches for a query: file name hits first, then path hits, then letters in order. */
export function rankMentions(files: readonly string[], query: string, limit = 8): string[] {
  const ranked: Array<{ file: string; score: number }> = [];
  for (const file of files) { const s = score(file, query); if (s !== null) ranked.push({ file, score: s }); }
  return ranked.sort((a, b) => b.score - a.score || a.file.localeCompare(b.file)).slice(0, limit).map(r => r.file);
}

/** The prompt with the `@word` replaced by the file, and the caret after it. A path with spaces is quoted. */
export function insertMention(prompt: string, at: MentionQuery, file: string): { prompt: string; caret: number } {
  const token = `@${/\s/.test(file) ? `"${file}"` : file} `;
  const after = prompt.slice(at.end).replace(/^ /, "");
  return { prompt: prompt.slice(0, at.start) + token + after, caret: at.start + token.length };
}
