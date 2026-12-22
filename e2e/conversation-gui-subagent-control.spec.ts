import { test, expect, launchApp, cleanUpSeeded } from './fixtures';
import { seedEnv } from './helpers/seed';
import { seedCodexGui } from './helpers/codex-gui';
import { mkdirSync, copyFileSync, chmodSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

/** The fakes are CommonJS scripts without an extension: keep a stray package.json in /tmp from making them ESM. */
function commonJs<T extends { root: string }>(seed: T): T { writeFileSync(join(seed.root, 'package.json'), '{"type":"commonjs"}'); return seed; }

function seedClaudeGui() {
  const seed = seedEnv({
    singleTab: { presetId: 'gui', name: 'Claude GUI' },
    presetList: [{ id: 'gui', name: 'Claude GUI', icon: '✦', color: '', command: 'claude', agent: 'claude', interfaceMode: 'gui' }],
  });
  const bin = join(seed.root, 'gui-bin'); mkdirSync(bin);
  copyFileSync(resolve('tests/helpers/fake-claude-gui.cjs'), join(bin, 'claude')); chmodSync(join(bin, 'claude'), 0o755);
  // The fake writes its subagent's command output where Claude Code does, under CLAUDE_CODE_TMPDIR.
  seed.launchEnv = { AYA_E2E_CLAUDE_BIN: join(bin, 'claude'), CLAUDE_CODE_TMPDIR: join(seed.root, 'claude-tmp') };
  return commonJs(seed);
}

test('a Claude subagent shows what its command prints and stops from its own row', async () => {
  const seed = seedClaudeGui();
  const app = await launchApp(seed);
  try {
    const page = await app.firstWindow(), gui = page.locator('.aya-conversation');
    const prompt = gui.getByRole('textbox', { name: 'Message Claude' });
    const turnStatus = gui.getByRole('status', { name: 'Turn status' });
    await expect(gui.locator('header').getByRole('status')).toHaveText('Ready');
    await prompt.fill('stoppable-agent'); await prompt.press('Enter');
    await expect(turnStatus).toHaveText('1 subagent working in the background…');
    const activity = gui.getByRole('region', { name: 'Tool activity details' });
    await gui.getByLabel('Tool activity', { exact: true }).click();
    await expect(activity).toContainText('◌ Subagent (general-purpose): Print ticks');
    // Its command's output streams into the row while it runs.
    await activity.getByText('Subagent (general-purpose): Print ticks').click();
    await expect(activity.locator('pre')).toContainText('Bash: Print ticks');
    await expect(activity.locator('pre')).toContainText('tick 3');
    await activity.getByRole('button', { name: 'Stop Subagent (general-purpose): Print ticks' }).click();
    await expect(activity).toContainText('■ Subagent (general-purpose): Print ticks');
    await expect(activity.getByRole('button', { name: /^Stop / })).toHaveCount(0);
    // Claude reports the stop in a reply of its own, and nothing is left working.
    await expect(gui.locator('article.assistant').last()).toContainText('The subagent was stopped.');
    await expect(turnStatus).toHaveText('Turn complete');
    await expect(gui.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0);
    const printed = await activity.locator('pre').textContent();
    await page.waitForTimeout(500);
    await expect(activity.locator('pre')).toHaveText(printed ?? '');
  } finally { await cleanUpSeeded(seed, app); }
});

test('Stop also stops a Claude background subagent after its turn ended', async () => {
  const seed = seedClaudeGui();
  const app = await launchApp(seed);
  try {
    const page = await app.firstWindow(), gui = page.locator('.aya-conversation');
    const prompt = gui.getByRole('textbox', { name: 'Message Claude' });
    const turnStatus = gui.getByRole('status', { name: 'Turn status' });
    await expect(gui.locator('header').getByRole('status')).toHaveText('Ready');
    await prompt.fill('stoppable-agent'); await prompt.press('Enter');
    await expect(turnStatus).toHaveText('1 subagent working in the background…');
    // The turn is over, but Stop stays while its subagent works.
    await gui.getByRole('button', { name: 'Stop', exact: true }).click();
    await expect(turnStatus).toHaveText('Turn complete');
    await expect(gui.getByText(/working in the background/)).toHaveCount(0);
    await gui.getByLabel('Tool activity', { exact: true }).click();
    await expect(gui.getByRole('region', { name: 'Tool activity details' })).toContainText('■ Subagent (general-purpose): Print ticks');
    await expect(gui.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0);
    await expect(gui.locator('article.assistant')).toHaveCount(1);
  } finally { await cleanUpSeeded(seed, app); }
});

test('a new turn keeps a running background subagent: its row, its Stop and the status count', async () => {
  const seed = seedClaudeGui();
  const app = await launchApp(seed);
  try {
    const page = await app.firstWindow(), gui = page.locator('.aya-conversation');
    const prompt = gui.getByRole('textbox', { name: 'Message Claude' });
    const turnStatus = gui.getByRole('status', { name: 'Turn status' });
    await expect(gui.locator('header').getByRole('status')).toHaveText('Ready');
    await prompt.fill('stoppable-agent'); await prompt.press('Enter');
    await expect(turnStatus).toHaveText('1 subagent working in the background…');
    await prompt.fill('continue'); await prompt.press('Enter');
    await expect(gui.locator('article.assistant').last()).toContainText('Continuing where I left off.');
    await expect(turnStatus).toHaveText('1 subagent working in the background…');
    await gui.getByLabel('Tool activity', { exact: true }).click();
    const activity = gui.getByRole('region', { name: 'Tool activity details' });
    await activity.getByRole('button', { name: 'Stop Subagent (general-purpose): Print ticks' }).click();
    await expect(activity).toContainText('■ Subagent (general-purpose): Print ticks');
    await expect(activity.getByText(/Subagent \(general-purpose\): Print ticks/)).toHaveCount(1);
    await expect(turnStatus).not.toHaveText(/working in the background/);
  } finally { await cleanUpSeeded(seed, app); }
});

test('restarting the agent session drops its pending approvals and interrupts its background subagents', async () => {
  const seed = seedClaudeGui();
  const app = await launchApp(seed);
  try {
    const page = await app.firstWindow(), gui = page.locator('.aya-conversation');
    const prompt = gui.getByRole('textbox', { name: 'Message Claude' });
    const turnStatus = gui.getByRole('status', { name: 'Turn status' });
    await expect(gui.locator('header').getByRole('status')).toHaveText('Ready');
    await prompt.fill('background-agent'); await prompt.press('Enter');
    const approval = gui.getByRole('group', { name: 'Approval required' });
    await expect(approval).toContainText('Requested by Subagent: Read a.txt');
    await gui.getByRole('button', { name: 'Restart agent session' }).click();
    await expect(approval).toHaveCount(0);
    await expect(gui.locator('.aya-gui-settings-message').filter({ hasText: 'Agent session restarted' })).toBeVisible();
    await expect(gui.locator('header').getByRole('status')).toHaveText('Ready');
    await expect(turnStatus).not.toHaveText(/working in the background/);
    await expect(gui.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0);
    await gui.getByLabel('Tool activity', { exact: true }).click();
    await expect(gui.getByRole('region', { name: 'Tool activity details' })).toContainText('■ Subagent (Explore): Read a.txt');
    // Nothing from the old session holds the queue: a new message starts a turn.
    await prompt.fill('continue'); await prompt.press('Enter');
    await expect(gui.locator('article.assistant').last()).toContainText('Continuing where I left off.');
  } finally { await cleanUpSeeded(seed, app); }
});

test('a Codex subagent runs while its thread works and stops from its own row', async () => {
  const seed = commonJs(seedCodexGui());
  const app = await launchApp(seed);
  try {
    const page = await app.firstWindow(), gui = page.locator('.aya-conversation');
    const prompt = gui.getByRole('textbox', { name: 'Message Codex' });
    const turnStatus = gui.getByRole('status', { name: 'Turn status' });
    await expect(gui.locator('header').getByRole('status')).toHaveText('Ready');
    await prompt.fill('subagent-runs'); await prompt.press('Enter');
    await expect(turnStatus).toHaveText('1 subagent working in the background…');
    const activity = gui.getByRole('region', { name: 'Tool activity details' });
    await gui.getByLabel('Tool activity', { exact: true }).click();
    await expect(activity).toContainText('◌ Subagent: Watch the build');
    await activity.getByRole('button', { name: 'Stop Subagent: Watch the build' }).click();
    await expect(activity).toContainText('■ Subagent: Watch the build');
    await expect(turnStatus).toHaveText('Turn complete');
  } finally { await cleanUpSeeded(seed, app); }
});

test('the parent shows a Codex child’s progress, and its own context can message and stop just that child', async () => {
  const seed = commonJs(seedCodexGui());
  const app = await launchApp(seed);
  try {
    const page = await app.firstWindow(), gui = page.locator('.aya-conversation');
    const parentPrompt = gui.getByRole('textbox', { name: 'Message Codex' });
    await expect(gui.locator('header').getByRole('status')).toHaveText('Ready');
    await parentPrompt.fill('subagent-context'); await parentPrompt.press('Enter');
    const subagents = gui.getByRole('region', { name: 'Subagents' });
    const child = subagents.getByRole('button', { name: 'Open subagent Watch the build' });
    const peer = subagents.getByRole('button', { name: 'Open subagent Check the fixtures' });
    await expect(child.getByRole('progressbar', { name: 'Suites checked' })).toHaveAttribute('value', '1');
    await expect(child).toContainText('Cold-start suite');
    await expect(peer).toContainText('Working');
    await expect(gui.getByRole('main').getByRole('progressbar')).toHaveCount(0);
    await parentPrompt.fill('Parent draft');
    await child.click();
    const context = gui.getByRole('dialog', { name: 'Subagent Watch the build' });
    await expect(context.getByText('I am checking the cold-start path.')).toBeVisible();
    await expect(context.locator('pre')).toContainText('suite 1 passed');
    await context.getByRole('textbox', { name: 'Message to subagent' }).fill('Please check Linux too');
    await context.getByRole('button', { name: 'Send message', exact: true }).click();
    await expect(context.getByText('Child received: Please check Linux too')).toBeVisible();
    await expect(context.getByRole('status')).toHaveText('Sent to subagent.');
    await expect(gui.locator('.aya-gui-messages').getByText(/Child received/)).toHaveCount(0);
    await app.evaluate(({ ipcMain }) => {
      const handlers = ipcMain as unknown as { _invokeHandlers: Map<string, (...args: unknown[]) => unknown> };
      const original = handlers._invokeHandlers.get('codex-gui')!;
      ipcMain.removeHandler('codex-gui');
      ipcMain.handle('codex-gui', (event, id, action, value) =>
        action === 'message-subagent' ? new Promise(() => {}) : original(event, id, action, value));
    });
    await context.getByRole('textbox', { name: 'Message to subagent' }).fill('Hold this reply');
    const send = context.getByRole('button', { name: 'Send message', exact: true });
    await send.click();
    await expect(send).toBeDisabled();
    await context.getByRole('button', { name: 'Stop subagent' }).click();
    await expect(context.getByText('Stopped', { exact: true })).toBeVisible();
    await expect(context.getByRole('textbox', { name: 'Message to subagent' })).toHaveCount(0);
    await context.getByRole('button', { name: 'Back to conversation' }).click();
    await expect(child).toContainText('Stopped');
    await expect(peer).toContainText('Working');
    await expect(parentPrompt).toHaveValue('Parent draft');
    // Only what is finished can be closed, and it stays closed when the agent process reports a new list.
    await expect(subagents.getByRole('button', { name: /^Close subagent/ })).toHaveCount(1);
    await subagents.getByRole('button', { name: 'Close subagent Watch the build' }).click();
    await expect(child).toHaveCount(0);
    await expect(peer).toBeFocused();
    await peer.click();
    await gui.getByRole('dialog').getByRole('button', { name: 'Stop subagent' }).click();
    await gui.getByRole('dialog').getByRole('button', { name: 'Back to conversation' }).click();
    await expect(peer).toContainText('Stopped');
    await expect(child).toHaveCount(0);
  } finally { await cleanUpSeeded(seed, app); }
});

test('all finished subagents close at once', async () => {
  const seed = commonJs(seedCodexGui());
  const app = await launchApp(seed);
  try {
    const page = await app.firstWindow(), gui = page.locator('.aya-conversation');
    const prompt = gui.getByRole('textbox', { name: 'Message Codex' });
    await expect(gui.locator('header').getByRole('status')).toHaveText('Ready');
    await prompt.fill('subagent-context'); await prompt.press('Enter');
    const subagents = gui.getByRole('region', { name: 'Subagents' });
    for (const name of ['Watch the build', 'Check the fixtures']) {
      const card = subagents.getByRole('button', { name: `Open subagent ${name}` });
      await expect(subagents.getByRole('button', { name: /finished$/ })).toHaveCount(0);
      await card.click();
      const context = gui.getByRole('dialog', { name: `Subagent ${name}` });
      await context.getByRole('button', { name: 'Stop subagent' }).click();
      await expect(context.getByText('Stopped', { exact: true })).toBeVisible();
      await context.getByRole('button', { name: 'Back to conversation' }).click();
      await expect(card).toContainText('Stopped');
    }
    await subagents.getByRole('button', { name: 'Close 2 finished' }).click();
    await expect(subagents).toHaveCount(0);
    await expect(prompt).toBeFocused();
  } finally { await cleanUpSeeded(seed, app); }
});

test('Claude reports subagent activity to the parent and accepts a request to forward a message', async () => {
  const seed = seedClaudeGui();
  const app = await launchApp(seed);
  try {
    const page = await app.firstWindow(), gui = page.locator('.aya-conversation');
    const parentPrompt = gui.getByRole('textbox', { name: 'Message Claude' });
    await expect(gui.locator('header').getByRole('status')).toHaveText('Ready');
    await parentPrompt.fill('stoppable-agent'); await parentPrompt.press('Enter');
    const child = gui.getByRole('button', { name: 'Open subagent Print ticks' });
    await expect(child).toContainText('2 of 5 checks finished');
    await child.click();
    const context = gui.getByRole('dialog', { name: 'Subagent Print ticks' });
    await expect(context.locator('pre')).toContainText('tick 1');
    await context.getByRole('textbox', { name: 'Message to subagent' }).fill('Include a summary');
    await context.getByRole('button', { name: 'Send via parent' }).click();
    await expect(context.getByRole('status')).toHaveText('Parent agent was asked to forward your message.');
    await expect(context.getByText('The subagent saw the forwarded message.')).toBeVisible();
    await context.getByRole('button', { name: 'Stop subagent' }).click();
    await expect(context.getByText('Stopped', { exact: true })).toBeVisible();
    await context.getByRole('button', { name: 'Close subagent' }).click();
    await expect(context).toHaveCount(0);
    await expect(gui.getByRole('region', { name: 'Subagents' })).toHaveCount(0);
    await expect(parentPrompt).toBeFocused();
  } finally { await cleanUpSeeded(seed, app); }
});

test('parent-owned Codex children use the parent’s message route', async () => {
  const seed = commonJs(seedCodexGui());
  const app = await launchApp(seed);
  try {
    const page = await app.firstWindow(), gui = page.locator('.aya-conversation');
    const prompt = gui.getByRole('textbox', { name: 'Message Codex' });
    await expect(gui.locator('header').getByRole('status')).toHaveText('Ready');
    await prompt.fill('subagent-parent-owned'); await prompt.press('Enter');
    await gui.getByRole('button', { name: 'Open subagent watch build' }).click();
    const context = gui.getByRole('dialog', { name: 'Subagent watch build' });
    await context.getByRole('textbox', { name: 'Message to subagent' }).fill('Please check Linux');
    await context.getByRole('button', { name: 'Send via parent' }).click();
    await expect(context.getByRole('status')).toHaveText('Parent agent was asked to forward your message.');
    await expect(context.getByText('I received the parent-owned message.')).toBeVisible();
  } finally { await cleanUpSeeded(seed, app); }
});
