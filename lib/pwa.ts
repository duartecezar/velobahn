// The installable app (v0.6): its service worker (public/sw.js), whether it runs from the Home
// Screen, and where a notification's address opens.

/** An iPhone or iPad; an iPad's Safari says it's a Mac, but a Mac has no touch screen. */
export function isIos(userAgent: string, maxTouchPoints: number): boolean {
  return /iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1);
}

/** Opened from the Home Screen, not in the browser. */
export function isInstalled(): boolean {
  if (typeof window === "undefined") return false;
  const nav = window.navigator as (Navigator & { standalone?: boolean }) | undefined;
  return nav?.standalone === true || window.matchMedia?.("(display-mode: standalone)").matches === true;
}

/** Settings' "Add Velobahn to your Home Screen": an iPhone or iPad in the browser. */
export function installHintShown(env: { userAgent: string; maxTouchPoints: number; standalone: boolean }): boolean {
  return isIos(env.userAgent, env.maxTouchPoints) && !env.standalone;
}

/** This phone, as installHintShown reads it. */
export function phoneNow(): { userAgent: string; maxTouchPoints: number; standalone: boolean } {
  if (typeof window === "undefined") return { userAgent: "", maxTouchPoints: 0, standalone: false };
  return { userAgent: navigator.userAgent, maxTouchPoints: navigator.maxTouchPoints ?? 0, standalone: isInstalled() };
}

export type OpenTarget = "ticket";

/** Where an address opens the app: "/?settings=ticket" is Settings at My bike ticket. */
export function openTarget(address: string): OpenTarget | null {
  try {
    return new URL(address, "https://velobahn.app").searchParams.get("settings") === "ticket" ? "ticket" : null;
  } catch {
    return null;
  }
}

/**
 * The service worker, in a build only (`next dev` rebuilds files under the same names). Its file is
 * never taken from the HTTP cache, so a new version is found on the next load.
 */
export function registerServiceWorker(): void {
  if (process.env.NODE_ENV !== "production" || typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
  void navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" }).catch(() => {
    // Without it the app works as before, online only.
  });
}
