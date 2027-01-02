/** Drafts stay private until they are published, and the author can keep editing them. */
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { test, expect } from "@playwright/test";
import { login } from "./admin";

for (const dir of ["blog", "case-studies"]) {
  test(`a draft in ${dir} is not public`, async ({ request }) => {
    const slug = `e2e-hidden-${Date.now()}`;
    const file = `content/${dir}/${slug}.mdx`;
    const fields = ["title", "description", "subtitle"].map((f) => `${f}: Hidden ${f}`).join("\n");
    writeFileSync(file, `---\n${fields}\nslug: ${slug}\nstatus: draft\ntags: []\nmetrics: []\n---\nHidden body\n`);
    try {
      expect(await (await request.get(`/${dir}/${slug}`)).text()).not.toContain("Hidden ");
    } finally {
      rmSync(file, { force: true });
    }
  });
}

test("a draft can be saved again from its editor", async ({ page }) => {
  const title = `E2E draft ${Date.now()}`;
  const records = {
    projects: { title },
    talks: { id: "e2eDraftTlk", title },
    events: { title },
    certifications: { code: "E2E-DRAFT", name: title },
  };
  await login(page);
  for (const [type, fields] of Object.entries(records)) {
    const file = `content/${type}.json`;
    const original = readFileSync(file);
    const data = { ...fields, status: "draft" };
    const created = await (await page.request.post(`/api/admin/${type}`, { data })).json();
    const url = `/api/admin/${type}/${created.id ?? created.slug ?? created.code}`;
    const saved = await page.request.put(url, { data });
    const again = await page.request.post(`/api/admin/${type}`, { data });
    await page.request.delete(url);
    writeFileSync(file, original);
    expect(saved.status(), `saving a draft in ${type}`).toBe(200);
    expect(again.status(), `creating over a draft in ${type}`).toBe(409);
  }
});

test("a rejected save says why and keeps the editor as it was", async ({ page }) => {
  await login(page);
  await page.goto("/admin/blog/new");
  const description = page.getByPlaceholder(/Short description/);
  await page.getByPlaceholder("Post title...").fill("E2E rejected");
  await description.fill("x".repeat(501));
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Description is over the limit of 500 characters.")).toBeVisible();
  await expect(description).toHaveValue("x".repeat(501));
});
