import type { KeyboardEvent } from "react";

/**
 * One radio group of buttons, as a keyboard expects it (D10, v0.9.1): Tab visits the checked choice
 * once (the first one when none is), the arrow keys move to a neighbour and choose it, wrapping
 * round, Space chooses (a button's own behaviour) and Tab leaves. Choosing is the button's own
 * click, so every group keeps its change handler.
 */
export function radioTabIndex(checked: boolean, index: number, anyChecked: boolean): 0 | -1 {
  return checked || (!anyChecked && index === 0) ? 0 : -1;
}

const STEP: Record<string, 1 | -1> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

export function onRadioKey(e: KeyboardEvent<HTMLElement>): void {
  const step = STEP[e.key];
  if (!step) return;
  const group = e.currentTarget.closest('[role="radiogroup"]');
  const radios = Array.from(group?.querySelectorAll<HTMLElement>('[role="radio"]') ?? []);
  const at = radios.indexOf(e.currentTarget);
  if (at < 0) return;
  e.preventDefault();
  const next = radios[(at + step + radios.length) % radios.length];
  next.focus();
  next.click();
}
