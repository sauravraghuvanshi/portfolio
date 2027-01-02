import { test, expect } from "@playwright/test";
import { formatDate } from "@/lib/utils";

test.describe("Navigation", () => {
  test("homepage loads with correct title", async ({ page }) => {
    await page.goto("/");
    await expect(page).toHaveTitle(/Saurav Raghuvanshi/);
  });

  test("the menu leads to every page it names", async ({ page }) => {
    await page.goto("/", { waitUntil: "networkidle" });
    const menu = page.getByRole("navigation", { name: "Main navigation" });
    const pages = {
      Work: { "Case Studies": "/case-studies", Projects: "/projects" },
      Writing: { Blog: "/blog", Talks: "/talks", Events: "/events" },
      Connect: { Community: "/community", Social: "/social" },
    };
    for (const [group, items] of Object.entries(pages)) {
      for (const [item, path] of Object.entries(items)) {
        await menu.getByRole("button", { name: group }).hover();
        await menu.getByRole("menuitem", { name: new RegExp(`^${item}`) }).click();
        await expect(page).toHaveURL(path);
        // Otherwise the pointer stays on the button and the menu doesn't open again.
        await page.mouse.move(0, 600);
      }
    }
  });

  test("command palette opens with Ctrl+K", async ({ page }) => {
    await page.goto("/", { waitUntil: "networkidle" });
    await page.keyboard.press("Control+k");
    await expect(page.getByPlaceholder(/search/i)).toBeVisible();
  });

  test("the command palette downloads the résumé", async ({ page }) => {
    await page.goto("/", { waitUntil: "networkidle" });
    await page.keyboard.press("Control+k");
    const download = page.waitForEvent("download");
    await page.getByRole("option", { name: "Download Resume" }).click();
    expect(new URL((await download).url()).pathname).toBe("/resume.pdf");
    expect(await (await download).failure()).toBeNull();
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
