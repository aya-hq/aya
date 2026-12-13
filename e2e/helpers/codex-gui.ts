import { expect, type ElectronApplication } from '@playwright/test';
import { chmodSync, copyFileSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { seedEnv } from './seed';
import type { SeededEnv } from './seed';
import { LAYOUT_MODE_STORAGE_KEY } from '../../src/storage-keys';

export const conversationLayouts = ['classic', 'projects-left', 'stacked', 'tree'] as const;

/** Install a fake Codex binary (`fake`, from tests/helpers) into an isolated environment. */
export function installFakeCodexGui(seed: SeededEnv, fake = 'fake-codex-gui.cjs'): void {
  const bin = join(seed.root, 'gui-bin');
  mkdirSync(bin);
  copyFileSync(resolve('tests/helpers', fake), join(bin, 'codex'));
  chmodSync(join(bin, 'codex'), 0o755);
  seed.launchEnv = { AYA_E2E_CODEX_BIN: join(bin, 'codex') };
}

/** Create the standard single-tab Codex GUI environment, with the fake `fake` (see installFakeCodexGui). */
export function seedCodexGui(fake?: string): SeededEnv {
  const seed = seedEnv({ singleTab: { presetId: 'gui', name: 'Codex GUI' }, presetList: [{ id: 'gui', name: 'Codex GUI', icon: '◆', color: '', command: 'codex', agent: 'codex', interfaceMode: 'gui' }] });
  installFakeCodexGui(seed, fake);
  return seed;
}

/** The Codex conversation of a launched app, once it reports Ready. */
export async function readyCodexGui(app: ElectronApplication, layout: typeof conversationLayouts[number] = 'classic') {
  const window = await app.firstWindow(), gui = window.locator('.aya-conversation');
  await expect(gui.locator('header').getByRole('status')).toHaveText('Ready');
  if (layout !== 'classic') {
    await window.evaluate(([key, mode]) => localStorage.setItem(key, mode), [LAYOUT_MODE_STORAGE_KEY, layout]);
    await window.reload();
    await expect(window.locator('.aya-gui-header').getByRole('status')).toHaveText('Ready');
  }
  return { window, gui, prompt: gui.getByRole('textbox', { name: 'Message Codex' }) };
}
