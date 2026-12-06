import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanUpSeeded, closeAndWait, expect, launchApp, test } from './fixtures';
import { seedCodexGui } from './helpers/codex-gui';
import { loginPathFront } from './helpers/seed';

test('Stop pressed while the message is still being sent stops the turn it starts', async () => {
  const seed = seedCodexGui();
  // Once the flag file exists, git says it was called and holds until released, which keeps the send in its snapshots
  // for as long as Aya waits for them before a turn (SEND_WAIT_MS).
  const shim = join(seed.root, 'slow-git');
  const [slow, entered, release] = ['slow-git-on', 'slow-git-entered', 'slow-git-release'].map(name => join(seed.root, name));
  const git = execFileSync('/bin/sh', ['-c', 'command -v git']).toString().trim();
  mkdirSync(shim);
  writeFileSync(join(shim, 'git'), `#!/bin/sh\nif [ -e '${slow}' ]; then touch '${entered}'; while [ ! -e '${release}' ]; do sleep 0.05; done; fi\nexec '${git}' "$@"\n`, { mode: 0o755 });
  execFileSync(git, ['init', '-q'], { cwd: seed.projectDir });
  // Aya runs git with the login shell's PATH, read from the seeded home.
  for (const [file, text] of Object.entries(loginPathFront(shim))) writeFileSync(join(seed.root, 'home', file), text);
  seed.launchEnv = { ...seed.launchEnv, HOME: join(seed.root, 'home') };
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
    await expect.poll(() => existsSync(entered), { intervals: [10] }).toBe(true);
    await expect(gui.locator('article.user small')).toHaveText('YOU · Sending…');
    await gui.getByRole('button', { name: 'Stop', exact: true }).click();
    writeFileSync(release, '');
    await expect(turnStatus).toHaveText('Interrupted');
    await expect(turnStatus).toHaveAttribute('data-working', 'false');
  } finally {
    await closeAndWait(app);
    await cleanUpSeeded(seed);
  }
});
