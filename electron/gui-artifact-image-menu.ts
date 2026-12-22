import { BrowserWindow, Menu, dialog, type WebContents } from 'electron';
import { writeFile } from 'node:fs/promises';
import type { GuiArtifact } from '../shared/codex-gui';
import { exportArtifactMedia } from './gui-artifact-media';

export async function saveGuiArtifact(artifact: GuiArtifact, contents: WebContents) {
  if (artifact.kind !== 'html' && artifact.kind !== 'image') throw Error('Only widgets and graphics can be saved');
  const extension = artifact.kind === 'html' ? 'html' : artifact.dataUrl.startsWith('data:image/svg+xml') ? 'svg' : artifact.dataUrl.startsWith('data:image/jpeg') ? 'jpg' : artifact.dataUrl.startsWith('data:image/webp') ? 'webp' : 'png';
  const owner = BrowserWindow.fromWebContents(contents);
  if (!owner) throw Error('Window is closed');
  const result = await dialog.showSaveDialog(owner, { defaultPath: `${artifact.title.replace(/[^a-z0-9_-]/gi, '-').slice(0, 80)}.${extension}`, filters: [{ name: 'Artifact', extensions: [extension] }] });
  if (result.canceled || !result.filePath) return false;
  await writeFile(result.filePath, artifact.kind === 'html' ? await exportArtifactMedia(artifact.html, artifact.media || [], result.filePath) : Buffer.from(artifact.dataUrl.split(',')[1], 'base64'));
  return true;
}

const DATA_IMAGE = /^data:(image\/(png|jpeg|gif|webp|svg\+xml));base64,([A-Za-z0-9+/=]+)$/i;
const EXTENSIONS: Record<string, string> = { png: 'png', jpeg: 'jpg', gif: 'gif', webp: 'webp', 'svg+xml': 'svg' };

/** A picture shown in a conversation (a workspace file or an embedded image) as the file a Save dialog writes. */
export function conversationImageFile(url: string, label: string): { name: string; extension: string; bytes: Buffer } | null {
  const match = DATA_IMAGE.exec(url);
  if (!match) return null;
  const extension = EXTENSIONS[match[2].toLowerCase()];
  const base = label.replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[^\p{L}\p{N}_-]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'image';
  return { name: `${base}.${extension}`, extension, bytes: Buffer.from(match[3], 'base64') };
}

async function saveConversationImage(file: { name: string; extension: string; bytes: Buffer }, contents: WebContents) {
  const owner = BrowserWindow.fromWebContents(contents);
  if (!owner) throw Error('Window is closed');
  const result = await dialog.showSaveDialog(owner, { defaultPath: file.name, filters: [{ name: 'Image', extensions: [file.extension] }] });
  if (result.canceled || !result.filePath) return false;
  await writeFile(result.filePath, file.bytes);
  return true;
}

type FindImage = (url: string) => GuiArtifact | undefined | Promise<GuiArtifact | undefined>;
const imageFinders = new WeakMap<WebContents, FindImage[]>();

/** Copy and Save for a picture: an artifact's, or one a conversation shows (an image Aya loaded as a data URL).
 *  Chromium copies the rendered image, including SVG, into the native clipboard. */
export function installArtifactImageMenu(contents: WebContents, findImage?: FindImage) {
  const installed = imageFinders.has(contents);
  const finders = imageFinders.get(contents) ?? [];
  if (findImage) finders.push(findImage);
  imageFinders.set(contents, finders);
  // One menu per window, however many views in it show pictures.
  if (installed) return;
  contents.on('context-menu', (_event, params) => {
    void (async () => {
    if (params.mediaType !== 'image') return;
    let artifact: GuiArtifact | undefined;
    for (const find of imageFinders.get(contents) ?? []) if ((artifact = await find(params.srcURL))) break;
    const shown = artifact?.kind === 'image' ? null : conversationImageFile(params.srcURL, (params as { altText?: string }).altText || params.titleText || '');
    const owner = BrowserWindow.fromWebContents(contents);
    if ((artifact?.kind !== 'image' && !shown) || !owner || contents.isDestroyed()) return;
    const failed = (error: unknown) => { if (!owner.isDestroyed()) void dialog.showMessageBox(owner, { type: 'error', message: 'Could not save image', detail: error instanceof Error ? error.message : String(error) }); };
    Menu.buildFromTemplate([
      { label: 'Copy image', click: () => { if (!contents.isDestroyed()) contents.copyImageAt(params.x, params.y); } },
      { label: 'Save image…', click: () => { void (artifact?.kind === 'image' ? saveGuiArtifact(artifact, contents) : saveConversationImage(shown!, contents)).catch(failed); } },
    ]).popup({ window: owner });
    })().catch(error => console.warn('Artifact image menu failed', error));
  });
}
