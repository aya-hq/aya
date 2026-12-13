import { test, expect, launchApp, cleanUpSeeded, handleRendererDialogs } from './fixtures';
import { conversationLayouts, readyCodexGui, seedCodexGui } from './helpers/codex-gui';

for (const layout of conversationLayouts) {
  test(`restart a busy agent without losing the conversation or draft in ${layout}`, async () => {
    const seed = seedCodexGui();
    const app = await launchApp(seed);
    try {
      const { window, gui, prompt } = await readyCodexGui(app, layout);
      const restart = window.getByRole('button', { name: 'Restart agent session' });
      await expect(restart).toBeEnabled();
      const message = 'Stop the current turn and restart the agent session? Your conversation will resume.';
      const dialogs = await handleRendererDialogs(window, seed, { 'renderer.confirm': { message, response: false } });
      await prompt.fill('wait');
      await prompt.press('Enter');
      const stop = gui.getByRole('button', { name: 'Stop', exact: true });
      await expect(stop).toBeVisible();
      await prompt.fill('unfinished draft');
      await expect(restart).toBeEnabled();
      await restart.click();
      expect(await dialogs.read()).toHaveLength(1);
      await expect(stop).toBeVisible();
      await dialogs.respond('renderer.confirm', { message, response: true });
      await restart.click();
      await expect(gui.locator('.aya-gui-settings-message')).toContainText('Agent session restarted');
      await expect(stop).toHaveCount(0);
      await expect(prompt).toHaveValue('unfinished draft');
      await expect(gui.locator('article.user')).toContainText('wait');
      await prompt.fill('continue');
      await prompt.press('Enter');
      await expect(gui.locator('article.assistant').last()).toContainText('Continuing where I left off.');
    } finally { await cleanUpSeeded(seed, app); }
  });
}
