import { auth } from "@/auth";

/** Crawlers, scripts and monitoring introduce themselves. */
const AUTOMATED =
  /bot|crawler|spider|crawling|slurp|bingpreview|headless|lighthouse|pingdom|uptime|curl|wget|python-requests|axios|undici|^node|monitor|preview|facebookexternalhit|embedly|scrapy/i;

/** The numbers are about other people: no programs, and not the owner while signed in to the admin panel. */
export async function countsAsVisitor(req: Request): Promise<boolean> {
  const userAgent = req.headers.get("user-agent") ?? "";
  if (!userAgent || AUTOMATED.test(userAgent)) return false;
  return !(await auth())?.user;
}
