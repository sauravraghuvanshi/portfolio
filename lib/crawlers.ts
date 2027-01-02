import { dayKey } from "./day-key";
import { readData, writeData } from "./data-file";

/**
 * The programs that decide whether people find this site. `agent` is how each one introduces itself.
 * proxy.ts lists the same names, because Next.js needs them as fixed text; a test keeps the two in step.
 */
export const CRAWLERS = [
  { agent: "Googlebot", name: "Google", kind: "Search" },
  { agent: "bingbot", name: "Bing and Copilot", kind: "Search" },
  { agent: "DuckDuckBot", name: "DuckDuckGo", kind: "Search" },
  { agent: "Applebot", name: "Apple, Siri and Spotlight", kind: "Search" },
  { agent: "OAI-SearchBot", name: "ChatGPT search", kind: "AI answers" },
  { agent: "ChatGPT-User", name: "ChatGPT, for someone asking", kind: "AI answers" },
  { agent: "PerplexityBot", name: "Perplexity", kind: "AI answers" },
  { agent: "Perplexity-User", name: "Perplexity, for someone asking", kind: "AI answers" },
  { agent: "Claude-SearchBot", name: "Claude search", kind: "AI answers" },
  { agent: "Claude-User", name: "Claude, for someone asking", kind: "AI answers" },
  { agent: "GPTBot", name: "OpenAI", kind: "AI training" },
  { agent: "ClaudeBot", name: "Anthropic", kind: "AI training" },
  { agent: "meta-externalagent", name: "Meta", kind: "AI training" },
  { agent: "CCBot", name: "Common Crawl", kind: "AI training" },
  { agent: "LinkedInBot", name: "LinkedIn", kind: "Someone shared a link" },
  { agent: "Twitterbot", name: "X", kind: "Someone shared a link" },
  { agent: "facebookexternalhit", name: "Facebook", kind: "Someone shared a link" },
  { agent: "WhatsApp", name: "WhatsApp", kind: "Someone shared a link" },
  { agent: "Slackbot", name: "Slack", kind: "Someone shared a link" },
] as const;

interface CrawlerDay {
  [agent: string]: { visits: number; last: string; paths: Record<string, number> };
}
export interface CrawlerLog {
  since: string;
  days: Record<string, CrawlerDay>;
}

const FILE = "crawlers";
const KEEP_DAYS = 35;
/** Anyone can call themselves Googlebot, so what one of them can store has a limit. */
const MAX_PATHS = 100;
const LONGEST_PATH = 200;

let log: CrawlerLog | undefined;
let saving: NodeJS.Timeout | undefined;

/** Counts a page a crawler asked for. Only the proxy calls this, so only one copy of the log is ever written. */
export function recordCrawler(userAgent: string, path: string): void {
  const agent = CRAWLERS.find((c) => userAgent.includes(c.agent))?.agent;
  // Pictures and scripts say nothing about what it read.
  if (!agent || (/\.\w+$/.test(path) && !/^\/(robots\.txt|sitemap\.xml|feed\.xml)$/.test(path))) return;
  log ??= readData<CrawlerLog>(FILE, { since: dayKey(), days: {} });
  const entry = ((log.days[dayKey()] ??= {})[agent] ??= { visits: 0, last: "", paths: {} });
  entry.visits += 1;
  entry.last = new Date().toISOString();
  const known = Object.hasOwn(entry.paths, path);
  if (known || (path.length <= LONGEST_PATH && Object.keys(entry.paths).length < MAX_PATHS)) {
    entry.paths[path] = (known ? entry.paths[path] : 0) + 1;
  }

  saving ??= setTimeout(() => {
    saving = undefined;
    const oldest = dayKey(new Date(Date.now() - KEEP_DAYS * 86_400_000));
    for (const day of Object.keys(log!.days)) if (day < oldest) delete log!.days[day];
    try {
      writeData(FILE, log);
    } catch {
      // The next visit tries again.
    }
  }, 10_000);
  saving.unref();
}

export interface CrawlerSummary {
  agent: string;
  name: string;
  kind: string;
  visits: number;
  last: string | null;
  pages: number;
  readSitemap: boolean;
}

/** Every crawler above, including those that never came: that is worth knowing too. `pages` are the ones that exist. */
export function getCrawlers(days: number, pages: string[]): { since: string | null; crawlers: CrawlerSummary[] } {
  const { since, days: all } = readData<CrawlerLog>(FILE, { since: "", days: {} });
  const oldest = dayKey(new Date(Date.now() - (days - 1) * 86_400_000));
  const recent = Object.entries(all).filter(([day]) => day >= oldest);
  return {
    since: since || null,
    crawlers: CRAWLERS.map((crawler) => {
      const entries = recent.flatMap(([, day]) => day[crawler.agent] ?? []);
      const paths = new Set(entries.flatMap((e) => Object.keys(e.paths)));
      return {
        ...crawler,
        visits: entries.reduce((sum, e) => sum + e.visits, 0),
        last: entries.map((e) => e.last).sort().at(-1) ?? null,
        pages: pages.filter((page) => paths.has(page)).length,
        readSitemap: paths.has("/sitemap.xml"),
      };
    }),
  };
}
