import type { LineCounts } from "../types";

/** The counts in words, for screen readers and tooltips. */
export function lineCountText({ added, removed, partial }: LineCounts): string {
  return `${partial ? "at least " : ""}${added} ${added === 1 ? "line" : "lines"} added, ${removed} removed since the last commit`;
}

/** The checkout's diff size against HEAD: added lines green with "+", removed red with "−" (the signs carry it without
 *  colour), read out in words as part of the control holding it. Nothing while the count is unknown. */
export function LineCountBadge({ lines }: { lines: LineCounts | undefined }) {
  if (!lines) return null;
  return (
    <span className="aya-line-counts" data-testid="line-counts">
      <span className="aya-line-counts-added" aria-hidden="true">+{lines.added}{lines.partial ? "+" : ""}</span>
      <span className="aya-line-counts-removed" aria-hidden="true">−{lines.removed}</span>
      <span className="aya-sr-only">, {lineCountText(lines)}</span>
    </span>
  );
}
