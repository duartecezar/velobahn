/**
 * Bringing the selected route card into view (D11), without losing the focused Select route radio
 * (review of v0.9.1, D10/D11).
 */
type Span = { top: number; bottom: number };

/**
 * How far to scroll the panel to bring the selected card into view, "nearest" as the browser does
 * it, but never so far that the focused Select route radio (`keep`) leaves the panel (review of
 * v0.9.1). When both can't fit, the radio wins. Positive scrolls down.
 */
export function keepInViewScroll(panel: Span, card: Span, keep: Span): number {
  let delta = 0;
  if (card.top < panel.top) delta = card.top - panel.top;
  else if (card.bottom > panel.bottom) delta = card.bottom - card.top > panel.bottom - panel.top ? card.top - panel.top : card.bottom - panel.bottom;
  delta = Math.max(delta, keep.bottom - panel.bottom);
  return Math.min(delta, keep.top - panel.top);
}

/** The Select route choices (Planner), whose arrow keys change the selected card. */
const SELECT_ROUTE_GROUP = '[role="radiogroup"][aria-labelledby="show-first-label"]';

/**
 * The selected card brought into view (D11): one scroll, in one jump when the phone asks for less
 * motion. While a Select route radio has keyboard focus, limited so the whole radio stays in view.
 */
export function scrollToSelected(list: Pick<Element, "querySelector"> | null, reduced: boolean): void {
  const card = list?.querySelector(".itinerary.selected");
  if (!card) return;
  const behavior: ScrollBehavior = reduced ? "instant" : "smooth";
  const active = typeof document !== "undefined" ? (document.activeElement as Element | null) : null;
  const radio = active?.getAttribute?.("role") === "radio" && active.closest?.(SELECT_ROUTE_GROUP) ? active : null;
  const panel = radio ? card.closest(".panel") : null;
  if (!radio || !panel) {
    card.scrollIntoView({ block: "nearest", behavior });
    return;
  }
  const delta = keepInViewScroll(panel.getBoundingClientRect(), card.getBoundingClientRect(), radio.getBoundingClientRect());
  if (delta !== 0) panel.scrollBy({ top: delta, behavior });
}
