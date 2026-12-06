import { useSyncExternalStore } from 'react';

function readPalette() {
  const style = getComputedStyle(document.documentElement);
  // Mermaid derives colors from hex values. Skins also use color-mix() for
  // their surface colors, so resolve those to sRGB before passing them along.
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  function color(token: string, fallback: string) {
    const value = style.getPropertyValue(token).trim();
    if (/^#[\da-f]{6}$/i.test(value)) return value.toLowerCase();
    if (!context || !CSS.supports('color', value)) return fallback;
    context.clearRect(0, 0, 1, 1);
    context.fillStyle = fallback;
    context.fillStyle = value;
    context.fillRect(0, 0, 1, 1);
    const [red, green, blue, alpha] = context.getImageData(0, 0, 1, 1).data;
    if (alpha !== 255) return fallback;
    return '#' + [red, green, blue].map(channel => channel.toString(16).padStart(2, '0')).join('');
  }

  return {
    darkMode: style.colorScheme === 'dark',
    background: color('--bg', '#ffffff'),
    surface: color('--bg-secondary', '#f0f2f6'),
    foreground: color('--fg-primary', '#31333f'),
    border: color('--border-strong', '#d0d4e0'),
    accent: color('--accent', '#40c463'),
    blue: color('--aya-syntax-number', '#0969da'),
    purple: color('--aya-syntax-purple', '#8250df'),
    red: color('--aya-syntax-keyword', '#cf222e'),
  };
}

export type DiagramPalette = ReturnType<typeof readPalette>;
let palette: DiagramPalette | null = null;
const listeners = new Set<() => void>();
let stopObserving: (() => void) | undefined;

function updatePalette() {
  const next = readPalette();
  if (JSON.stringify(next) === JSON.stringify(palette)) return;
  palette = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!stopObserving) {
    const observer = new MutationObserver(updatePalette);
    observer.observe(document.documentElement, { attributeFilter: ['data-theme', 'data-accent', 'style'] });
    const systemScheme = window.matchMedia('(prefers-color-scheme: dark)');
    systemScheme.addEventListener('change', updatePalette);
    stopObserving = () => {
      observer.disconnect();
      systemScheme.removeEventListener('change', updatePalette);
      palette = null;
    };
    updatePalette();
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size) return;
    stopObserving?.();
    stopObserving = undefined;
  };
}

// One observer and one palette read per theme change, shared by the whole chat.
export function useDiagramPalette() {
  return useSyncExternalStore(subscribe, () => palette);
}
