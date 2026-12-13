import { test, expect, launchApp, cleanUpSeeded } from './fixtures';
import { conversationLayouts, readyCodexGui, seedCodexGui } from './helpers/codex-gui';

for (const layout of [...conversationLayouts, 'split'] as const) {
  test(`a long approval can be read, allowed and declined in a short ${layout} pane`, async ({}, info) => {
    const seed = seedCodexGui();
    const app = await launchApp(seed);
    try {
      const { window, gui, prompt } = await readyCodexGui(app, layout === 'split' ? 'classic' : layout);
      if (layout === 'split') {
        await window.getByTestId('sidebar-terminal').click({ button: 'right' });
        await window.getByRole('menuitem', { name: 'Split below' }).click();
        await expect(window.locator('.aya-pane-empty')).toBeVisible();
      }
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(880, 500));
      const approval = gui.getByRole('group', { name: 'Approval required' });
      const command = approval.locator('pre');
      for (const [label, decision] of [['Allow once', 'accept'], ['Decline', 'decline']]) {
        await prompt.fill(decision === 'accept' ? 'long-approval' : 'long-reason');
        await prompt.press('Enter');
        await expect(command).toContainText('echo step-100');
        await expect(command).toBeInViewport({ ratio: 1 });
        await command.hover();
        await window.mouse.wheel(0, 3000);
        await expect.poll(() => command.evaluate(el => el.scrollTop > 0 && el.scrollTop + el.clientHeight >= el.scrollHeight - 1)).toBe(true);
        if (layout === 'split') {
          await approval.getByText('Approval required', { exact: true }).hover();
          await window.mouse.wheel(0, 40);
        }
        const button = approval.getByRole('button', { name: label, exact: true });
        await expect(button).toBeInViewport({ ratio: 1 });
        if (decision === 'accept') await window.screenshot({ path: info.outputPath('approval.png'), scale: 'css' });
        await button.click();
        await expect(approval).toHaveCount(0);
        await expect(gui.locator('article.assistant').last()).toContainText(decision);
      }
    } finally { await cleanUpSeeded(seed, app); }
  });
}
