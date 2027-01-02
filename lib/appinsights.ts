import type { ApplicationInsights } from "@microsoft/applicationinsights-web";

const connectionString = process.env.NEXT_PUBLIC_APPINSIGHTS_CONNECTION_STRING;
const enabled = typeof window !== "undefined" && Boolean(connectionString) && !navigator.webdriver;
const isAdmin = (path: string) => path.startsWith("/admin");

/** The library loads last, so this remembers what broke before it arrived. */
const earlyErrors: unknown[] = [];
function rememberError(event: ErrorEvent | PromiseRejectionEvent) {
  if (!isAdmin(location.pathname)) earlyErrors.push("reason" in event ? event.reason : event.error);
}
if (enabled) {
  window.addEventListener("error", rememberError);
  window.addEventListener("unhandledrejection", rememberError);
}

let client: Promise<ApplicationInsights> | undefined;
let currentPath: string | undefined;

async function load() {
  // The page comes first.
  if (document.readyState !== "complete") {
    await new Promise((resolve) => window.addEventListener("load", resolve, { once: true }));
  }
  const { ApplicationInsights } = await import("@microsoft/applicationinsights-web");
  const insights = new ApplicationInsights({
    config: {
      connectionString,
      // Nothing is stored on the visitor's device.
      disableCookiesUsage: true,
      isStorageUseDisabled: true,
      enableSessionStorageBuffer: false,
      // Requests can carry what a visitor typed, and Next.js sends one for every link in view.
      disableAjaxTracking: true,
      disableFetchTracking: true,
      enableUnhandledPromiseRejectionTracking: true,
      // By default, a file on Microsoft's CDN can change these settings.
      extensionConfig: { AppInsightsCfgSyncPlugin: { cfgUrl: "" } },
    },
  });
  insights.loadAppInsights();
  insights.addTelemetryInitializer(() => !isAdmin(location.pathname));

  window.removeEventListener("error", rememberError);
  window.removeEventListener("unhandledrejection", rememberError);
  for (const error of earlyErrors) {
    insights.trackException({ exception: error instanceof Error ? error : new Error(String(error)) });
  }
  return insights;
}

/** Google's three speed marks: how soon the content shows, how soon a click works, and how much things jump around. */
const SPEED_MARKS = ["LCP", "INP", "CLS"];

/** A mark can come several times while the visitor stays. `id` tells which ones belong together; the last one counts. */
export async function trackSpeedMark({ name, value, id }: { name: string; value: number; id: string }) {
  if (!enabled || isAdmin(location.pathname) || !SPEED_MARKS.includes(name)) return;
  client ??= load();
  (await client).trackMetric({ name, average: value }, { id });
}

/**
 * Reports a page view to Application Insights, and from then on its load time and any browser errors.
 * Skips the admin panel and automated browsers, and does nothing without a connection string.
 */
export async function trackPageView(path: string) {
  // React calls effects twice in development.
  if (!enabled || isAdmin(path) || path === currentPath) return;
  const previousPath = currentPath;
  currentPath = path;
  // The visitor may have moved on by the time the library is ready.
  const uri = location.href;

  client ??= load();
  (await client).trackPageView(
    previousPath === undefined
      ? { name: path, uri }
      : // Only the first page has a load time. Without the zero, the SDK would count from there.
        { name: path, uri, refUri: location.origin + previousPath, properties: { duration: 0 } }
  );
}
