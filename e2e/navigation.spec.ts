import { test, expect } from "@playwright/test";
import { formatDate } from "@/lib/utils";

test.describe("Navigation", () => {
  test("homepage loads with correct title", async ({ page }) => {
    await page.goto("/");
    await expect(page).toHaveTitle(/Saurav Raghuvanshi/);
  });

  test("nav links navigate to correct pages", async ({ page }) => {
    await page.goto("/");

    // Projects link
    await page.getByRole("link", { name: /projects/i }).first().click();
    await expect(page).toHaveURL(/\/projects/);
    await expect(page.getByRole("heading", { name: /all projects/i })).toBeVisible();

    // Blog link
    await page.getByRole("link", { name: /blog/i }).first().click();
    await expect(page).toHaveURL(/\/blog/);

    // Case Studies link
    await page.getByRole("link", { name: /case studies/i }).first().click();
    await expect(page).toHaveURL(/\/case-studies/);

    // Events link
    await page.getByRole("link", { name: /events/i }).first().click();
    await expect(page).toHaveURL(/\/events/);

    // Community link
    await page.getByRole("link", { name: /community/i }).first().click();
    await expect(page).toHaveURL(/\/community/);
  });

  test("command palette opens with Ctrl+K", async ({ page }) => {
    await page.goto("/", { waitUntil: "networkidle" });
    await page.keyboard.press("Control+k");
    await expect(page.getByPlaceholder(/search/i)).toBeVisible();
  });

  test("every page in the sitemap declares its own address", async ({ request }) => {
    const sitemap = await (await request.get("/sitemap.xml")).text();
    const urls = [...sitemap.matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1]);
    expect(urls.length).toBeGreaterThan(0);

    const wrong: string[] = [];
    for (const url of urls) {
      const html = await (await request.get(new URL(url).pathname)).text();
      if (!html.includes(`<link rel="canonical" href="${url}"/>`)) wrong.push(url);
    }
    expect(wrong).toEqual([]);
  });

  test("footer is visible on homepage", async ({ page }) => {
    await page.goto("/");
    const footer = page.locator("footer");
    await expect(footer).toBeVisible();
  });
});

test("an article has the same date for visitors everywhere", () => {
  const here = process.env.TZ;
  try {
    for (const zone of ["America/Los_Angeles", "UTC", "Asia/Kolkata"]) {
      process.env.TZ = zone;
      expect(formatDate("2026-09-20"), zone).toBe("September 20, 2026");
    }
  } finally {
    if (here === undefined) delete process.env.TZ;
    else process.env.TZ = here;
  }
});
