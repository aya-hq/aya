import test from 'node:test';
import assert from 'node:assert/strict';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import { browserCompletionTitle, remarkBrowserCompletions } from '../dist-test/conversation-directives.js';

const marker = title => `::browser-complete{title=${JSON.stringify(title)}}`;
const parse = source => {
  const parser = unified().use(remarkParse).use(remarkGfm).use(remarkBrowserCompletions);
  return parser.runSync(parser.parse(source), source);
};
const isCard = node => node.data?.hProperties?.className?.includes('aya-chat-browser-complete');

test('browser completion titles retain Unicode, escaped quotes, and literal markup', () => {
  for (const title of ['Sprawdziłem działające okno Aya', 'Checked "Chrome" in C:\\test', '**Plain title** <script>alert(1)</script>', 'First\nsecond']) {
    assert.equal(browserCompletionTitle(marker(title)), title);
  }
  assert.equal(browserCompletionTitle('  ::browser-complete{ title = "Done" } '), 'Done');
});

test('incomplete, malformed, unknown and quoted examples remain literal', () => {
  for (const source of [
    '::browser-complete{title="Loading', '::browser-complete{title="Done"',
    '::browser-complete{title=""}', '::browser-complete{title="   "}',
    '::browser-complete{title="Bad\\q"}', '::browser-complete{title=Done}',
    '::browser-unknown{title="Done"}', 'Before ' + marker('Done'), marker('Done') + ' after',
    '`' + marker('Code') + '`', '    ' + marker('Indented code'),
  ]) assert.equal(browserCompletionTitle(source), null, source);
});

test('completion cards preserve adjacent Markdown, GFM links, and reference definitions', () => {
  const tree = parse(`**Before**\n${marker('Title **not bold**')}\nAfter https://example.com [link][ref]\n\n[ref]: /file.ts`);
  assert.equal(tree.children.length, 4);
  assert.equal(tree.children[0].children[0].type, 'strong');
  assert.ok(isCard(tree.children[1]));
  assert.deepEqual(tree.children[1].children, [{ type: 'text', value: 'Title **not bold**' }]);
  assert.ok(tree.children[2].children.some(node => node.type === 'link'));
  assert.ok(tree.children[2].children.some(node => node.type === 'linkReference'));
  assert.equal(tree.children[3].type, 'definition');
});

test('fenced and indented code, inline examples, blockquotes and list items are not status messages', () => {
  const literal = marker('Literal example');
  for (const source of ['```text\n' + literal + '\n```', '    ' + literal, '`' + literal + '`', '`Example\n' + literal + '\nend`', '*`Example\n' + literal + '\nend`*', '> ' + literal, '- ' + literal]) {
    const tree = parse(source);
    assert.equal(tree.children.some(isCard), false, source);
  }
});

test('Markdown syntax inside a title is literal while multiline inline code stays code', () => {
  const tree = parse(marker('Title `with code` and [link][ref]') + '\n\n[ref]: https://example.com/');
  assert.ok(isCard(tree.children[0]));
  assert.deepEqual(tree.children[0].children, [{ type: 'text', value: 'Title `with code` and [link][ref]' }]);
});

test('multiple markers and CRLF work without hiding unsupported output', () => {
  const source = `${marker('First')}\r\n${marker('Second')}\r\n::unknown{title="Keep me"}`;
  const tree = parse(source);
  assert.equal(tree.children.filter(isCard).length, 2);
  assert.equal(tree.children[2].children[0].value, '::unknown{title="Keep me"}');
});
