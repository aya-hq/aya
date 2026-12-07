import { enumPreference } from "./preference-codecs";
import { usePersistentPreference } from "./hooks/usePersistentPreference";
import type { OmarchyPalette } from "./types";

export const studioPresets = {
  Paper:    { background: "#faf9f5", foreground: "#242c29", muted: "#52615a", accent: "#286859", dark: false },
  Mist:     { background: "#f3f6f7", foreground: "#232e34", muted: "#536369", accent: "#365f98", dark: false },
  Linen:    { background: "#fbf3e8", foreground: "#352922", muted: "#73604e", accent: "#984c30", dark: false },
  Sage:     { background: "#eef3e9", foreground: "#263128", muted: "#536550", accent: "#47672f", dark: false },
  Lilac:    { background: "#f5f0f8", foreground: "#312a36", muted: "#6b5b72", accent: "#805084", dark: false },
  Graphite: { background: "#242a2c", foreground: "#eff1ed", muted: "#b4c1b9", accent: "#87cfb8", dark: true },
  Midnight: { background: "#192333", foreground: "#e6edf9", muted: "#a9bad1", accent: "#99baff", dark: true },
  Ember:    { background: "#302522", foreground: "#f7e9dc", muted: "#cab3a2", accent: "#f2ae74", dark: true },
  Plum:     { background: "#2e2432", foreground: "#f6eaf5", muted: "#c5b0c5", accent: "#e7a6cd", dark: true },
} as const;
export type StudioBase = keyof typeof studioPresets;
export const studioBases = Object.keys(studioPresets) as StudioBase[];
const basePreference = enumPreference(studioBases, "Paper");
const accentPreference = {
  fallback: "#286859",
  parse: (value: string) => /^#[0-9a-f]{6}$/i.test(value) ? value : "#286859",
  serialize: (value: string) => value,
};
export function useStudioAppearance() {
  const [base, setBase] = usePersistentPreference("aya:studio-base", basePreference);
  const [accent, setAccent] = usePersistentPreference("aya:studio-accent", accentPreference);
  return { base, setBase, accent, setAccent };
}
export type StudioAppearance = ReturnType<typeof useStudioAppearance>;

export function studioPalette(base: StudioBase, accent: string): OmarchyPalette {
  const { dark, background, foreground, muted } = studioPresets[base];
  const rgb = [1,3,5].map(i => parseInt(accent.slice(i,i+2),16));
  const luminance = (channels: number[]) => channels.reduce((sum, channel, i) => {
    const v = channel / 255;
    return sum + [0.2126,0.7152,0.0722][i] * (v <= 0.04045 ? v / 12.92 : ((v+0.055)/1.055)**2.4);
  },0);
  const surface = luminance([1,3,5].map(i => parseInt(background.slice(i,i+2),16)));
  let adjusted = rgb;
  for (let step=1; step<=100; step++) {
    const ink = luminance(adjusted);
    if ((Math.max(ink,surface)+0.05)/(Math.min(ink,surface)+0.05) >= 4.5) break;
    adjusted = rgb.map(v => Math.round(v + ((dark ? 255 : 0)-v)*step/100));
  }
  return { mode: dark ? "dark" : "light", background, foreground, muted,
    accent: "#" + adjusted.map(v => v.toString(16).padStart(2,"0")).join(""),
    selection: dark ? "#445851" : "#cdded6", darkerBackground: dark ? "#151919" : "#323a36",
    red: dark ? "#f29e96" : "#943938", green: dark ? "#93cda9" : "#286d48",
    yellow: dark ? "#e4c483" : "#805a13", blue: dark ? "#9dbdeb" : "#355c91",
    magenta: dark ? "#d3b1db" : "#79537a", cyan: dark ? "#98cccf" : "#326c72" };
}
