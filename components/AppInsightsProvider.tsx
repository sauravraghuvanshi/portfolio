"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { useReportWebVitals } from "next/web-vitals";
import { trackPageView, trackSpeedMark } from "@/lib/appinsights";

/** Stays the same function, because the hook measures again for every new one. */
function reportSpeedMark(mark: { name: string; value: number; id: string }) {
  trackSpeedMark(mark).catch(() => {});
}

export default function AppInsightsProvider() {
  const pathname = usePathname();
  useReportWebVitals(reportSpeedMark);

  useEffect(() => {
    // Ad blockers stop this, and a reader should never see an error because of it.
    trackPageView(pathname).catch(() => {});
  }, [pathname]);

  return null;
}
