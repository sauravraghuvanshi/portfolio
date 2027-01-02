/**
 * Read model over `lib/analytics-store.ts`, shaped for the admin UI.
 *
 * Synchronous like every other metric getter in this codebase, so admin pages can call it directly in a
 * server component. Buckets are read live, which is why the pages that use this must stay `force-dynamic`.
 */
import { readAnalytics, dayKey, type AnalyticsData, type DayBucket } from "./analytics-store";
import { shortDay } from "./admin-format";
import { ACTIONS, CHANNELS, channelFor, type Channel } from "./visitor-actions";

export const PERIODS = [7, 30, 90] as const;
/** What the dashboard shows. */
export const WINDOW_DAYS = 30;

export interface TrendPoint {
  /** YYYY-MM-DD */
  date: string;
  /** "10 Aug" */
  label: string;
  /** Named as they appear in the chart. */
  pages: number;
  visits: number;
  [key: string]: string | number;
}

export interface RankedItem {
  name: string;
  value: number;
}

export interface AnalyticsMetrics {
  /** False until the very first page view. */
  hasData: boolean;
  /** The first day that is still kept. */
  since: string;
  /** The day it began to count clicks, and each visit once by where it came from. Null before the first one. */
  clicksSince: string | null;

  viewsToday: number;
  visitsToday: number;
  views: number;
  /** One person on one day. Someone who comes on three days counts three times, because visitors can't be recognised the next day. */
  visits: number;
  /** Against the same number of days before, or null when those weren't all counted. */
  viewsDelta: number | null;
  visitsDelta: number | null;

  /** One row per day, oldest first, also for days without visits. */
  trend: TrendPoint[];
  /** `began` counts visits that started on the page, `clicks` the clicks in ACTIONS that happened there. */
  pages: { path: string; views: number; began: number; clicks: number }[];
  channels: { channel: Channel; visits: number; hosts: RankedItem[] }[];
  /** Where visits came from and where they began. */
  arrivals: { host: string; path: string; visits: number }[];

  actions: { action: string; clicks: number; details: RankedItem[] }[];
  /** Clicks that can start a conversation. */
  contacts: number;
  /** Visits on the days whose clicks were counted, so that a rate compares like with like. */
  visitsWithClicks: number;
  /** Clicks on a link in an answer from the chatbot. */
  chatLinks: number;
}

const EMPTY: DayBucket = { views: 0, visitors: 0, paths: {}, referrers: {} };

/** Days ending `endOffset` days before today, oldest first. */
function windowKeys(today: string, days: number, endOffset = 0): string[] {
  return Array.from({ length: days }, (_, i) =>
    dayKey(new Date(Date.parse(today) - (days - 1 - i + endOffset) * 86_400_000))
  );
}

function add(totals: Map<string, number>, counts: Record<string, number> = {}): void {
  for (const [name, value] of Object.entries(counts)) totals.set(name, (totals.get(name) ?? 0) + value);
}

const ranked = (totals: Map<string, number>): RankedItem[] =>
  [...totals].map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value);

/** "code|Token Economics Live" and "google.com|/blog" */
function split(key: string): [string, string] {
  const at = key.indexOf("|");
  return at < 0 ? [key, ""] : [key.slice(0, at), key.slice(at + 1)];
}

export function getAnalyticsMetrics(
  days: number = WINDOW_DAYS,
  data: AnalyticsData = readAnalytics(),
  today: string = dayKey()
): AnalyticsMetrics {
  const bucketsFor = (keys: string[]) => keys.map((key) => data.days[key] ?? EMPTY);
  const sum = (buckets: DayBucket[], field: "views" | "visitors") => buckets.reduce((n, b) => n + b[field], 0);

  const keys = windowKeys(today, days);
  const buckets = bucketsFor(keys);
  const earlierKeys = windowKeys(today, days, days);
  const earlier = bucketsFor(earlierKeys);
  const since = Object.keys(data.days).sort()[0] ?? today;
  const change = (field: "views" | "visitors") =>
    since <= earlierKeys[0] ? sum(buckets, field) - sum(earlier, field) : null;

  const views = new Map<string, number>();
  const clicks = new Map<string, number>();
  const actions = new Map<string, number>();
  const arrivals = new Map<string, number>();
  const hosts = new Map<string, number>();
  for (const bucket of buckets) {
    add(views, bucket.paths);
    add(clicks, bucket.actionPaths);
    add(actions, bucket.actions);
    add(arrivals, bucket.arrivals);
    if (!bucket.arrivals) add(hosts, bucket.referrers);
  }
  const began = new Map<string, number>();
  for (const [key, value] of arrivals) {
    const [host, path] = split(key);
    add(hosts, { [host]: value });
    add(began, { [path]: value });
  }

  const byHost = ranked(hosts);
  const channels = CHANNELS.map((channel) => {
    const own = byHost.filter((h) => channelFor(h.name) === channel);
    return { channel, visits: own.reduce((n, h) => n + h.value, 0), hosts: own };
  });

  const byAction = new Map<string, { clicks: number; details: RankedItem[] }>();
  for (const { name, value } of ranked(actions)) {
    const [action, what] = split(name);
    const entry = byAction.get(action) ?? { clicks: 0, details: [] };
    entry.clicks += value;
    if (what) entry.details.push({ name: what, value });
    byAction.set(action, entry);
  }

  const todayBucket = data.days[today] ?? EMPTY;
  return {
    hasData: Object.keys(data.days).length > 0,
    since,
    clicksSince: data.clicksSince ?? null,
    viewsToday: todayBucket.views,
    visitsToday: todayBucket.visitors,
    views: sum(buckets, "views"),
    visits: sum(buckets, "visitors"),
    viewsDelta: change("views"),
    visitsDelta: change("visitors"),
    trend: keys.map((key, i) => ({
      date: key,
      label: shortDay(key),
      pages: buckets[i].views,
      visits: buckets[i].visitors,
    })),
    pages: ranked(views).map(({ name, value }) => ({
      path: name,
      views: value,
      began: began.get(name) ?? 0,
      clicks: clicks.get(name) ?? 0,
    })),
    channels: channels.filter((c) => c.visits > 0).sort((a, b) => b.visits - a.visits),
    arrivals: ranked(arrivals).map(({ name, value }) => {
      const [host, path] = split(name);
      return { host, path, visits: value };
    }),
    actions: [...byAction].map(([action, entry]) => ({ action, ...entry })).sort((a, b) => b.clicks - a.clicks),
    contacts: [...byAction].reduce((n, [action, entry]) => n + (ACTIONS[action]?.contact ? entry.clicks : 0), 0),
    visitsWithClicks: keys.reduce((n, key, i) => n + (data.clicksSince && key >= data.clicksSince ? buckets[i].visitors : 0), 0),
    chatLinks: buckets.reduce((n, b) => n + (b.chatLinks ?? 0), 0),
  };
}
