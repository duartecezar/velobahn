"use client";

import { useEffect, useRef, useState } from "react";

/** While planning, the screen stays on this long after the last touch; then the phone's own setting applies again. */
const PLANNER_IDLE_MS = 5 * 60_000;
/** How often to look again: the planner's time may be over, or the system may have taken the lock away. */
const CHECK_MS = 15_000;
/** Refused on this many touches in a row, it isn't about the touch: Low Power Mode, for instance. */
const REFUSED_AFTER = 2;

/**
 * "needs-tap": a page that hasn't been touched yet may not keep the screen on (Safari's rule).
 * "refused": touching didn't help.
 */
export type WakeState = "off" | "on" | "needs-tap" | "refused" | "unsupported";

/**
 * Keeps the screen on for a whole trip and, while planning, for a while after each touch. Not while
 * the trip is paused: the phone goes into a pocket.
 */
export function useWakeLock(trip: boolean, paused = false): WakeState {
  const [state, setState] = useState<WakeState>("off");
  const tripRef = useRef(trip);
  tripRef.current = trip;
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const syncRef = useRef<() => void>(() => {});

  useEffect(() => {
    if (!navigator.wakeLock) {
      setState("unsupported");
      return;
    }
    let lock: WakeLockSentinel | null = null;
    let requesting = false;
    let stopped = false;
    let lastTouch = Date.now();
    let refusals = 0;

    const wanted = () =>
      document.visibilityState === "visible" && !pausedRef.current && (tripRef.current || Date.now() - lastTouch < PLANNER_IDLE_MS);

    const sync = async (touched = false) => {
      if (!wanted()) {
        void lock?.release();
        lock = null;
        setState("off");
        return;
      }
      if (lock || requesting) return;
      requesting = true;
      try {
        const next = await navigator.wakeLock.request("screen");
        if (stopped || !wanted()) {
          void next.release();
          return;
        }
        lock = next;
        refusals = 0;
        setState("on");
        next.addEventListener("release", () => {
          if (lock !== next) return;
          lock = null;
          setState("off");
        });
      } catch {
        if (stopped) return;
        if (touched) refusals += 1;
        setState(refusals >= REFUSED_AFTER ? "refused" : "needs-tap");
      } finally {
        requesting = false;
      }
    };

    const onTouch = () => {
      lastTouch = Date.now();
      void sync(true);
    };
    const check = () => void sync();
    syncRef.current = check;

    const touches = ["touchend", "click", "keydown"] as const;
    for (const type of touches) document.addEventListener(type, onTouch, { capture: true, passive: true });
    document.addEventListener("visibilitychange", check);
    const id = setInterval(check, CHECK_MS);
    check();
    return () => {
      stopped = true;
      for (const type of touches) document.removeEventListener(type, onTouch, { capture: true });
      document.removeEventListener("visibilitychange", check);
      clearInterval(id);
      void lock?.release();
    };
  }, []);

  useEffect(() => syncRef.current(), [trip, paused]);

  return state;
}
