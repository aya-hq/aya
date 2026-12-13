import { test, expect, launchApp, cleanUpSeeded } from './fixtures';
import { seedCodexGui } from './helpers/codex-gui';
import { fireShortcut } from './helpers/shortcut';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

const marker = (title: string) => `::browser-complete{title=${JSON.stringify(title)}}`;

test('browser completion renders in chat, preserves literal examples, and survives reload and find', async () => {
  const seed = seedCodexGui();
  const title = 'Sprawdziłem działające okno Aya';
  const literalTitle = 'Title **with Markdown** and <script>window.injected = true</script>';
  writeFileSync(join(seed.projectDir, 'inline-output.md'), [
    marker(title),
    '**Before**\n' + marker(literalTitle) + '\nAfter.',
    '```text\n' + marker('Code example') + '\n```',
    '`' + marker('Inline example') + '`',
    '> ' + marker('Quoted example'),
    '::browser-unknown{title="Unknown directive"}',
  ].join('\n\n'));
  const app = await launchApp(seed);
  try {
    const page = await app.firstWindow(), gui = page.locator('.aya-conversation');
    await expect(gui.locator('header').getByRole('status')).toHaveText('Ready');
    const prompt = gui.getByRole('textbox', { name: 'Message Codex' });
    await prompt.fill('inline-output'); await prompt.press('Enter');
    const cards = gui.getByRole('note', { name: 'Browser task completed' });
    await expect(cards).toHaveCount(2);
    await expect(cards.first()).toContainText(title);
    await expect(cards.nth(1).locator('strong')).toHaveText(literalTitle);
    await expect(cards.nth(1).locator('script,a')).toHaveCount(0);
    expect(await page.evaluate(() => (window as unknown as { injected?: boolean }).injected)).toBeUndefined();
    await expect(gui.locator('.aya-chat-code code')).toHaveText(marker('Code example'));
    await expect(gui.locator('blockquote')).toContainText(marker('Quoted example'));
    await expect(gui.locator('article.assistant')).toContainText('::browser-unknown');
    await expect(gui.locator('article.assistant')).not.toContainText(marker(title));
    await expect(gui.getByRole('status', { name: 'Conversation save status' })).toHaveText('Saved locally');
    await page.reload();
    await expect(cards).toHaveCount(2);
    await fireShortcut(app, 'find-in-pane');
    await gui.getByRole('searchbox', { name: 'Find in conversation' }).fill(title);
    await expect(gui.getByRole('status', { name: 'Find results' })).toHaveText('1 of 1');
  } finally { await cleanUpSeeded(seed, app); }
});

test('a streamed browser marker becomes one completion card when its title arrives', async () => {
  const seed = seedCodexGui(), app = await launchApp(seed);
  try {
    const page = await app.firstWindow(), gui = page.locator('.aya-conversation');
    await expect(gui.locator('header').getByRole('status')).toHaveText('Ready');
    const delta = (text: string) => app.evaluate(({ BrowserWindow }, delta) => {
      BrowserWindow.getAllWindows()[0].webContents.send('codex-gui:event', 'tab-left', {
        method: 'item/agentMessage/delta', params: { itemId: 'browser-stream', delta },
      });
    }, text);
    await delta('::browser-complete{title="Sprawdziłem ');
    await expect(gui.locator('article.assistant')).toHaveCount(1);
    await delta('okno Aya"}');
    await expect(gui.getByRole('note', { name: 'Browser task completed' })).toHaveCount(1);
    await expect(gui.getByRole('note')).toContainText('Sprawdziłem okno Aya');
    await expect(gui.locator('article.assistant')).not.toContainText('::browser-complete');
  } finally { await cleanUpSeeded(seed, app); }
});
