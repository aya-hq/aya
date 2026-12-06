import { memo, useEffect, useState } from 'react';
import { useDiagramPalette, type DiagramPalette } from '../hooks/useDiagramPalette';
import { ConversationCodeBlock } from './ConversationCodeBlock';
import { ConversationImage } from './WorkspaceImage';

let renderer: Promise<typeof import('mermaid')['default']> | undefined;
let activePalette: DiagramPalette | undefined;
let renderQueue = Promise.resolve();
let nextId = 0;
const cache = new Map<string, Promise<string>>();

function diagramTheme({ darkMode, background, surface, foreground, border, accent, blue, purple, red }: DiagramPalette) {
  return {
    darkMode, background,
    primaryColor: surface,
    primaryTextColor: foreground,
    primaryBorderColor: accent,
    secondaryColor: surface,
    secondaryTextColor: foreground,
    secondaryBorderColor: border,
    tertiaryColor: background,
    tertiaryTextColor: foreground,
    tertiaryBorderColor: border,
    lineColor: foreground,
    arrowheadColor: foreground,
    edgeLabelBackground: background,
    noteBkgColor: surface,
    noteTextColor: foreground,
    noteBorderColor: border,
    useGradient: false,
    pie1: accent,
    pie2: blue,
    pie3: purple,
    pie4: red,
    pieOpacity: '0.4',
    pieTitleTextColor: foreground,
    pieLegendTextColor: foreground,
    pieStrokeColor: background,
    pieOuterStrokeColor: border,
    xyChart: { plotColorPalette: [accent, blue, purple, red].join(',') },
  };
}

function renderDiagram(source: string, palette: DiagramPalette): Promise<string> {
  const key = JSON.stringify([palette, source]);
  const cached = cache.get(key);
  if (cached) return cached;
  // Mermaid's configuration is global. Do not change it while a render is
  // still in flight, even if the user switches theme partway through it.
  const result = renderQueue.then(async () => {
    renderer ??= import('mermaid').then(module => module.default);
    const mermaid = await renderer;
    if (activePalette !== palette) {
      mermaid.initialize({
        startOnLoad: false, securityLevel: 'strict', theme: 'base',
        themeVariables: diagramTheme(palette),
        suppressErrorRendering: true, maxTextSize: 50_000, maxEdges: 500,
        htmlLabels: false,
        secure: ['secure', 'securityLevel', 'startOnLoad', 'maxTextSize', 'maxEdges', 'suppressErrorRendering', 'dompurifyConfig', 'htmlLabels', 'flowchart'],
        flowchart: { htmlLabels: false },
      });
      activePalette = palette;
    }
    const container = document.createElement('div');
    container.style.cssText = 'position:fixed;left:-100000px;top:0;visibility:hidden;pointer-events:none';
    container.setAttribute('aria-hidden', 'true');
    document.body.append(container);
    try {
      const { svg } = await mermaid.render(`aya-diagram-${++nextId}`, source, container);
      // SVG used as an image cannot execute scripts, follow links or load
      // external subresources. Never mount generated markup in the chat DOM.
      const document = new DOMParser().parseFromString(svg, 'image/svg+xml');
      const root = document.documentElement;
      // Mermaid's percentage width works in the DOM, but an <img> needs an
      // intrinsic size. Otherwise a two-node graph expands to the pane width.
      const bounds = root.getAttribute('viewBox')?.trim().split(/[\s,]+/).map(Number);
      if (bounds?.length === 4 && bounds.every(Number.isFinite) && bounds[2] > 0 && bounds[3] > 0) {
        root.setAttribute('width', String(Math.ceil(bounds[2])));
        root.setAttribute('height', String(Math.ceil(bounds[3])));
      }
      // The SVG image has its own document. Keep the canvas color with it,
      // including when the image is shown in the enlarged preview.
      root.style.backgroundColor = palette.background;
      return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(root))}`;
    } finally { container.remove(); }
  });
  renderQueue = result.then(() => {}, () => {});
  cache.set(key, result);
  if (cache.size > 32) cache.delete(cache.keys().next().value!);
  void result.catch(() => { if (cache.get(key) === result) cache.delete(key); });
  return result;
}

export const ConversationDiagram = memo(function ConversationDiagram({ source }: { source: string }) {
  return <DiagramSource key={source} source={source} />;
});

function DiagramSource({ source }: { source: string }) {
  const palette = useDiagramPalette();
  const [image, setImage] = useState('');
  const [error, setError] = useState('');
  const [showSource, setShowSource] = useState(false);
  useEffect(() => {
    if (!palette) return;
    let active = true;
    // Avoid parsing every token while a fenced block is still streaming.
    const timer = setTimeout(() => {
      if (source.length > 50_000) { setError('Diagram is too large to preview.'); return; }
      void renderDiagram(source, palette).then(
        value => { if (active) { setImage(value); setError(''); } },
        () => { if (active) setError('Cannot preview this Mermaid diagram. The source is shown below.'); },
      );
    }, 250);
    return () => { active = false; clearTimeout(timer); };
  }, [source, palette]);
  return <div className="aya-chat-diagram">
    <div className="aya-chat-block-toolbar"><span>Mermaid</span>{!error && <button type="button" aria-expanded={showSource} onClick={() => setShowSource(value => !value)}>{showSource ? 'Hide source' : 'Show source'}</button>}</div>
    {error ? <p role="status">{error}</p> : image ? <div className="aya-chat-diagram-preview"><ConversationImage src={image} alt="Mermaid diagram" /></div> : <p role="status">Rendering diagram…</p>}
    {(showSource || error) && <ConversationCodeBlock source={source} language="mermaid" />}
  </div>;
}
