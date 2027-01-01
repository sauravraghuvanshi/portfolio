import { existsSync } from "node:fs";
import type { Page } from "@playwright/test";

if (!process.env.ADMIN_PASSWORD && existsSync(".env.local")) process.loadEnvFile(".env.local");

/** Sign in to the admin panel with ADMIN_USERNAME and ADMIN_PASSWORD, from the environment or .env.local. */
export async function login(page: Page, base = ""): Promise<void> {
  const { ADMIN_USERNAME, ADMIN_PASSWORD } = process.env;
  if (!ADMIN_USERNAME || !ADMIN_PASSWORD) {
    throw new Error("Set ADMIN_USERNAME and ADMIN_PASSWORD to run the admin tests");
  }
  await page.goto(`${base}/admin/login`);
  await page.fill('input[name="username"]', ADMIN_USERNAME);
  await page.fill('input[name="password"]', ADMIN_PASSWORD);
  await page.click('button[type="submit"]');
  await page.waitForURL(`${base}/admin`, { timeout: 60_000 });
}
