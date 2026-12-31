"use client";

import { useEffect, useRef, type ReactNode } from "react";

/**
 * Saved places, History, Settings and Report: a native modal with the same focus and Escape
 * behaviour. A second one opened over another (Report from Settings) leaves the first in place and
 * inert behind it; Escape closes only the one on top.
 *
 * With `returnFocus` (D5), closing gives focus back to the button that opened the sheet, where it
 * was, or, when that button is gone, to what `returnFocus` names. Opens on `[data-autofocus]` if any.
 */
export function Sheet({
  label,
  onClose,
  returnFocus,
  children,
}: {
  label: string;
  onClose: () => void;
  returnFocus?: () => HTMLElement | null | undefined;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const fallbackRef = useRef(returnFocus);
  fallbackRef.current = returnFocus;
  useEffect(() => {
    const dialog = ref.current;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (dialog && !dialog.open) dialog.showModal();
    dialog?.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    return () => {
      dialog?.close();
      if (!fallbackRef.current) return;
      const back = opener?.isConnected && opener !== document.body ? opener : fallbackRef.current();
      back?.focus();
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
