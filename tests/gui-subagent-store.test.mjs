import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GuiSubagentStore } from '../dist-electron/gui-subagent-store.js';

test('a progress ID belongs to one child and a finished turn cannot publish another update', () => {
  const store = new GuiSubagentStore(() => {});
  store.update('build', { name: 'Build', status: 'running', canStop: true, messageMode: 'direct' });
  store.update('review', { name: 'Review', status: 'running' });
  const first = store.reportProgress('build', { label: 'Suites', current: 0, total: 3 });
  assert.throws(() => store.reportProgress('review', { progressId: first.id, label: 'Suites', current: 1, total: 3 }), /Unknown progressId/);
  const updated = store.reportProgress('build', { progressId: first.id, label: 'Suites', current: 1, total: 3 });
  assert.equal(updated.id, first.id);
  store.finish('build', 'stopped');
  assert.equal(store.get('build').progress.status, 'paused');
  assert.equal(store.get('build').canStop, false);
  assert.throws(() => store.reportProgress('build', { label: 'Suites', current: 2, total: 3 }), /no longer active/);
  assert.equal(store.get('review').status, 'running');
});

test('streamed text stays in the child context, with the completed item replacing its deltas', () => {
  const store = new GuiSubagentStore(() => {});
  store.update('build', { name: 'Build', status: 'running' }, 'Compile the project');
  store.entry('build', { id: 'm', kind: 'assistant', text: 'First ' }, true);
  store.entry('build', { id: 'm', kind: 'assistant', text: 'draft' }, true);
  assert.equal(store.detail('build').entries[0].text, 'First draft');
  store.entry('build', { id: 'm', kind: 'assistant', text: 'Final text' });
  assert.deepEqual(store.detail('build').entries.map(item => item.text), ['Final text']);
  assert.equal(store.detail('build').task, 'Compile the project');
  assert.equal(store.list().agents[0].entries, undefined);
});

test('closing takes only finished children off the list, and one that works again comes back', () => {
  const store = new GuiSubagentStore(() => {});
  store.update('build', { name: 'Build', status: 'running' }, 'Compile');
  store.update('review', { name: 'Review', status: 'running' });
  store.finish('build', 'completed');
  store.close(['build', 'review', 'unknown']);
  const names = () => store.list().agents.map(agent => agent.name);
  assert.deepEqual(names(), ['Review']);
  // A late report of the finished child does not bring its card back.
  store.entry('build', { id: 'r', kind: 'result', text: 'Done' });
  store.update('build', { name: 'Build' }, 'Compile it');
  assert.deepEqual(names(), ['Review']);
  store.update('build', { status: 'running' });
  assert.deepEqual(names(), ['Review', 'Build']);
  assert.equal(store.detail('build').entries[0].text, 'Done');
});
