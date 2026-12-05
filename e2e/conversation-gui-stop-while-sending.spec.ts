import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanUpSeeded, closeAndWait, expect, launchApp, test } from './fixtures';
import { seedCodexGui } from './helpers/codex-gui';

test('Stop pressed while the message is still being sent stops the turn it starts', async () => {
  const seed = seedCodexGui();
  // A git that is slow while the flag file exists keeps the send in its snapshots before the turn.
  const shim = join(seed.root, 'slow-git');
  const slow = join(seed.root, 'slow-git-on');
  const git = execFileSync('/bin/sh', ['-c', 'command -v git']).toString().trim();
  mkdirSync(shim);
  writeFileSync(join(shim, 'git'), `#!/bin/sh\n[ -e '${slow}' ] && sleep 2\nexec '${git}' "$@"\n`, { mode: 0o755 });
  execFileSync(git, ['init', '-q'], { cwd: seed.projectDir });
  seed.launchEnv = { ...seed.launchEnv, PATH: `${shim}:${process.env.PATH}` };
  const app = await launchApp(seed);
  try {
    const window = await app.firstWindow();
    const gui = window.locator('.aya-conversation');
    await expect(gui.locator('header').getByRole('status')).toHaveText('Ready');
    writeFileSync(slow, '');
    const prompt = gui.getByRole('textbox', { name: 'Message Codex' });
    await prompt.fill('wait');
    await prompt.press('Enter');
    const turnStatus = gui.getByRole('status', { name: 'Turn status' });
    await expect(turnStatus).toHaveText('Codex is working…');
    await expect(gui.locator('article.user small')).toHaveText('YOU · Sending…');
    await gui.getByRole('button', { name: 'Stop', exact: true }).click();
    rmSync(slow);
    await expect(turnStatus).toHaveText('Interrupted', { timeout: 10_000 });
    await expect(turnStatus).toHaveAttribute('data-working', 'false');
  } finally {
    await closeAndWait(app);
    await cleanUpSeeded(seed);
  }
});
