import { test, expect, launchApp, cleanUpSeeded } from './fixtures';
import { seedEnv } from './helpers/seed';
import { copyFileSync, chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

// The composer's richer input: the agent's own / commands, @ for workspace files, and rich text pasted as Markdown.
function seedClaudeGui() {
  const seed = seedEnv({ singleTab: { presetId: 'gui', name: 'Claude GUI' }, presetList: [
    { id: 'gui', name: 'Claude GUI', icon: '✦', color: '', command: 'claude', agent: 'claude', interfaceMode: 'gui' },
  ] });
  const bin = join(seed.root, 'input-test-bin'); mkdirSync(bin);
  copyFileSync(resolve('tests/helpers/fake-claude-gui.cjs'), join(bin, 'claude'));
  chmodSync(join(bin, 'claude'), 0o755);
  writeFileSync(join(bin, 'package.json'), '{"type":"commonjs"}');
  seed.launchEnv = { AYA_E2E_CLAUDE_BIN: join(bin, 'claude') };
  mkdirSync(join(seed.projectDir, 'src'), { recursive: true });
  for (const file of ['src/alpha.ts', 'src/beta.ts', 'README.md']) writeFileSync(join(seed.projectDir, file), '');
  return seed;
}

// A 1x1 PNG and a 1x1 GIF, as a screenshot or a browser would put them on the clipboard or in a drag.
const PNG_1PX = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const GIF_1PX = 'R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==';

async function paste(prompt: import('@playwright/test').Locator, data: { plain?: string; html?: string; image?: boolean; picture?: { name: string; type: string; base64: string } }) {
  await prompt.evaluate((el, data) => {
    const transfer = new DataTransfer();
    if (data.html) transfer.setData('text/html', data.html);
    if (data.plain) transfer.setData('text/plain', data.plain);
    if (data.image) transfer.items.add(new File([new Uint8Array([137, 80, 78, 71])], 'slide.png', { type: 'image/png' }));
    if (data.picture) transfer.items.add(new File([Uint8Array.from(atob(data.picture.base64), c => c.charCodeAt(0))], data.picture.name, { type: data.picture.type }));
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }));
  }, data);
}

test('pictures without a file of their own attach: a screenshot on the clipboard, a browser image copied or dragged, a GIF', async () => {
  const seed = seedClaudeGui();
  const app = await launchApp(seed);
  try {
    const page = await app.firstWindow(), gui = page.locator('.aya-conversation');
    await expect(gui.locator('header').getByRole('status')).toHaveText('Ready');
    const prompt = gui.getByRole('textbox', { name: 'Message Claude' });
    const chips = gui.locator('.aya-gui-attachments > span');
    // macOS Cmd+Ctrl+Shift+4: only a picture on the clipboard.
    await paste(prompt, { picture: { name: 'image.png', type: 'image/png', base64: PNG_1PX } });
    await expect(chips).toHaveCount(1);
    await expect(chips.first()).toContainText(/image-\w{4}\.png/);
    // A browser's Copy Image also puts the picture's address on the clipboard as text: the picture wins.
    await paste(prompt, { plain: 'https://example.com/cat.png', html: '<img src="https://example.com/cat.png">', picture: { name: 'cat.png', type: 'image/png', base64: PNG_1PX } });
    await expect(chips).toHaveCount(2);
    await expect(prompt).toHaveValue('');
    // A picture dragged out of a web page has no path; a GIF becomes a PNG.
    await gui.evaluate((el, base64) => {
      const transfer = new DataTransfer();
      transfer.items.add(new File([Uint8Array.from(atob(base64), c => c.charCodeAt(0))], 'anim.gif', { type: 'image/gif' }));
      el.dispatchEvent(new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true }));
    }, GIF_1PX);
    await expect(chips).toHaveCount(3);
    await expect(chips.nth(2)).toContainText(/anim-\w{4}\.png/);
    // A web page that hands over only an <img> with the picture inline; a dragged link stays a link.
    await gui.evaluate((el, base64) => {
      const transfer = new DataTransfer();
      transfer.setData('text/html', `<img src="data:image/png;base64,${base64}">`);
      el.dispatchEvent(new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true }));
      const link = new DataTransfer();
      link.setData('text/uri-list', 'https://example.com/docs');
      link.setData('text/html', '<a href="https://example.com/docs">docs</a>');
      el.dispatchEvent(new DragEvent('drop', { dataTransfer: link, bubbles: true, cancelable: true }));
    }, PNG_1PX);
    await expect(chips).toHaveCount(4);
    await expect(gui.getByRole('alert')).toHaveCount(0);
    // They are sent as images: Claude gets three image blocks with the message.
    await page.evaluate(() => {
      const state = window as unknown as { turns: unknown[]; ayaGui: { onEvent: (id: string, fn: (event: { method: string; params: unknown }) => void) => void } };
      state.turns = [];
      state.ayaGui.onEvent('tab-left', event => { if (event.method === 'fixture/turn') state.turns.push(event.params); });
    });
    await prompt.fill('what is in these?'); await prompt.press('Enter');
    await expect(chips).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => {
      const turns = (window as unknown as { turns: Array<{ content: Array<{ type: string }> }> }).turns;
      return turns.at(-1)?.content.filter(block => block.type === 'image').length ?? 0;
    })).toBe(4);
    await expect(gui.locator('article.user').last()).toContainText('what is in these?');
  } finally {
    await app.close();
    cleanUpSeeded(seed);
  }
});

test('Claude: its own commands in the / menu run in the agent; @ picks a workspace file; rich text pastes as Markdown', async () => {
  const seed = seedClaudeGui();
  const app = await launchApp(seed);
  try {
    const page = await app.firstWindow(), gui = page.locator('.aya-conversation');
    await expect(gui.locator('header').getByRole('status')).toHaveText('Ready');
    const prompt = gui.getByRole('textbox', { name: 'Message Claude' });

    // Aya's commands, then the agent's own (internal ones left out), then skills, each marked with where it runs.
    await prompt.fill('/');
    const commands = gui.getByRole('listbox', { name: 'Commands' });
    await expect(commands.getByRole('option', { name: /^\/help/ })).toContainText('Aya');
    await expect(commands.getByRole('option', { name: /^\/fake-context/ })).toContainText('agent');
    await expect(commands.getByRole('option', { name: /__internal/ })).toHaveCount(0);
    // Walking down past the last visible command scrolls the list, so the highlighted one stays in view.
    await prompt.fill('/');
    const visible = async () => commands.evaluate(list => {
      const option = list.querySelector('[aria-selected="true"]') as HTMLElement, a = option.getBoundingClientRect(), b = list.getBoundingClientRect();
      return a.top >= b.top - 1 && a.bottom <= b.bottom + 1;
    });
    const total = await commands.getByRole('option').count();
    for (let i = 0; i < total - 1; i++) { await prompt.press('ArrowDown'); expect(await visible(), `option ${i + 1}`).toBe(true); }
    expect(await commands.evaluate(list => list.scrollTop)).toBeGreaterThan(0);
    // Wrapping to the first scrolls back up.
    await prompt.press('ArrowDown');
    expect(await visible()).toBe(true);
    await prompt.fill('/fake-c');
    await expect(commands.getByRole('option')).toHaveCount(1);
    await prompt.press('Tab');
    await expect(prompt).toHaveValue('/fake-context ');
    await prompt.press('Enter');
    await expect(gui.locator('article').filter({ hasText: 'Context Usage: 12k of 200k tokens' })).toBeVisible();
    await expect(gui.getByRole('alert')).toHaveCount(0);

    // @ lists the workspace's files; Tab inserts the path, the menu closes, and typing goes on after it.
    await prompt.fill('');
    await prompt.pressSequentially('look at @alp');
    const files = gui.getByRole('listbox', { name: 'Files' });
    await expect(files.getByRole('option')).toHaveText(['alpha.tssrc']);
    await prompt.press('Tab');
    await expect(prompt).toHaveValue('look at @src/alpha.ts ');
    await expect(files).toHaveCount(0);
    // Escape closes the menu for this draft; an e-mail address opens none.
    await prompt.pressSequentially('and @');
    await expect(files.getByRole('option')).toHaveCount(3);
    await prompt.press('Escape');
    await expect(files).toHaveCount(0);
    await prompt.fill('mail me@example.com');
    await expect(files).toHaveCount(0);
    // @ Context offers the same file menu.
    await prompt.fill('see');
    await gui.getByRole('button', { name: '@ Context' }).click();
    await gui.getByRole('menuitem', { name: /A workspace file/ }).click();
    await expect(prompt).toHaveValue('see @');
    await expect(files.getByRole('option')).toHaveCount(3);
    await prompt.press('Escape');
    // The box grows with a long draft, up to part of the window.
    const short = (await prompt.boundingBox())!.height;
    await prompt.fill(Array.from({ length: 12 }, (_, i) => `line ${i}`).join('\n'));
    await expect.poll(async () => (await prompt.boundingBox())!.height).toBeGreaterThan(short + 60);

    // A web page's links and lists keep their structure; Undo takes the paste back.
    await prompt.fill('');
    await paste(prompt, { plain: 'Read the docs\none\ntwo', html: '<p>Read <a href="https://example.com/docs">the docs</a></p><ul><li>one</li><li>two</li></ul>' });
    await expect(prompt).toHaveValue('Read [the docs](https://example.com/docs)\n\n- one\n- two');
    await prompt.press('ControlOrMeta+z');
    await expect(prompt).toHaveValue('');
    // Text an office app also offers as a picture stays text: no attachment.
    await prompt.fill('');
    await paste(prompt, { plain: 'Quarterly report', html: '<p><b>Quarterly</b> report</p>', image: true });
    await expect(prompt).toHaveValue('**Quarterly** report');
    await expect(gui.locator('.aya-gui-attachments')).toHaveCount(0);
  } finally {
    await app.close();
    cleanUpSeeded(seed);
  }
});
