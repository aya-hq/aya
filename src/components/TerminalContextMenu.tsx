import { useLayoutEffect, useRef, type ReactNode } from "react";
import { handleMenuNavigation } from "../keyboard-navigation";

interface Props {
  position: { x: number; y: number };
  children: ReactNode;
  terminalId: string;
  canCloseOthers: boolean;
  onCloseOthers: (id: string) => void;
  onClose: (id: string) => void;
  dismiss: () => void;
}

export function TerminalContextMenu({ position, children, terminalId, canCloseOthers, onCloseOthers, onClose, dismiss }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const menu = ref.current;
    if (!menu) return;
    // The menu varies by layout, team and terminal. Measure instead of guessing its height.
    const place = () => {
      menu.style.left = `${Math.max(8, Math.min(position.x, window.innerWidth - menu.offsetWidth - 8))}px`;
      menu.style.top = `${Math.max(8, Math.min(position.y, window.innerHeight - menu.offsetHeight - 8))}px`;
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
      style={{ display: "grid", width: "max-content", maxWidth: "calc(100vw - 16px)", maxHeight: "calc(100vh - 16px)", overflowY: "auto" }}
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
