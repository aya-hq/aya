import { PRESET_ID_BOARD } from "../preset-ids";
import type { TerminalState } from "../types";
import { useLayoutEffect, useRef, type ReactNode } from "react";
import { handleMenuNavigation } from "../keyboard-navigation";

// Existing layout choice, uncalibrated. Reserve the same gap on all four edges.
const EDGE_PX = 8;
const menuInset = EDGE_PX * 2;

interface Props {
  position: { x: number; y: number };
  children: ReactNode;
  terminalId: string;
  visibleTerminals: readonly TerminalState[];
  onCloseOthers: (id: string) => void;
  onClose: (id: string) => void;
  dismiss: () => void;
}

export function TerminalContextMenu({ position, children, terminalId, visibleTerminals, onCloseOthers, onClose, dismiss }: Props) {
  const canCloseOthers = visibleTerminals.length > 1 && visibleTerminals.some(t => t.id === terminalId);
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const menu = ref.current;
    if (!menu) return;
    // The menu varies by layout, team and terminal. Measure instead of guessing its height.
    const place = () => {
      menu.style.left = `${Math.max(EDGE_PX, Math.min(position.x, window.innerWidth - menu.offsetWidth - EDGE_PX))}px`;
      menu.style.top = `${Math.max(EDGE_PX, Math.min(position.y, window.innerHeight - menu.offsetHeight - EDGE_PX))}px`;
    };
    place();
    menu.querySelector<HTMLElement>('[role="menuitem"]:not(:disabled)')?.focus();
    const observer = new ResizeObserver(place);
    observer.observe(menu);
    window.addEventListener("resize", place);
    return () => { observer.disconnect(); window.removeEventListener("resize", place); };
  }, [position]);

  return (
    <div ref={ref} role="menu" className="aya-context-menu"
      style={{ display: "grid", width: "max-content", maxWidth: `calc(100vw - ${menuInset}px)`, maxHeight: `calc(100vh - ${menuInset}px)`, overflowY: "auto" }}
      onMouseDown={e => e.stopPropagation()} onKeyDown={handleMenuNavigation}>
      {children}
      <button type="button" role="menuitem" tabIndex={-1} disabled={!canCloseOthers}
        className="aya-context-menu-item aya-context-menu-item--danger"
        onClick={() => { onCloseOthers(terminalId); dismiss(); }}>
        Close Others
      </button>
      <button type="button" role="menuitem" tabIndex={-1}
        className="aya-context-menu-item aya-context-menu-item--danger"
        onClick={() => { onClose(terminalId); dismiss(); }}>
        Close terminal
      </button>
    </div>
  );
}

interface SessionItemsProps {
  id: string;
  terminals: TerminalState[];
  onRename: (terminal: TerminalState) => void;
  onRestart: (id: string) => void;
  dismiss: (restoreFocus?: boolean) => void;
}

export function TerminalSessionItems({ id, terminals, onRename, onRestart, dismiss }: SessionItemsProps) {
  const terminal = terminals.find(t => t.id === id);
  const blocked = terminal?.recoveryBlocked;
  return <>
    <button type="button" role="menuitem" tabIndex={-1} className="aya-context-menu-item"
      onClick={() => {
        if (terminal) onRename(terminal);
        dismiss(false); // Restoring row focus would commit the rename on blur.
      }}>
      Rename terminal
    </button>
    {terminal?.presetId !== PRESET_ID_BOARD && (
      <button type="button" role="menuitem" tabIndex={-1} className="aya-context-menu-item"
        disabled={!!blocked} title={blocked ? terminal.disconnectedReason ?? "Terminal host recovery is in progress" : undefined}
        onClick={() => { onRestart(id); dismiss(); }}>
        Restart terminal{blocked ? " - host recovering" : ""}
      </button>
    )}
  </>;
}
