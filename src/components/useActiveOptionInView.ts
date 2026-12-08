import { useLayoutEffect } from "react";

/** Keeps a listbox's highlighted option on screen: moving with the arrows past the last visible row scrolls the list
 *  by the least needed, as a native list does. Only the list scrolls, never the page around it. */
export function useActiveOptionInView(optionId: string | null): void {
  useLayoutEffect(() => {
    if (!optionId) return;
    const option = document.getElementById(optionId);
    const list = option?.closest('[role="listbox"]');
    if (!option || !(list instanceof HTMLElement)) return;
    const rect = option.getBoundingClientRect(), box = list.getBoundingClientRect();
    const top = rect.top - box.top - list.clientTop + list.scrollTop, bottom = top + rect.height;
    if (top < list.scrollTop) list.scrollTop = top;
    else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
  }, [optionId]);
}
