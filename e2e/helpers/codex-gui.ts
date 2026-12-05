import { expect, type ElectronApplication } from '@playwright/test';
import { chmodSync, copyFileSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { seedEnv } from './seed';
import type { SeededEnv } from './seed';

const FAKE_GUI = { codex: 'AYA_E2E_CODEX_BIN', claude: 'AYA_E2E_CLAUDE_BIN' } as const;

/** Install the fake GUI binary of `agent` into an isolated environment, keeping the seed's launch env. */
export function installFakeGui(seed: SeededEnv, agent: keyof typeof FAKE_GUI = 'codex'): void {
  const bin = join(seed.root, 'gui-bin');
  mkdirSync(bin, { recursive: true });
  copyFileSync(resolve(`tests/helpers/fake-${agent}-gui.cjs`), join(bin, agent));
  chmodSync(join(bin, agent), 0o755);
  seed.launchEnv = { ...seed.launchEnv, [FAKE_GUI[agent]]: join(bin, agent) };
}

/** Create the standard single-tab Codex GUI environment. */
export function seedCodexGui(): SeededEnv {
  const seed = seedEnv({ singleTab: { presetId: 'gui', name: 'Codex GUI' }, presetList: [{ id: 'gui', name: 'Codex GUI', icon: '◆', color: '', command: 'codex', agent: 'codex', interfaceMode: 'gui' }] });
  installFakeGui(seed);
  return seed;
}

/** The Codex conversation of a launched app, once it reports Ready. */
export async function readyCodexGui(app: ElectronApplication) {
  const window = await app.firstWindow(), gui = window.locator('.aya-conversation');
  await expect(gui.locator('header').getByRole('status')).toHaveText('Ready');
  return { window, gui, prompt: gui.getByRole('textbox', { name: 'Message Codex' }) };
}
