/** The Analytics, SEO and Infrastructure pages show what was measured, or say that it wasn't. */
import { readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test, expect } from "@playwright/test";
import { getAnalyticsMetrics } from "@/lib/admin-analytics";
import type { AnalyticsData, DayBucket } from "@/lib/analytics-store";
import { measure, summariseCosts, type CostRow } from "@/lib/azure-monitor";
import { SITE_URL } from "@/lib/constants";
import { getCertifications, getProfile, getProjects, getTalks } from "@/lib/content";
import { CRAWLERS, getCrawlers } from "@/lib/crawlers";
import { describePage } from "@/lib/page-metadata";
import { auditSite } from "@/lib/site-audit";
import { actionFor, channelFor } from "@/lib/visitor-actions";
import { login } from "./admin";

const CHROME = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36";

// ─── What the numbers mean ────────────────────────────────────────

test("a visit counts once, and the rate only uses days on which clicks were counted", () => {
  const day = (visits: number, more: Partial<DayBucket> = {}): DayBucket => ({
    views: visits * 2,
    visitors: visits,
    paths: { "/": visits * 2 },
    referrers: {},
    ...more,
  });
  const data: AnalyticsData = {
    version: 1,
    startedAt: "2026-12-20",
    clicksSince: "2027-01-05",
    days: {
      "2026-12-20": day(9),
      // The older way: every page of a visit, by where the visit came from.
      "2027-01-03": day(30, { referrers: { "google.com": 4, direct: 50 } }),
      "2027-01-05": day(10, {
        arrivals: { "google.com|/blog": 3, "chatgpt.com|/": 1, "direct|/": 6 },
        actions: { linkedin: 1, "code|Token Economics Live": 2, code: 1 },
        actionPaths: { "/": 4 },
      }),
    },
  };

  const week = getAnalyticsMetrics(7, data, "2027-01-07");
  expect(week).toMatchObject({ visits: 40, views: 80, visitsDelta: 40, contacts: 1, visitsWithClicks: 10 });
  expect(week.channels.map((c) => [c.channel, c.visits])).toEqual([["Direct", 56], ["Search", 7], ["AI assistants", 1]]);
  expect(week.pages).toEqual([{ path: "/", views: 80, began: 7, clicks: 4 }]);
  expect(week.actions[0]).toEqual({ action: "code", clicks: 3, details: [{ name: "Token Economics Live", value: 2 }] });

  // The 30 days before were not all counted, so there is nothing to compare with.
  expect(getAnalyticsMetrics(30, data, "2027-01-07").visitsDelta).toBeNull();
});

test("clicks on the links that matter are recognised, and others don't count", () => {
  const { social } = getProfile();
  const known = { projects: getProjects(), talks: getTalks(), certificates: getCertifications() };
  const project = known.projects.find((p) => p.githubUrl.startsWith("https://github.com/"))!;
  const certificate = known.certificates.find((c) => c.verifyUrl.startsWith("https"))!;
  const clicks = {
    [social.calendly]: "booking",
    [social.linkedin]: "linkedin",
    "mailto:someone@example.com?subject=Hi": "email",
    [`${SITE_URL}/resume.pdf`]: "resume",
    [project.githubUrl]: `code|${project.title}`,
    [social.github]: "code",
    [`https://www.youtube.com/watch?v=${known.talks[0].id}`]: `talk|${known.talks[0].title}`,
    [certificate.verifyUrl]: `certificate|${certificate.name}`,
    "https://www.linkedin.com/sharing/share-offsite/?url=x": null,
    "https://example.com/": null,
  };
  for (const [href, action] of Object.entries(clicks)) expect(actionFor(href, known), href).toBe(action);

  const hosts = {
    "google.co.in": "Search",
    "gemini.google.com": "AI assistants",
    "chatgpt.com": "AI assistants",
    "mail.google.com": "Social and messages",
    "lnkd.in": "Social and messages",
    "github.com": "GitHub",
    "notgoogle.com": "Other sites",
    direct: "Direct",
  };
  for (const [host, channel] of Object.entries(hosts)) expect(channelFor(host), host).toBe(channel);
});

test("AI use without a price yet is estimated from what the same model cost before", () => {
  const rows: CostRow[] = [
    [40, 20261231, "Azure App Service", "B1", "INR"],
    [40, 20270101, "Azure App Service", "B1", "INR"],
    [40, 20270102, "Azure App Service", "B1", "INR"],
    [100, 20270101, "Foundry Models", "5.4 inp Gl 1M Tokens", "INR"],
    [20, 20270101, "Foundry Models", "5.4 opt Gl 1M Tokens", "INR"],
    [7, 20270101, "Foundry Models", "5.4 mini inp Gl 1M Tokens", "INR"],
  ];
  const costs = summariseCosts(
    rows,
    [
      { model: "gpt-5.4", date: "2027-01-01", requests: 10, input: 1000, output: 100 },
      { model: "gpt-5.4", date: "2027-01-02", requests: 30, input: 3000, output: 200 },
      { model: "gpt-5.4-mini", date: "2027-01-01", requests: 7, input: 700, output: 7 },
      { model: "gpt-9", date: "2027-01-02", requests: 1, input: 500, output: 5 },
    ],
    "2027-01-02"
  );
  expect(costs.models.map((m) => [m.model, m.requests, m.cost])).toEqual([
    ["gpt-5.4", 40, 460],
    ["gpt-5.4-mini", 7, 7],
    ["gpt-9", 1, null],
  ]);
  expect(costs.estimates).toEqual([{ date: "2027-01-02", cost: 340 }]);
  // 207 charged, 340 on its way, and 29 more days like a typical one.
  expect(costs).toMatchObject({ thisMonth: 207, lastMonth: 40, notPriced: 340, typicalDay: 40, expected: 1707 });
});

test("when Azure doesn't answer, the last good answer stays, with its age and the reason", async () => {
  let works = false;
  const ask = async () => {
    await new Promise((resolve) => setTimeout(resolve, 5));
    return measure("test", 0, async () => {
      if (!works) throw new Error("Azure is busy");
      return 42;
    });
  };
  expect(await ask()).toEqual({ at: expect.any(Number), error: "Azure is busy" });
  works = true;
  const good = await ask();
  works = false;
  expect(await ask()).toEqual({ at: good.at, value: 42, error: "Azure is busy" });
});

// ─── What a check of the site finds ───────────────────────────────

test("a check finds what is wrong with a site, and leaves a good page alone", async () => {
  const text = "A hundred words about something useful. ".repeat(40);
  const html = (path: string, head: string, body = "") =>
    `<!doctype html><html><head><link rel="canonical" href="${SITE_URL}${path}">${head}</head><body>${body}<p>${text}</p></body></html>`;
  const describe = (title: string, description: string) =>
    `<title>${title}</title><meta name="description" content="${description}">`;
  const picture = `<meta property="og:image" content="${SITE_URL}/picture.png">`;
  const good = "What this page is about, in a sentence that is long enough to be useful to everybody who reads it.";

  const files: Record<string, string> = {
    "/": html("/", describe("Home", good) + picture + `<script type="application/ld+json">{"@type":"Person"}</script>`, '<h1>Home</h1><a href="/b">B</a>'),
    "/a": html("/", describe("Radar — Saurav | Saurav", "Too short") + '<script type="application/ld+json">{broken</script>', '<h1>A</h1><h1>Again</h1><a href="/gone">Gone</a><img src="/picture.png">'),
    "/b": html("/b", '<meta name="robots" content="index, follow"><meta name="robots" content="noindex">' + describe("B", good + " It differs.") + `<meta property="og:image" content="${SITE_URL}/gone.png">`, "<h1>B</h1>"),
    "/picture.png": "a picture",
    "/robots.txt": "User-agent: *\nDisallow: /_next/",
    "/sitemap.xml": "<urlset/>",
    "/blog/an-address-that-does-not-exist": html("/", "<title>Hello</title>"),
  };
  const server = createServer((req, res) => {
    const page = files[req.url!];
    res.writeHead(page === undefined ? 404 : 200).end(page);
  }).listen(0);
  try {
    const base = `http://localhost:${(server.address() as AddressInfo).port}`;
    const audit = await auditSite(base, ["/", "/a", "/b"]);
    expect(Object.fromEntries(audit.problems.map((p) => [p.id, p.pages.map((page) => page.path)]))).toEqual({
      hidden: ["/b"],
      canonical: ["/a"],
      "broken-links": ["/a"],
      "broken-schema": ["/a"],
      "blocked-files": ["/robots.txt"],
      "missing-files": ["/feed.xml"],
      "repeating-title": ["/a"],
      headline: ["/a"],
      "share-picture": ["/a", "/b"],
      "made-up": ["/blog/an-address-that-does-not-exist"],
      "description-length": ["/a"],
      alt: ["/a"],
    });
    expect(audit.problems[0].severity).toBe("high");
    expect(audit.clean).toBe(1);

    // An empty page that asks not to be listed does no harm, even if it answers "OK".
    files["/blog/an-address-that-does-not-exist"] = '<meta name="robots" content="noindex">';
    expect((await auditSite(base, ["/"])).problems.map((p) => p.id)).not.toContain("made-up");
  } finally {
    server.close();
  }
});

test("search results and shared links show each page's own title, text and picture", async ({ request }) => {
  const cut = describePage({ path: "/x", title: "T".repeat(50), description: `${"word ".repeat(30)}alerts, and many more things` });
  expect(cut.title).toEqual({ absolute: "T".repeat(50) });
  expect(cut.description).toMatch(/word alerts…$/);

  const html = await (await request.get("/blog/how-to-build-a-monitoring-system-for-azure-workloads")).text();
  const meta = (name: string) => new RegExp(`<meta (?:name|property)="${name}" content="([^"]*)"`).exec(html)?.[1].replaceAll("&amp;", "&") ?? "";
  expect(html.match(/<h1[ >]/g)).toHaveLength(1);
  expect(meta("description").length).toBeLessThanOrEqual(160);
  for (const name of ["og:title", "twitter:title"]) expect(meta(name)).toContain("Monitoring System");
  const picture = await request.get(meta("og:image").replace(SITE_URL, ""));
  expect(picture.headers()["content-type"]).toMatch(/^image/);
  // WhatsApp leaves out anything heavier.
  expect((await picture.body()).length).toBeLessThan(600_000);
});

// ─── What the pages show ──────────────────────────────────────────

test("what a visitor does shows at once, and the owner and programs don't count", async ({ page, browser }) => {
  test.setTimeout(120_000);
  await login(page);
  const shown = async (row: string) => {
    await page.goto("/admin/analytics?days=7");
    const text = await page.getByRole("listitem").filter({ has: page.getByText(row, { exact: true }) }).first().innerText();
    return Number(text.split("\n")[1]);
  };
  const before = { linkedin: await shown("Opened your LinkedIn"), home: await shown("Home page").catch(() => 0) };

  const visitor = await browser.newContext({
    userAgent: CHROME,
    extraHTTPHeaders: { "x-forwarded-for": `198.18.${Math.floor(Math.random() * 256)}.${Math.floor(Math.random() * 256)}` },
  });
  await visitor.addInitScript(() => Object.defineProperty(navigator, "webdriver", { get: () => false }));
  await visitor.route((url) => url.hostname !== "localhost", (route) => route.fulfill({ body: "" }));
  const tab = await visitor.newPage();
  const counted = tab.waitForRequest("**/api/pageview");
  await tab.goto("/", { referer: "https://chatgpt.com/" });
  expect((await counted).postDataJSON()).toEqual({ path: "/", first: true, referrer: "https://chatgpt.com/" });
  await tab.locator('a[href*="linkedin.com/in/"]').first().click();

  const click = { path: "/", href: getProfile().social.linkedin };
  // The owner, and a program that says what it is.
  await page.request.post("/api/pageview", { data: click, headers: { "user-agent": CHROME } });
  await tab.request.post("/api/pageview", { data: click, headers: { "user-agent": "Mozilla/5.0 (compatible; bingbot/2.0)" } });

  await expect.poll(() => shown("Opened your LinkedIn")).toBe(before.linkedin + 1);
  expect(await shown("Home page")).toBe(before.home + 1);
  expect(await shown("AI assistants")).toBeGreaterThan(0);
  await visitor.close();
});

test("search engines are counted when they come, and people are not", async ({ request }) => {
  const [, listed] = /\(\?:([^)]+)\)/.exec(readFileSync("proxy.ts", "utf8"))!;
  expect(listed.split("|"), "the list in proxy.ts").toEqual(CRAWLERS.map((c) => c.agent));

  const google = () => getCrawlers(1, ["/talks"]).crawlers.find((c) => c.agent === "Googlebot")!;
  const { visits } = google();
  const open = (agent: string) => request.get("/talks", { headers: { "user-agent": agent } });
  expect((await open("Mozilla/5.0 (compatible; Googlebot/2.1)")).status()).toBe(200);
  await open(CHROME);
  await expect.poll(() => google().visits, { timeout: 20_000 }).toBe(visits + 1);
  expect(google().pages).toBe(1);
});

test("the SEO page checks every page by itself and shows how one looks when shared", async ({ page }) => {
  test.setTimeout(300_000);
  rmSync(".data/site-audit.json", { force: true });
  await login(page);
  await page.goto("/admin/seo");
  await expect(page.getByTestId("verdict")).toHaveText(/^\d+ of \d+ pages have nothing important to fix/, { timeout: 240_000 });

  await page.getByRole("combobox").selectOption("/blog/streamlining-api-management-with-workspaces");
  await expect(page.getByTestId("google-preview")).toContainText("Streamlining API Management with Workspaces");
  const picture = page.getByTestId("post-preview").locator("img");
  await expect.poll(() => picture.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
});

test("the Infrastructure page tries every part, and says what it can't measure here", async ({ page }) => {
  test.setTimeout(120_000);
  await login(page);
  await page.goto("/admin/infra");
  await expect(page.getByTestId("verdict")).toHaveText(/^(All 7 parts work|\d of 7 parts (has|have) a problem)/, { timeout: 60_000 });
  const panel = (title: string) => page.locator("div").filter({ has: page.getByRole("heading", { name: title, exact: true }) }).last();
  // Outside App Service, nobody knows which bill is meant.
  await expect(panel("What this site costs")).toContainText("Not measured. Only measured on Azure.", { timeout: 30_000 });
  await expect(page.getByText("Signed in", { exact: true }).first()).toBeVisible();
});
