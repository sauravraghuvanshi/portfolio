/**
 * Simple in-memory rate limiter.
 * No external dependencies — uses a Map with automatic cleanup.
 */
import { clientIp } from "./client-ip";
import { shared } from "./shared";

interface RateLimitEntry {
  count: number;
  resetTime: number;
}

const store = shared("rate-limits", () => new Map<string, RateLimitEntry>());

// Cleanup stale entries every 5 minutes
if (typeof setInterval !== "undefined") {
  setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of store) {
      if (now > entry.resetTime) store.delete(key);
    }
  }, 5 * 60 * 1000);
}

interface RateLimitConfig {
  /** Max requests allowed within the window */
  limit: number;
  /** Window duration in seconds */
  windowSeconds: number;
}

interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  resetInSeconds: number;
}

/**
 * Check rate limit for a given key (IP, session ID, etc.)
 * Returns whether the request is allowed.
 */
export function checkRateLimit(
  key: string,
  config: RateLimitConfig
): RateLimitResult {
  const now = Date.now();
  const windowMs = config.windowSeconds * 1000;
  const entry = store.get(key);

  if (!entry || now > entry.resetTime) {
    // New window
    store.set(key, { count: 1, resetTime: now + windowMs });
    return { allowed: true, remaining: config.limit - 1, resetInSeconds: config.windowSeconds };
  }

  if (entry.count < config.limit) {
    entry.count++;
    return {
      allowed: true,
      remaining: config.limit - entry.count,
      resetInSeconds: Math.ceil((entry.resetTime - now) / 1000),
    };
  }

  return {
    allowed: false,
    remaining: 0,
    resetInSeconds: Math.ceil((entry.resetTime - now) / 1000),
  };
}

/** Forget a key's count, for example after a correct password. */
export function clearRateLimit(key: string): void {
  store.delete(key);
}

/**
 * First check for the public AI endpoints, which cost money on every call: refuse requests sent by other
 * websites and visitors over their own limit. Returns the refusal, or null when the request may go on.
 */
export function refuseVisitor(req: Request, name: string, config: RateLimitConfig): Response | null {
  if (req.headers.get("sec-fetch-site") === "cross-site") {
    return Response.json({ error: "Requests from other websites are not allowed." }, { status: 403 });
  }
  const { allowed, resetInSeconds } = checkRateLimit(`${name}:${clientIp(req.headers)}`, config);
  return allowed ? null : rateLimitResponse(resetInSeconds);
}

/** AI requests a day for all visitors together, so the bill has a ceiling. */
export const SITE_LIMITS = { chatbot: 200, advisor: 40, "advisor-quiz": 40 } as const;
type SiteLimit = keyof typeof SITE_LIMITS;

/** Last check before the model is called. */
export function refuseSite(name: SiteLimit): Response | null {
  const { allowed, resetInSeconds } = checkRateLimit(`${name}:all`, { limit: SITE_LIMITS[name], windowSeconds: 86_400 });
  return allowed ? null : rateLimitResponse(resetInSeconds);
}

/** How much of a daily limit is used. The count starts again when the app restarts. */
export function usedOfSiteLimit(name: SiteLimit): number {
  const entry = store.get(`${name}:all`);
  return entry && Date.now() < entry.resetTime ? entry.count : 0;
}

/**
 * Return a 429 Response with rate limit headers.
 */
export function rateLimitResponse(resetInSeconds: number): Response {
  return new Response(
    JSON.stringify({ error: "Too many requests. Please try again later." }),
    {
      status: 429,
      headers: {
        "Content-Type": "application/json",
        "Retry-After": String(resetInSeconds),
      },
    }
  );
}
