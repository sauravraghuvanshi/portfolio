/**
 * First-party page-view beacon.
 *
 * `runtime = "nodejs"` is required: the store writes to the persistent volume
 * with `fs`, which the Edge runtime cannot do. No other route in this app
 * declares a runtime, so this is a deliberate first rather than an oversight.
 *
 * Responds 204 in every non-abusive case — the client is firing this via
 * `sendBeacon` and cannot act on an error, so surfacing one buys nothing and a
 * failed analytics write must never look like a broken page.
 */
import sitemap from "@/app/sitemap";
import { PageViewSchema } from "@/lib/api-schemas";
import { recordPageView } from "@/lib/analytics-store";
import { clientIp } from "@/lib/client-ip";
import { checkRateLimit, rateLimitResponse } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Crawlers announce themselves; honouring that keeps the numbers about humans. */
const BOT_UA =
  /bot|crawler|spider|crawling|slurp|bingpreview|headless|lighthouse|pingdom|uptime|curl|wget|python-requests|axios|monitor|preview|facebookexternalhit|embedly|scrapy/i;

const NO_CONTENT = new Response(null, { status: 204 });

export async function POST(req: Request) {
  const ip = clientIp(req.headers);

  // Generous ceiling: a real reader browsing hard stays far below it, while a
  // scripted loop trying to inflate the counter hits it quickly.
  const rl = checkRateLimit(`pageview:${ip}`, { limit: 120, windowSeconds: 3600 });
  if (!rl.allowed) return rateLimitResponse(rl.resetInSeconds);

  const userAgent = req.headers.get("user-agent") ?? "";
  if (!userAgent || BOT_UA.test(userAgent)) return NO_CONTENT;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NO_CONTENT;
  }

  const parsed = PageViewSchema.safeParse(body);
  if (!parsed.success) return NO_CONTENT;

  // Only real public pages count. Made-up paths would otherwise fill the day's list
  // and push real pages out of it.
  const path = parsed.data.path;
  if (!sitemap().some((page) => new URL(page.url).pathname === path)) return NO_CONTENT;

  try {
    recordPageView({
      path,
      referrer: parsed.data.referrer,
      host: req.headers.get("host"),
      ip,
      userAgent,
    });
  } catch {
    // Never let a counter failure reach the client.
  }

  return NO_CONTENT;
}
