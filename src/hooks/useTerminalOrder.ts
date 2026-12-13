import { useLayoutEffect, useState } from "react";
import { PRESET_ID_BOARD } from "../preset-ids";
import type { TerminalState } from "../types";

export function useTerminalOrder(terminals: TerminalState[], onReorder: (ids: string[]) => void, rowSelector: string) {
  const visibleTerminals = terminals.filter(t => t.presetId !== PRESET_ID_BOARD);
  const boards = terminals.filter(t => t.presetId === PRESET_ID_BOARD);
  const [pendingFocus, setPendingFocus] = useState<{ id: string; index: number } | null>(null);

  // Wait for the new order to render before focusing a row that may have changed groups.
  useLayoutEffect(() => {
    if (!pendingFocus || visibleTerminals[pendingFocus.index]?.id !== pendingFocus.id) return;
    window.requestAnimationFrame(() => [...document.querySelectorAll<HTMLElement>(rowSelector)]
      .find(row => row.dataset.terminalId === pendingFocus.id)?.focus());
    setPendingFocus(null);
  }, [pendingFocus, visibleTerminals, rowSelector]);

  const reorderVisibleTerminals = (ids: string[], focusIndex?: number) => {
    if (focusIndex !== undefined) setPendingFocus({ id: ids[focusIndex], index: focusIndex });
    onReorder([...ids, ...boards.map(t => t.id)]);
  };
  return { visibleTerminals, boardTab: boards[0], reorderVisibleTerminals };
}
