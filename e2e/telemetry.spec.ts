/** What the site tells Application Insights, and what it must not. Nothing leaves this machine. */
import { test as base, expect, type Page } from "@playwright/test";

interface Item {
  type: string;
  name?: string;
  uri?: string;
  cameFrom?: string;
  message?: string;
}

/** Everything a page reports, from a browser that looks like a person's. */
const test = base.extend<{ reported: Item[] }>({
  reported: async ({ page }, provide) => {
    const items: Item[] = [];
    await page.addInitScript(() => Object.defineProperty(navigator, "webdriver", { get: () => false }));
    await page.route((url) => url.hostname.endsWith(".azure.com"), async (route) => {
      for (const { data } of [route.request().postDataJSON()].flat()) {
        items.push({
          type: data.baseType,
          name: data.baseData.name ?? data.baseData.metrics?.[0].name,
          uri: data.baseData.url,
          cameFrom: data.baseData.properties?.refUri,
          message: data.baseData.exceptions?.[0]?.message,
        });
      }
      await route.fulfill({ json: { itemsReceived: 1, itemsAccepted: 1, errors: [] } });
    });
    await provide(items);
  },
});

/** The first page view is sent at once. Anything later waits up to 15 seconds, or until the visitor leaves. */
const started = (reported: Item[]) => expect.poll(() => reported.length, { timeout: 30_000 }).toBeGreaterThan(0);
const send = (page: Page) => page.evaluate(() => void window.dispatchEvent(new Event("pagehide")));
const errors = (reported: Item[]) => reported.map((item) => item.message).filter(Boolean).join();
const breakPage = (page: Page, message: string) =>
  page.evaluate((text) => void setTimeout(() => { throw new Error(text); }), message);

test("each page is reported once, and nothing stays on the visitor's device", async ({ page, context, reported }) => {
  await page.goto("/talks");
  await started(reported);
  await page.getByRole("link", { name: /go to home/ }).click();
  await page.waitForURL("/");
  await send(page);

  const views = () => reported.filter((item) => item.type === "PageviewData");
  await expect.poll(() => views().length).toBe(2);
  expect(views()[0]).toMatchObject({ name: "/talks", uri: "http://localhost:3000/talks", cameFrom: "" });
  expect(views()[1]).toMatchObject({ name: "/", uri: "http://localhost:3000/", cameFrom: "http://localhost:3000/talks" });
  expect(reported.filter((item) => item.type === "RemoteDependencyData")).toEqual([]);

  expect((await context.cookies()).map((cookie) => cookie.name).filter((name) => /^ai_/i.test(name))).toEqual([]);
  const stored = await page.evaluate(() => [...Object.keys(localStorage), ...Object.keys(sessionStorage)]);
  expect(stored.filter((key) => /^ai_/i.test(key))).toEqual([]);
});

test("Google's speed marks are reported when the visitor leaves", async ({ page, reported }) => {
  await page.goto("/talks");
  await started(reported);
  // Browsers settle these values at the first click, or when the page goes to the background.
  await page.mouse.click(5, 300);
  await page.waitForTimeout(500);
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { get: () => "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await send(page);
  const marks = () => reported.filter((item) => item.type === "MetricData").map((item) => item.name);
  await expect.poll(marks).toEqual(expect.arrayContaining(["LCP", "CLS"]));
  // Others are measured as well, but Google doesn't rank by them.
  expect(marks().filter((name) => !["LCP", "INP", "CLS"].includes(name!))).toEqual([]);
});

test("browser errors are reported, but not from the admin panel", async ({ page, reported }) => {
  await page.goto("/talks");
  await started(reported);
  await breakPage(page, "broken for a visitor");
  await send(page);
  await expect.poll(() => errors(reported)).toContain("broken for a visitor");

  reported.length = 0;
  const crashes: string[] = [];
  page.on("pageerror", (error) => crashes.push(error.message));
  await page.evaluate(() => (window as unknown as { next: { router: { push(path: string): void } } }).next.router.push("/admin/login"));
  await page.waitForURL("/admin/login");
  await expect(page.getByRole("button", { name: /sign in/i })).toBeVisible();
  expect(crashes, "moving from the site to the admin panel").toEqual([]);
  await breakPage(page, "broken for the owner");
  await page.waitForTimeout(500);
  await send(page);
  await page.goto("/admin/login", { waitUntil: "networkidle" });
  await send(page);
  await page.waitForTimeout(500);
  expect(reported).toEqual([]);
});

test("an error while the page is still loading is reported too", async ({ page, reported }) => {
  let showPictures = () => {};
  const pictures = new Promise<void>((resolve) => { showPictures = resolve; });
  await page.route("**/_next/image**", async (route) => { await pictures; await route.continue(); });
  const running = page.waitForRequest("**/api/pageview");
  await page.goto("/", { waitUntil: "commit" });
  await running;
  await breakPage(page, "broken while loading");
  expect(reported).toEqual([]);
  showPictures();
  await started(reported);
  await send(page);
  await expect.poll(() => errors(reported)).toContain("broken while loading");
});

base("automated browsers don't even download the library", async ({ page }) => {
  // In development, file names contain the package they come from.
  const requests: string[] = [];
  page.on("request", (request) => {
    if (/applicationinsights-(analytics|channel|core)/.test(request.url())) requests.push(request.url());
  });
  await page.goto("/talks");
  await page.waitForTimeout(3_000);
  expect(requests).toEqual([]);
});
