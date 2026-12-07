import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { handleMenuNavigation } from "../keyboard-navigation";
import type { Preset } from "../types";
import { MENU_ANCHOR_GAP_PX, MENU_VIEWPORT_EDGE_PX, RECENT_MENU_WIDTH_PX } from "../ui-constants";
import { worktreeName } from "../worktree";

export function WorktreeTerminalLauncher({ path, presets, updatePreparing, onLaunch }: {
  path: string;
  presets: Preset[];
  updatePreparing: boolean;
  onLaunch: (preset: Preset, cwd: string) => void;
}) {
  const [position, setPosition] = useState<CSSProperties | null>(null);
  const host = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const label = `New terminal in ${worktreeName(path)}`;

  useLayoutEffect(() => {
    if (position) host.current?.querySelector<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')?.focus();
  }, [position]);

  useEffect(() => {
    if (!position) return;
    const close = () => setPosition(null);
    const closeOutside = (event: Event) => {
      if (!host.current?.contains(event.target as Node)) close();
    };
    window.addEventListener("pointerdown", closeOutside, true);
    window.addEventListener("scroll", closeOutside, true);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("pointerdown", closeOutside, true);
      window.removeEventListener("scroll", closeOutside, true);
      window.removeEventListener("resize", close);
    };
  }, [position]);

  function toggle(anchor: HTMLButtonElement) {
    if (position) {
      setPosition(null);
      return;
    }
    const rect = anchor.getBoundingClientRect();
    const gap = MENU_ANCHOR_GAP_PX;
    const edge = MENU_VIEWPORT_EDGE_PX;
    const below = window.innerHeight - rect.bottom - gap - edge;
    const above = rect.top - gap - edge;
    const openUp = below < 240 && above > below;
    const width = Math.min(RECENT_MENU_WIDTH_PX, window.innerWidth - 2 * edge);
    const left = Math.max(edge, Math.min(rect.right - width, window.innerWidth - width - edge));
    // The fixed menu can escape the scrolling terminal list, including when
    // the worktree is at the bottom of the window.
    setPosition({
      position: "fixed", left, right: "auto", width,
      ...(openUp ? { top: "auto", bottom: window.innerHeight - rect.top + gap } : { top: rect.bottom + gap }),
      maxHeight: Math.min(360, openUp ? above : below),
    });
  }

  return (
    <div className="aya-worktree-terminal-launcher" ref={host} onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setPosition(null);
    }}>
      <button
        ref={trigger}
        type="button"
        className="aya-worktree-terminal-add"
        aria-label={label}
        title={updatePreparing ? "Aya is preparing to restart for an update." : label}
        aria-haspopup="menu"
        aria-expanded={position !== null}
        disabled={updatePreparing || presets.length === 0}
        onClick={event => toggle(event.currentTarget)}
      >
        <span aria-hidden="true">+</span>
      </button>
      {position && (
        <div className="aya-recent-menu" role="menu" aria-label={label} style={position} onKeyDown={event => {
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            setPosition(null);
            trigger.current?.focus();
          } else {
            handleMenuNavigation(event);
          }
        }}>
          <div className="aya-recent-menu-title">{label}</div>
          {presets.map(preset => (
            <button key={preset.id} type="button" role="menuitem" className="aya-recent-menu-item" title={preset.command} disabled={updatePreparing} onClick={() => {
              setPosition(null);
              onLaunch(preset, path);
            }}>
              <span className="aya-launcher-btn-icon" aria-hidden="true" style={preset.color ? { color: preset.color } : undefined}>{preset.icon}</span>
              <span className="aya-recent-menu-name">{preset.name}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
