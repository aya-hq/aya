// Not run: `npm run typecheck` fails here once the shared GUI action map stops refusing a misspelt action, a payload
// of the wrong type or a result read as the wrong type (each @ts-expect-error below would then be unused).
import type { GuiPaneInvoke } from '../shared/gui-actions.cjs';

export async function misuses(invoke: GuiPaneInvoke) {
  // @ts-expect-error: there is no action "lod"
  await invoke('lod', { cwd: '/' });
  // @ts-expect-error: a binding's cwd is a string
  await invoke('load', { cwd: 1 });
  // @ts-expect-error: send takes an object with the text
  await invoke('send', 'hello');
  // @ts-expect-error: paste-text needs its text
  await invoke('paste-text');
  // @ts-expect-error: models takes no payload
  await invoke('models', 'all');
  // @ts-expect-error: artifact-search answers artifact ids, not numbers
  const ids: number[] = await invoke('artifact-search', 'chart');
  return ids;
}
