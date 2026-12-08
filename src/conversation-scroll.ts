/** Detect user movement before either a scroll event or a streaming layout can overwrite it.
 * A lower maximum means the browser clamped the viewport after a resize. */
export function movedUpFromFollowedPosition(top: number, maximum: number, followedTop: number | null): boolean {
  const epsilon = 0.01;
  return followedTop !== null && top < followedTop - epsilon && maximum >= followedTop - epsilon;
}

/** A nested tool/output scroller consumes its own wheel gestures. */
export function wheelTargetsConversation(target: EventTarget | null, viewport: HTMLElement, deltaY: number): boolean {
  let node = target instanceof Element ? target : null;
  if (!node || !viewport.contains(node)) return false;
  while (node && node !== viewport) {
    if (node instanceof HTMLElement) {
      const style = getComputedStyle(node);
      if (/auto|scroll/.test(style.overflowY)) {
        // Containment also traps native wheel gestures when the list is too
        // short to overflow; they must not change the outer follow state.
        if (/contain|none/.test(style.overscrollBehaviorY)) return false;
        const canMove = deltaY < 0 ? node.scrollTop > 0 : node.scrollTop + node.clientHeight < node.scrollHeight;
        if (canMove) return false;
      }
    }
    node = node.parentElement;
  }
  return viewport.scrollHeight > viewport.clientHeight;
}

/** A viewport this close to its end is at the latest message, whatever the scroll that brought it there. */
export const AT_END_PX = 2;
/** While following, a streaming reply may grow this far below the viewport before following stops. */
export const FOLLOW_BAND_PX = 80;

/** Whether the conversation follows new output after a scroll, and the position it follows from. Reaching the end
 *  always follows again: a scroll that stops a fraction of a pixel above where following last left off, or one that
 *  arrives through a nested scroller, must not leave "Jump to latest" showing at the bottom. */
export function followAfterScroll({ top, maximum, held, lastFollowTop }: { top: number; maximum: number; held: boolean; lastFollowTop: number | null }): { follow: boolean; held: boolean; lastFollowTop: number | null } {
  // An upward wheel's hold ends at the end only once the view is back where following left off: its own first,
  // sub-pixel tick must not hand the view back to a streaming reply.
  const backAtEnd = maximum - top <= AT_END_PX && (!held || lastFollowTop === null || top >= lastFollowTop - 0.01);
  if (backAtEnd) return { follow: true, held: false, lastFollowTop: top };
  const follow = !held && maximum - top < FOLLOW_BAND_PX && !movedUpFromFollowedPosition(top, maximum, lastFollowTop);
  return { follow, held, lastFollowTop: follow ? top : lastFollowTop };
}
