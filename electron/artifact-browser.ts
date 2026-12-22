// Opens an artifact in the system browser: a self-contained copy under AYA_HOME/artifact-previews.
import { createHash } from 'node:crypto';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { GuiArtifact } from '../shared/codex-gui';
import { writeFileAtomic } from './atomic-write';
import { exportArtifactMedia } from './gui-artifact-media';
import { AYA_HOME } from './paths';

export async function openArtifactInBrowser(artifact: GuiArtifact, openExternal: (url: string) => Promise<void>): Promise<void> {
  if (artifact.kind !== 'html' && artifact.kind !== 'image') throw Error('This artifact has no browser preview');
  const escape = (text: string) => text.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);
  const previewFile = path.join(AYA_HOME, 'artifact-previews', createHash('sha256').update(JSON.stringify(artifact)).digest('hex') + '.html');
  const content = artifact.kind === 'html' ? await exportArtifactMedia(artifact.html, artifact.media || [], previewFile) : `<img alt="${escape(artifact.title)}" src="${escape(artifact.dataUrl)}" style="max-width:100%;height:auto">`;
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data:; media-src 'self' data: blob:; font-src data:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"><title>${escape(artifact.title)}</title><style>body{margin:0;padding:24px;background:#10151e;color:#dce3ef;font:14px system-ui}#aya-follow-up{position:fixed;bottom:16px;left:16px;right:16px;padding:12px;background:#1b2231;color:#dce3ef;white-space:pre-wrap;border:1px solid #b9a6f7;border-radius:8px}</style><script>window.ayaWidget=Object.freeze({suggest(text){let node=document.getElementById('aya-follow-up');if(!node){node=document.createElement('div');node.id='aya-follow-up';document.body.append(node)}node.textContent='Copy this suggestion into Aya:\\n'+String(text).slice(0,4000);}});</script></head><body>${content}</body></html>`;
  const file = previewFile;
  await writeFileAtomic(file, html, 0o600);
  await openExternal(pathToFileURL(file).href);
}
