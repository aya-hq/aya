import { test } from "node:test";
import assert from "node:assert/strict";
import * as scroll from "../dist-test/conversation-scroll.js";
const { movedUpFromFollowedPosition } = scroll;

test("small and fractional upward movements leave the followed position", () => {
  for (const distance of [0.25, 1, 12, 40, 120]) {
    assert.equal(movedUpFromFollowedPosition(1000 - distance, 1000, 1000), true, `${distance}px`);
  }
});

test("stream growth alone, downward movement and initial layout are not user scrolls", () => {
  assert.equal(movedUpFromFollowedPosition(1000, 1200, 1000), false);
  assert.equal(movedUpFromFollowedPosition(1100, 1200, 1000), false);
  assert.equal(movedUpFromFollowedPosition(0, 1200, null), false);
});

test("browser clamping after content or viewport resizing keeps follow active", () => {
  assert.equal(movedUpFromFollowedPosition(900, 900, 1000), false);
  assert.equal(movedUpFromFollowedPosition(0, 0, 1000), false);
  assert.equal(movedUpFromFollowedPosition(999.995, 1000, 1000), false, "ignore subpixel rounding noise");
});

test("reaching the end follows again: a fraction of a pixel above the old position, or while an upward wheel held it", () => {
  const { followAfterScroll } = scroll;
  // Following left off at 5000; the user scrolled up, then back down, and the scroll stopped at 4999.6.
  assert.deepEqual(followAfterScroll({ top: 4999.6, maximum: 5000, held: false, lastFollowTop: 5000 }), { follow: true, held: false, lastFollowTop: 4999.6 });
  // The way down went through a code block's own scroller, so no downward wheel released the hold.
  assert.deepEqual(followAfterScroll({ top: 5000, maximum: 5000, held: true, lastFollowTop: 5000 }), { follow: true, held: false, lastFollowTop: 5000 });
});

test("an upward wheel's first sub-pixel tick at the end still stops following", () => {
  const { followAfterScroll } = scroll;
  assert.deepEqual(followAfterScroll({ top: 4999, maximum: 5000, held: true, lastFollowTop: 5000 }), { follow: false, held: true, lastFollowTop: 5000 });
});

test("above the end, an upward move or a held wheel stops following, and the followed position is kept", () => {
  const { followAfterScroll } = scroll;
  assert.deepEqual(followAfterScroll({ top: 4960, maximum: 5000, held: false, lastFollowTop: 5000 }), { follow: false, held: false, lastFollowTop: 5000 });
  assert.deepEqual(followAfterScroll({ top: 4990, maximum: 5000, held: true, lastFollowTop: 4990 }), { follow: false, held: true, lastFollowTop: 4990 });
  // Streaming grew the reply below a viewport that was following: still within the band, it keeps following.
  assert.deepEqual(followAfterScroll({ top: 5000, maximum: 5040, held: false, lastFollowTop: 5000 }), { follow: true, held: false, lastFollowTop: 5000 });
  assert.deepEqual(followAfterScroll({ top: 2000, maximum: 5000, held: false, lastFollowTop: 5000 }).follow, false);
});
