/**
 * First-party page-view counter backed by the same persistent volume the admin
 * content store uses.
 *
 * Why this exists next to Application Insights: ad blockers stop that one, and
 * without cookies it can't tell people apart. This counter does both. In return,
 * Application Insights knows locations, load times and browser errors.
 *
 * Why a client beacon rather than a server-side hook: every public page sets
 * `export const revalidate = 60`, so server components do NOT run per visit —
 * they run per regeneration. A counter incremented in a server component would
 * undercount by orders of magnitude. The only correct place is a Node-runtime
 * route hit by a client beacon.
 *
 * Privacy: no cookie, no raw IP, no third party. Visitor identity is a salted
 * SHA-256 truncated to 12 hex chars, with the salt rotating daily — yesterday's
 * hashes cannot be matched against today's, so the identifier is unlinkable
 * across days by construction. Hash lists are kept only for today and
 * yesterday; older days retain just the resulting integer.
 *
 * SCALE-OUT CAVEAT: writes are buffered in module memory and flushed debounced,
 * which is safe only because the App Service is a single-instance B1. If the
 * plan ever scales out or enables multiple workers, concurrent instances will
 * clobber each other's JSON on the shared volume. At that point this needs to
 * move to Table Storage or an append-only log per instance.
 */
import fs from "fs";
import path from "path";
import crypto from "crypto";
import { dayKey } from "./day-key";
import { shared } from "./shared";
import { writeFileAtomic } from "./write-file";

export { dayKey };

const isAzure = !!process.env.WEBSITE_SITE_NAME;

/** Mirrors `lib/content-dir.ts` — same volume, same survives-zipdeploy guarantee. */
export const analyticsFile = isAzure
  ? "/home/data/analytics.json"
  : path.join(process.cwd(), ".data", "analytics.json");

/** Days of history retained. Older buckets are pruned on every flush. */
const RETENTION_DAYS = 200;
/** Cap on per-day visitor hashes, so a bot storm cannot grow the file forever. */
const MAX_HASHES_PER_DAY = 5000;
/** Cap on distinct paths / referrers tracked per day. */
const MAX_KEYS_PER_DAY = 300;

const FLUSH_AFTER_EVENTS = 20;
const FLUSH_AFTER_MS = 30_000;

export interface DayBucket {
  views: number;
  visitors: number;
  paths: Record<string, number>;
  /** Every page of a visit, by the site it came from. Only on days before `clicksSince`. */
  referrers: Record<string, number>;
  /** Every visit once, as `google.com|/blog`: the site it came from and the page it began on. */
  arrivals?: Record<string, number>;
  /** What visits led to, by the names in lib/visitor-actions.ts. */
  actions?: Record<string, number>;
  /** The pages those actions happened on. */
  actionPaths?: Record<string, number>;
  /** How many of them were links in an answer from the chatbot. */
  chatLinks?: number;
  /** Visitor hashes, retained only for today and yesterday. */
  hashes?: string[];
}

export interface AnalyticsData {
  version: 1;
  /** ISO date (YYYY-MM-DD) collection began — powers the "Collecting since" empty state. */
  startedAt: string;
  /** The day it began to count arrivals and clicks as well. */
  clicksSince?: string;
  days: Record<string, DayBucket>;
}

function emptyBucket(): DayBucket {
  return { views: 0, visitors: 0, paths: {}, referrers: {}, hashes: [] };
}

function emptyData(): AnalyticsData {
  return { version: 1, startedAt: dayKey(), days: {} };
}

/** The working copy. The route that counts and the admin pages that show it must see the same one. */
const state = shared("analytics", () => ({
  /** `null` until first read. */
  cache: null as AnalyticsData | null,
  pending: 0,
  flushTimer: null as NodeJS.Timeout | null,
  exitHookInstalled: false,
}));

function load(): AnalyticsData {
  if (state.cache) return state.cache;
  try {
    const raw = fs.readFileSync(analyticsFile, "utf8");
    const parsed = JSON.parse(raw) as AnalyticsData;
    if (parsed && parsed.version === 1 && parsed.days) {
      state.cache = { ...parsed, days: parsed.days ?? {} };
      return state.cache;
    }
  } catch {
    // Missing or corrupt file — start fresh rather than crash the request.
  }
  state.cache = emptyData();
  return state.cache;
}

/** Drop buckets older than the retention window and stale hash lists. */
function prune(data: AnalyticsData): void {
  const cutoff = new Date();
  cutoff.setUTCDate(cutoff.getUTCDate() - RETENTION_DAYS);
  const cutoffKey = dayKey(cutoff);

  const today = dayKey();
  const y = new Date();
  y.setUTCDate(y.getUTCDate() - 1);
  const yesterday = dayKey(y);

  for (const key of Object.keys(data.days)) {
    if (key < cutoffKey) {
      delete data.days[key];
      continue;
    }
    // The daily salt rotation makes older hashes unmatchable, so keeping them
    // costs bytes and buys nothing.
    if (key !== today && key !== yesterday) delete data.days[key].hashes;
  }
}

function flush(): void {
  if (!state.cache || state.pending === 0) return;
  try {
    prune(state.cache);
    fs.mkdirSync(path.dirname(analyticsFile), { recursive: true });
    writeFileAtomic(analyticsFile, JSON.stringify(state.cache));
    state.pending = 0;
  } catch {
    // Volume hiccup — keep the buffer and retry on the next flush rather than
    // failing the beacon request.
  }
}

function scheduleFlush(): void {
  if (!state.exitHookInstalled && typeof process !== "undefined") {
    state.exitHookInstalled = true;
    process.on("beforeExit", flush);
  }
  if (state.pending >= FLUSH_AFTER_EVENTS) {
    if (state.flushTimer) {
      clearTimeout(state.flushTimer);
      state.flushTimer = null;
    }
    flush();
    return;
  }
  if (state.flushTimer) return;
  state.flushTimer = setTimeout(() => {
    state.flushTimer = null;
    flush();
  }, FLUSH_AFTER_MS);
  // Do not hold the process open just to write counters.
  state.flushTimer.unref?.();
}

/**
 * Daily-rotating salt. Derived from the date plus a server secret when one is
 * available, so the hash cannot be reversed by an attacker who merely knows the
 * date and guesses an IP.
 */
function dailySalt(day: string): string {
  const secret = process.env.AUTH_SECRET ?? process.env.WEBSITE_SITE_NAME ?? "portfolio";
  return `${day}:${secret}`;
}

function visitorHash(ip: string, userAgent: string, day: string): string {
  return crypto
    .createHash("sha256")
    .update(`${ip}|${userAgent}|${dailySalt(day)}`)
    .digest("hex")
    .slice(0, 12);
}

/** The site a visit came from, "direct" when the browser doesn't say, or null for someone who was already here. */
function cameFrom(referrer: string | undefined, host: string | null): string | null {
  if (!referrer) return "direct";
  try {
    const url = new URL(referrer);
    if (url.host === host) return null;
    return url.hostname.replace(/^www\./, "");
  } catch {
    return "direct";
  }
}

/** Bump a counter map, ignoring new keys once the per-day cap is reached. */
function bump(map: Record<string, number>, key: string): void {
  if (Object.hasOwn(map, key)) map[key] += 1;
  else if (Object.keys(map).length < MAX_KEYS_PER_DAY) map[key] = 1;
}

/**
 * Record one page view. Returns silently on any failure — analytics must never
 * be able to break a page load.
 */
export function recordPageView(input: {
  path: string;
  /** The first page since the visitor opened the site. */
  first?: boolean;
  referrer?: string;
  host: string | null;
  ip: string;
  userAgent: string;
}): void {
  const data = load();
  const day = dayKey();
  const bucket = (data.days[day] ??= emptyBucket());
  data.clicksSince ??= day;

  bucket.views += 1;
  bump(bucket.paths, input.path);
  const source = input.first ? cameFrom(input.referrer, input.host) : null;
  bucket.arrivals ??= {};
  if (source) bump(bucket.arrivals, `${source}|${input.path}`);

  const hash = visitorHash(input.ip, input.userAgent, day);
  bucket.hashes ??= [];
  if (!bucket.hashes.includes(hash)) {
    if (bucket.hashes.length < MAX_HASHES_PER_DAY) bucket.hashes.push(hash);
    bucket.visitors += 1;
  }

  state.pending += 1;
  scheduleFlush();
}

/** Count something a visitor did, and save it at once: there are few, and they matter most. */
export function recordAction(input: { action: string; path?: string; fromChat?: boolean }): void {
  const data = load();
  const day = dayKey();
  const bucket = (data.days[day] ??= emptyBucket());
  data.clicksSince ??= day;
  bump((bucket.actions ??= {}), input.action);
  if (input.path) bump((bucket.actionPaths ??= {}), input.path);
  if (input.fromChat) bucket.chatLinks = (bucket.chatLinks ?? 0) + 1;

  state.pending += 1;
  flush();
}

/**
 * Read the current store, including anything still buffered in memory. Admin
 * pages are `force-dynamic`, so this reflects the live counter rather than a
 * snapshot from the last flush.
 */
export function readAnalytics(): AnalyticsData {
  return load();
}

/** Exported for tests and for an explicit flush before a graceful shutdown. */
export function flushAnalytics(): void {
  flush();
}
