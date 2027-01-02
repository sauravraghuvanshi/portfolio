import { parse, type DefaultTreeAdapterTypes } from "parse5";
import { SITE_URL } from "./constants";
import { readData, writeData } from "./data-file";
import { LONGEST_DESCRIPTION, LONGEST_TITLE } from "./page-metadata";

/** Opens every public page the way a search engine does and writes down what it finds. */

type Element = DefaultTreeAdapterTypes.Element;
type Node = DefaultTreeAdapterTypes.Node;

export interface PageFacts {
  path: string;
  status: number;
  ms: number;
  title: string;
  description: string;
  canonical: string;
  hidden: boolean;
  headlines: number;
  words: number;
  /** The picture shown when someone shares the page. */
  picture: string;
  picturesWithoutText: number;
  schemas: string[];
  brokenSchemas: number;
  links: string[];
}

function* elements(node: Node): Generator<Element> {
  if ("tagName" in node) yield node;
  if ("childNodes" in node) for (const child of node.childNodes) yield* elements(child);
}

function textOf(node: Node): string {
  if ("value" in node && node.nodeName === "#text") return node.value;
  if (!("childNodes" in node) || ["script", "style", "noscript", "template"].includes(node.nodeName)) return "";
  return node.childNodes.map(textOf).join(" ");
}

const attribute = (element: Element | undefined, name: string) =>
  element?.attrs.find((a) => a.name === name)?.value.trim() ?? "";

/** The path of a link to this site, or null for links that lead elsewhere. */
function internalPath(href: string): string | null {
  if (!href || href.startsWith("#") || !URL.canParse(href, SITE_URL)) return null;
  const url = new URL(href, SITE_URL);
  return url.origin === SITE_URL ? decodeURI(url.pathname) : null;
}

export function readPage(path: string, status: number, ms: number, html: string): PageFacts {
  const all = [...elements(parse(html))];
  // SVG drawings have titles of their own.
  const tags = (name: string) => all.filter((e) => e.tagName === name && e.namespaceURI.endsWith("xhtml"));
  const meta = (key: string) => attribute(tags("meta").find((m) => [attribute(m, "name"), attribute(m, "property")].includes(key)), "content");

  const schemas: string[] = [];
  let brokenSchemas = 0;
  for (const script of tags("script").filter((s) => attribute(s, "type") === "application/ld+json")) {
    try {
      const text = script.childNodes.map((n) => ("value" in n ? n.value : "")).join("");
      for (const schema of [JSON.parse(text)].flat()) schemas.push(String(schema["@type"]));
    } catch {
      brokenSchemas += 1;
    }
  }

  return {
    path,
    status,
    ms,
    title: tags("title")[0] ? textOf(tags("title")[0]).trim() : "",
    description: meta("description"),
    canonical: attribute(tags("link").find((l) => attribute(l, "rel") === "canonical"), "href"),
    // A page can carry several of these. One is enough to hide it.
    hidden: tags("meta").some((m) => /^(robots|googlebot)$/i.test(attribute(m, "name")) && /noindex/i.test(attribute(m, "content"))),
    headlines: tags("h1").length,
    words: tags("body")[0] ? textOf(tags("body")[0]).split(/\s+/).filter(Boolean).length : 0,
    picture: meta("og:image"),
    picturesWithoutText: tags("img").filter((i) => !i.attrs.some((a) => a.name === "alt")).length,
    schemas,
    brokenSchemas,
    links: [...new Set(tags("a").flatMap((a) => internalPath(attribute(a, "href")) ?? []))],
  };
}

/** In milliseconds. */
const SLOW = 2_000;
const MADE_UP = "/blog/an-address-that-does-not-exist";

// ─── What to make of it ───────────────────────────────────────────

export type Severity = "high" | "medium" | "low";

export interface Problem {
  id: string;
  severity: Severity;
  title: string;
  why: string;
  pages: { path: string; detail?: string }[];
}

export interface SiteFacts {
  /** Addresses that didn't answer, with the status they gave. */
  broken: Record<string, number>;
  robots: string;
  files: { path: string; name: string; status: number }[];
  /** An address that doesn't exist. Search engines must not list it. */
  madeUp: Pick<PageFacts, "path" | "status" | "hidden">;
}

const sameBut = (pages: PageFacts[], key: "title" | "description") => {
  const groups = Map.groupBy(pages.filter((p) => p[key]), (p) => p[key]);
  return [...groups.values()]
    .filter((group) => group.length > 1)
    .flatMap((group) => group.map((p) => ({ path: p.path, detail: `Same as ${group.find((o) => o !== p)!.path}` })));
};

export function findProblems(pages: PageFacts[], site: SiteFacts): Problem[] {
  const open = pages.filter((p) => p.status === 200);
  const where = (test: (p: PageFacts) => boolean, detail?: (p: PageFacts) => string) =>
    open.filter(test).map((p) => ({ path: p.path, detail: detail?.(p) }));

  const problems: Problem[] = [
    {
      id: "unreachable",
      severity: "high",
      title: "Pages that don't open",
      why: "Visitors see an error, and search engines drop the page.",
      pages: pages.filter((p) => p.status !== 200).map((p) => ({ path: p.path, detail: `Answered ${p.status || "nothing"}` })),
    },
    {
      id: "hidden",
      severity: "high",
      title: "Pages hidden from search engines",
      why: "They carry a note that says not to list them.",
      pages: where((p) => p.hidden),
    },
    {
      id: "canonical",
      severity: "high",
      title: "Pages that call another address the original",
      why: "Google then lists the other page instead of this one.",
      pages: where(
        (p) => p.canonical.replace(/\/$/, "") !== `${SITE_URL}${p.path}`.replace(/\/$/, ""),
        (p) => (p.canonical ? `Points to ${p.canonical}` : "Names no address at all")
      ),
    },
    {
      id: "broken-links",
      severity: "high",
      title: "Links that lead nowhere",
      why: "A dead end for visitors, and a sign of neglect for search engines.",
      pages: open.flatMap((p) => p.links.filter((l) => site.broken[l]).map((l) => ({ path: p.path, detail: `${l} answers ${site.broken[l]}` }))),
    },
    {
      id: "no-title",
      severity: "high",
      title: "Pages without a title",
      why: "The title is the blue line in the search results.",
      pages: where((p) => !p.title),
    },
    {
      id: "broken-schema",
      severity: "high",
      title: "Structured data that can't be read",
      why: "Google ignores it, so the page loses its rich result.",
      pages: where((p) => p.brokenSchemas > 0),
    },
    {
      id: "blocked-files",
      severity: "high",
      title: "robots.txt blocks styles and scripts",
      why: "Google can't see the pages the way people do.",
      pages: /^\s*disallow:\s*\/_next\/?\s*$/im.test(site.robots) ? [{ path: "/robots.txt" }] : [],
    },
    {
      id: "missing-files",
      severity: "high",
      title: "Files search engines look for are missing",
      why: "They use them to find new pages.",
      pages: site.files.filter((f) => f.status !== 200).map((f) => ({ path: f.path, detail: `Answered ${f.status || "nothing"}` })),
    },
    {
      id: "same-title",
      severity: "medium",
      title: "Pages that share a title",
      why: "Search engines can't tell them apart and may show only one.",
      pages: sameBut(open, "title"),
    },
    {
      id: "repeating-title",
      severity: "medium",
      title: "Titles that say the same thing twice",
      why: "It looks careless in the search results and wastes the little room there is.",
      pages: where((p) => {
        const parts = p.title.split(/ [|—–·-] /);
        return new Set(parts).size < parts.length;
      }, (p) => p.title),
    },
    {
      id: "no-description",
      severity: "medium",
      title: "Pages without a description",
      why: "Google picks a random sentence for the search results.",
      pages: where((p) => !p.description),
    },
    {
      id: "same-description",
      severity: "medium",
      title: "Pages that share a description",
      why: "Every result for your name looks the same.",
      pages: sameBut(open, "description"),
    },
    {
      id: "headline",
      severity: "medium",
      title: "Pages without exactly one main headline",
      why: "The main headline tells search engines and screen readers what the page is about.",
      pages: where((p) => p.headlines !== 1, (p) => `${p.headlines} main headlines`),
    },
    {
      id: "share-picture",
      severity: "medium",
      title: "Pages without a working preview picture",
      why: "Shared on LinkedIn or Teams, they appear as plain text.",
      pages: where((p) => !p.picture || p.picture in site.broken, (p) => (p.picture ? "The picture doesn't load" : "No picture set")),
    },
    {
      id: "made-up",
      severity: "medium",
      title: "Made-up addresses look like real pages",
      why: "The site neither says that there is nothing, nor asks not to list it. Search engines then show empty pages.",
      pages: site.madeUp.status === 404 || site.madeUp.hidden ? [] : [{ path: site.madeUp.path, detail: `Answers ${site.madeUp.status}` }],
    },
    {
      id: "title-length",
      severity: "low",
      title: "Titles Google will cut off",
      why: `About ${LONGEST_TITLE} characters fit in the search results.`,
      pages: where((p) => p.title.length > LONGEST_TITLE, (p) => `${p.title.length} characters`),
    },
    {
      id: "description-length",
      severity: "low",
      title: "Descriptions that are too long or too short",
      why: `Between 70 and ${LONGEST_DESCRIPTION} characters are shown in full.`,
      pages: where(
        (p) => p.description.length > 0 && (p.description.length < 70 || p.description.length > LONGEST_DESCRIPTION),
        (p) => `${p.description.length} characters`
      ),
    },
    {
      id: "alt",
      severity: "low",
      title: "Pictures without a text alternative",
      why: "Image search and screen readers can't tell what they show.",
      pages: where((p) => p.picturesWithoutText > 0, (p) => `${p.picturesWithoutText} pictures`),
    },
    {
      id: "thin",
      severity: "low",
      title: "Pages with very little text",
      why: "There is hardly anything to rank them for.",
      pages: where((p) => p.words < 200, (p) => `${p.words} words`),
    },
    {
      id: "slow",
      severity: "low",
      title: "Pages the server sends slowly",
      why: "Search engines visit slow sites less often.",
      pages: where((p) => p.ms > SLOW, (p) => `${(p.ms / 1000).toFixed(1)} seconds`),
    },
  ];

  const order: Severity[] = ["high", "medium", "low"];
  return problems
    .filter((p) => p.pages.length > 0)
    .sort((a, b) => order.indexOf(a.severity) - order.indexOf(b.severity) || b.pages.length - a.pages.length);
}

// ─── Running it ───────────────────────────────────────────────────

export interface Audit {
  at: string;
  seconds: number;
  pages: PageFacts[];
  problems: Problem[];
  files: SiteFacts["files"];
  /** Pages with nothing important to fix. */
  clean: number;
}

export interface AuditHistory {
  latest: Audit | null;
  history: { at: string; pages: number; clean: number; high: number; medium: number; low: number }[];
}

const FILE = "site-audit";
const SITE_FILES = [
  { path: "/sitemap.xml", name: "Sitemap" },
  { path: "/robots.txt", name: "Rules for crawlers" },
  { path: "/feed.xml", name: "RSS feed" },
];

/** A few at a time: the server that answers is the one that asks. */
async function inTurns<T, R>(items: T[], work: (item: T) => Promise<R>, atOnce = 2): Promise<R[]> {
  const results: R[] = [];
  let next = 0;
  await Promise.all(
    Array.from({ length: atOnce }, async () => {
      while (next < items.length) {
        const i = next++;
        results[i] = await work(items[i]);
      }
    })
  );
  return results;
}

async function open(url: string, method: "GET" | "HEAD" = "GET"): Promise<{ status: number; ms: number; text: string }> {
  const started = Date.now();
  try {
    const res = await fetch(url, {
      method,
      redirect: "manual",
      headers: { "User-Agent": "portfolio-audit" },
      signal: AbortSignal.timeout(20_000),
    });
    const text = method === "GET" ? await res.text() : "";
    return { status: res.status, ms: Date.now() - started, text };
  } catch {
    return { status: 0, ms: Date.now() - started, text: "" };
  }
}

export async function auditSite(base: string, paths: string[]): Promise<Audit> {
  const started = Date.now();
  const pages = await inTurns(paths, async (path) => {
    const { status, ms, text } = await open(base + path);
    // The first visitor after a release waits for the page to be built. Only the second answer tells how fast it is.
    const usual = ms > SLOW ? Math.min(ms, (await open(base + path)).ms) : ms;
    return readPage(path, status, usual, text);
  });

  // Pages already opened don't need a second visit.
  const known = new Set(paths);
  const links = [...new Set(pages.flatMap((p) => p.links))].filter((l) => !known.has(l) && !l.startsWith("/admin"));
  const pictures = [...new Set(pages.map((p) => p.picture).filter(Boolean))];
  const broken: Record<string, number> = {};
  for (const page of pages) if (page.status !== 200) broken[page.path] = page.status;
  await inTurns([...links, ...pictures], async (target) => {
    // Preview pictures name the public address, also in a test on another machine.
    const { status } = await open(target.startsWith("/") ? base + target : target.replace(SITE_URL, base), "HEAD");
    if (status < 200 || status >= 400) broken[target] = status;
  });

  const files = await inTurns(SITE_FILES, async (file) => ({ ...file, ...(await open(base + file.path)) }));
  const madeUp = await open(base + MADE_UP);
  const problems = findProblems(pages, {
    broken,
    files,
    robots: files.find((f) => f.path === "/robots.txt")?.text ?? "",
    madeUp: readPage(MADE_UP, madeUp.status, madeUp.ms, madeUp.text),
  });
  const faulty = new Set(problems.filter((p) => p.severity !== "low").flatMap((p) => p.pages.map((x) => x.path)));

  return {
    at: new Date().toISOString(),
    seconds: Math.round((Date.now() - started) / 1000),
    // The links are checked by now, and the longest part.
    pages: pages.map((page) => ({ ...page, links: [] })),
    problems,
    files: files.map(({ path, name, status }) => ({ path, name, status })),
    clean: pages.filter((p) => !faulty.has(p.path)).length,
  };
}

export const getAudits = (): AuditHistory => readData<AuditHistory>(FILE, { latest: null, history: [] });

export function saveAudit(audit: Audit): void {
  const count = (severity: Severity) => audit.problems.filter((p) => p.severity === severity).length;
  writeData(FILE, {
    latest: audit,
    history: [
      ...getAudits().history,
      { at: audit.at, pages: audit.pages.length, clean: audit.clean, high: count("high"), medium: count("medium"), low: count("low") },
    ].slice(-60),
  } satisfies AuditHistory);
}

/** Where to change a page in the admin panel, or null when its text is in the code. */
export function editLink(path: string): string | null {
  const [, section, id] = path.match(/^\/(blog|case-studies|projects|events)\/([^/]+)$/) ?? [];
  return section ? `/admin/${section}/${id}/edit` : null;
}
