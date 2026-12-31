"use client";

import { useEffect, useRef, type ReactNode } from "react";

/** Where focus goes back on closing (D5): the button that opened the sheet, else `fallback`'s. */
export interface ReturnFocus {
  /** The tapped or pressed button, taken from its event as it happened (WebKit doesn't focus a tapped button). */
  opener: HTMLElement | null;
  /** Only when the opener is gone: the Settings gear, or Find route. */
  fallback: () => HTMLElement | null | undefined;
}

/**
 * Saved places, History, Settings and Report: a native modal with the same focus and Escape
 * behaviour. A second one opened over another (Report from Settings) leaves the first in place and
 * inert behind it; Escape closes only the one on top.
 *
 * With `returnFocus` (D5), once the sheet has closed, focus goes back to the button that opened it,
 * without scrolling the page, or, when that button is gone, to the fallback. Opens on
 * `[data-autofocus]` if any.
 */
export function Sheet({
  label,
  onClose,
  returnFocus,
  children,
}: {
  label: string;
  onClose: () => void;
  returnFocus?: ReturnFocus;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const returnRef = useRef(returnFocus);
  returnRef.current = returnFocus;
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    dialog?.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    return () => {
      dialog?.close();
      const back = returnRef.current;
      if (!back) return;
      const target = back.opener?.isConnected ? back.opener : back.fallback();
      target?.focus({ preventScroll: true });
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className="sheet"
      aria-label={label}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      {children}
    </dialog>
  );
}
