import { NextResponse, type NextFetchEvent, type NextRequest } from "next/server";
import { auth } from "@/auth";
import { recordCrawler } from "@/lib/crawlers";

type Guard = (request: NextRequest, event: NextFetchEvent) => Promise<Response | undefined>;

export function proxy(request: NextRequest, event: NextFetchEvent) {
  const { pathname } = request.nextUrl;
  if (pathname.startsWith("/admin") || pathname.startsWith("/api/admin")) {
    return (auth as unknown as Guard)(request, event);
  }
  recordCrawler(request.headers.get("user-agent") ?? "", pathname);
  return NextResponse.next();
}

export const config = {
  matcher: [
    "/admin/:path*",
    "/api/admin/:path*",
    {
      // Public pages, but only when a crawler from lib/crawlers.ts asks. People never pass through here.
      source: "/((?!api/|_next/|admin).*)",
      has: [
        {
          type: "header",
          key: "user-agent",
          value:
            ".*(?:Googlebot|bingbot|DuckDuckBot|Applebot|OAI-SearchBot|ChatGPT-User|PerplexityBot|Perplexity-User|Claude-SearchBot|Claude-User|GPTBot|ClaudeBot|meta-externalagent|CCBot|LinkedInBot|Twitterbot|facebookexternalhit|WhatsApp|Slackbot).*",
        },
      ],
    },
  ],
};
