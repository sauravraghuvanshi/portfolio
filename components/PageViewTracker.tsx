"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";

function send(payload: { path: string; first?: boolean; referrer?: string; href?: string; chat?: boolean }) {
  if (payload.path.startsWith("/admin") || navigator.webdriver) return;
  const body = JSON.stringify(payload);

  try {
    // `sendBeacon` survives the page being unloaded mid-flight, which a plain
    // fetch does not. It is unavailable in a few browsers, hence the fallback.
    const blob = new Blob([body], { type: "application/json" });
    if (navigator.sendBeacon?.("/api/pageview", blob)) return;
  } catch {
    // fall through
  }

  void fetch("/api/pageview", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
    keepalive: true,
  }).catch(() => {
    // Analytics must never surface an error to the reader.
  });
}

/**
 * Fires a first-party page-view beacon on every client-side navigation, and one
 * for every click that leaves the site or downloads the résumé.
 *
 * This lives on the client because public pages are ISR (`revalidate = 60`) —
 * a server component runs once per regeneration, not once per visit, so it
 * cannot count anything meaningful. See `lib/analytics-store.ts` for the full
 * reasoning.
 *
 * Same-path repeats are ignored for the lifetime of the page session so a
 * refresh loop, a `router.refresh()`, or React StrictMode's double-invoked
 * effects in dev cannot inflate the numbers.
 */
export default function PageViewTracker() {
  const pathname = usePathname();
  const sent = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!pathname || sent.current.has(pathname)) return;
    // Reloading, or coming back with the browser's arrow, is not a new visit.
    const [opened] = performance.getEntriesByType("navigation") as PerformanceNavigationTiming[];
    const first = sent.current.size === 0 && opened?.type === "navigate";
    sent.current.add(pathname);
    send({ path: pathname, first, referrer: (first && document.referrer) || undefined });
  }, [pathname]);

  useEffect(() => {
    function onClick(event: MouseEvent) {
      const link = (event.target as Element).closest<HTMLAnchorElement>("a[href]");
      // The right button only opens a menu.
      if (!link || event.button === 2) return;
      if (link.origin === location.origin && link.pathname !== "/resume.pdf") return;
      send({ path: location.pathname, href: link.href, chat: link.closest("[data-chat]") !== null });
    }
    /** The contact form hands its text to the visitor's mail program. */
    function onSubmit(event: SubmitEvent) {
      if ((event.target as Element).closest("#contact")) send({ path: location.pathname, href: "mailto:" });
    }
    document.addEventListener("click", onClick, true);
    document.addEventListener("auxclick", onClick, true);
    document.addEventListener("submit", onSubmit, true);
    return () => {
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("auxclick", onClick, true);
      document.removeEventListener("submit", onSubmit, true);
    };
  }, []);

  return null;
}
