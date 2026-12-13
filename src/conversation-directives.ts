import type { Nodes, Paragraph, Root, RootContent } from 'mdast';
import type { Plugin } from 'unified';

/** Recognize the native completion marker, never interpreting its title as HTML. */
export function browserCompletionTitle(line: string): string | null {
  const match = /^ {0,3}::browser-complete[\t ]*\{[\t ]*title[\t ]*=[\t ]*("(?:[^"\\\r\n]|\\[^\r\n])*")[\t ]*\}[\t ]*$/.exec(line);
  if (!match) return null;
  try {
    const title: unknown = JSON.parse(match[1]);
    return typeof title === 'string' && title.trim() ? title : null;
  } catch { return null; }
}

type Part = { kind: 'markdown'; value: string } | { kind: 'complete'; value: string };
function splitCompletions(source: string, isLiteral: (offset: number) => boolean): Part[] | null {
  const parts: Part[] = [], text: string[] = [];
  let offset = 0;
  const flush = () => { if (text.length) { parts.push({ kind: 'markdown', value: text.join('\n') }); text.length = 0; } };
  for (const line of source.split('\n')) {
    const title = browserCompletionTitle(line.replace(/\r$/, ''));
    if (title === null || isLiteral(offset + line.indexOf('::browser-complete'))) text.push(line);
    else { flush(); parts.push({ kind: 'complete', value: title }); }
    offset += line.length + 1;
  }
  flush();
  return parts.some(part => part.kind === 'complete') ? parts : null;
}

/** Work on parsed top-level paragraphs so code, quotes and lists remain literal.
 * Reparse adjacent Markdown with the same parser to retain GFM and formatting. */
export const remarkBrowserCompletions: Plugin<[], Root> = function () {
  const parser = this;
  return (tree, file) => {
    const source = file.toString();
    if (!source.includes('::browser-complete')) return;
    const identifiers = new Set<string>(), code: Array<[number, number]> = [];
    const collect = (node: Nodes) => {
      if (node.type === 'definition') identifiers.add(node.identifier);
      if (node.type === 'inlineCode' && node.position?.start.offset !== undefined && node.position.end.offset !== undefined) code.push([node.position.start.offset, node.position.end.offset]);
      if ('children' in node) node.children.forEach(collect);
    };
    collect(tree);
    // The parser needs definitions to recognize reference links. Only the
    // identifiers matter here; the original root keeps their real URL/title.
    const context = '\n\n' + [...identifiers].map(id => `[${id.replace(/[\\[\]]/g, '\\$&')}]: #`).join('\n');
    tree.children = tree.children.flatMap((node): RootContent[] => {
      if (node.type !== 'paragraph' || node.position?.start.offset === undefined || node.position.end.offset === undefined) return [node];
      const start = node.position.start.offset;
      const raw = source.slice(start, node.position.end.offset);
      if (!raw.includes('::browser-complete')) return [node];
      const parts = splitCompletions(raw, offset => code.some(([from, to]) => from <= start + offset && start + offset < to));
      if (!parts) return [node];
      return parts.flatMap(part => {
        if (part.kind === 'markdown') return (parser.parse(part.value + context) as Root).children.filter(child => (child.position?.start.offset ?? 0) < part.value.length);
        const complete: Paragraph = {
          type: 'paragraph',
          data: { hName: 'div', hProperties: { className: ['aya-chat-browser-complete'] } },
          children: [{ type: 'text', value: part.value }],
        };
        return [complete];
      });
    });
  };
};
