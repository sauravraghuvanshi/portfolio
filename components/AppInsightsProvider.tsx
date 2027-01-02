"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { trackPageView } from "@/lib/appinsights";

export default function AppInsightsProvider() {
  const pathname = usePathname();

  useEffect(() => {
    // Ad blockers stop this, and a reader should never see an error because of it.
    trackPageView(pathname).catch(() => {});
  }, [pathname]);

  return null;
}
