/**
 * AI Writer: a finished article must reach the blog editor complete, clean and
 * publishable. The model and the image service are stubbed; saving is real.
 */
import { rmSync, writeFileSync } from "node:fs";
import { test, expect, type Page } from "@playwright/test";
import { CONTENT_TYPES } from "@/lib/ai/content-schemas";
import { toPayload } from "@/lib/ai/draft-tool";
import { applyImage, findImageMarkers } from "@/lib/ai/marker-processing";
import { buildSystemPrompt } from "@/lib/ai/system-prompt";
import { getAllCaseStudies, getProjects } from "@/lib/content";
import type { AIWriterPayload } from "@/types/ai-writer";
import { login } from "./admin";

/** What the model hands over, including the leftovers real runs have contained. */
const delivered = (title: string) => ({
  title,
  summary: "Choosing where to spend \u2014 and where not to.",
  category: ["AI & ML"],
  tags: ["AI workflows", "Cost"],
  cover: 'A router splitting "easy" and "hard" requests',
  images: [{ prompt: "A request moving through a router", caption: "Most requests take the short path." }],
  body: [
    `# ${title}`,
    "",
    "Keep replies under <100ms in {region}. \uE200filecite\uE202turn0file0\uE202turn0file4\uE201",
    "",
    "## Start with one workflow",
    "",
    "[IMAGE: 1]",
    "",
    "Read [the quota page](https://learn.microsoft.com/azure/quotas?utm_source=openai) first.",
    "",
    "```ts",
    "const limits: Map<string, number> = new Map(); // {kept}",
    "```",
    "",
    '[YOUTUBE: "https://www.youtube.com/watch?v=Wb4nzibutiM" "Get Started with Azure AI"]',
    "",
    "The last line of the article.",
  ].join("\n"),
  sources: ["https://learn.microsoft.com/azure/quotas"],
  notes: ["Confirm the latency target."],
});

test("a delivered draft becomes clean Markdown that publishes as MDX", async () => {
  const draft = toPayload("blog", delivered("One workflow first"));

  expect(draft.summary).toBe("Choosing where to spend - and where not to.");
  expect(draft.bodyMarkdown).not.toMatch(/[\uE000-\uF8FF]|filecite|utm_source|^# /m);
  expect(draft.bodyMarkdown).toContain("new Map(); // {kept}");
  expect(draft.bodyMarkdown).toContain("Map<string, number>");

  const markers = findImageMarkers(draft.bodyMarkdown);
  expect(markers.map((m) => [m.kind, m.prompt])).toEqual([
    ["cover", "A router splitting 'easy' and 'hard' requests"],
    ["inline", "A request moving through a router"],
  ]);

  const finished = markers.reduce((text, m) => applyImage(text, m, "https://example.com/i.png"), draft.bodyMarkdown);
  expect(finished).toContain("![Most requests take the short path.](https://example.com/i.png)");
  expect(findImageMarkers(finished)).toEqual([]);

  const { compileMDX } = await import("next-mdx-remote/rsc");
  const { default: remarkGfm } = await import("remark-gfm");
  await compileMDX({ source: finished, options: { mdxOptions: { remarkPlugins: [remarkGfm] } } });
});

test("only a piece about his own work is told what he has built", () => {
  const work = [...getProjects(), ...getAllCaseStudies()].map((w) => w.title);
  const mentioned = (type: "blog" | "social" | "case-study") =>
    work.filter((title) => buildSystemPrompt(type, CONTENT_TYPES[type]).includes(title));

  expect(mentioned("blog")).toEqual([]);
  expect(mentioned("social")).toEqual([]);
  expect(mentioned("case-study")).toEqual(work);
});

test("a short entry is plain text, because its page shows it as it is", () => {
  const entry = {
    title: "Zero Trust",
    summary:
      "I covered how [Conditional Access](https://learn.microsoft.com/entra/overview?utm_source=openai) works in **three** parts. \uE200cite\uE202turn1search1\uE201",
    tags: ["Zero Trust"],
    sources: [],
    notes: ["Check [the limits](https://learn.microsoft.com/limits)."],
  };
  const talk = toPayload("talk", entry);
  expect(talk.summary).toBe("I covered how Conditional Access works in three parts.");
  expect(talk.verificationNotes).toEqual(["Check the limits (https://learn.microsoft.com/limits)."]);

  // A post is pasted somewhere else, so its link has to survive as an address.
  expect(toPayload("social", entry).summary).toContain("Conditional Access (https://learn.microsoft.com/entra/overview) works");
});

/** Holds a stubbed response back until the test lets it go. */
function gate() {
  let open = () => {};
  const opened = new Promise<void>((resolve) => (open = resolve));
  return { open, opened };
}

/** Answer the chat request with a finished draft, after an optional chat reply, the way the route streams it. */
async function stubWriter(page: Page, draft: AIWriterPayload, reply = "") {
  const parts = [
    { type: "start" },
    { type: "data-status", data: { phase: "writing", words: 900 }, transient: true },
    { type: "text-start", id: "reply" },
    { type: "text-delta", id: "reply", delta: reply },
    { type: "text-end", id: "reply" },
    { type: "data-draft", id: "draft", data: draft },
    { type: "finish" },
  ];
  await page.route("**/api/admin/ai-writer", (route) =>
    route.fulfill({
      headers: { "content-type": "text/event-stream", "x-vercel-ai-ui-message-stream": "v1" },
      body: [...parts.map((p) => JSON.stringify(p)), "[DONE]"].map((d) => `data: ${d}\n\n`).join(""),
    })
  );
  // Never rebuild the real chatbot index from a test.
  await page.route("**/api/admin/reindex", (route) => route.abort());
}

/** Pick a content type and send a brief, the way an author does. */
async function sendBrief(page: Page, type: RegExp) {
  await page.goto("/admin/ai-writer");
  await page.getByRole("button", { name: type }).click();
  await page.locator("[data-ai-writer-input]").fill("Where a small team should start with AI");
  await page.locator("[data-ai-writer-input]").press("Enter");
}

async function writeBlogPost(page: Page, slug: string) {
  await sendBrief(page, /Blog Post/);
  await page.waitForURL(`**/admin/blog/${slug}/edit**`, { timeout: 60_000 });
}

test("a talk is saved under the video ID in its YouTube link", async ({ page }) => {
  await login(page);
  await stubWriter(page, toPayload("talk", { title: "E2E talk", summary: "About AI.", tags: ["AI"], sources: [], notes: [] }));
  let saved: unknown;
  await page.route("**/api/admin/talks", (route) => {
    saved = route.request().postDataJSON();
    return route.fulfill({ status: 500, json: { error: "Not saved in tests" } });
  });

  await sendBrief(page, /^Talk/);
  await page.getByRole("button", { name: "Save as Talk" }).click();
  const confirm = page.getByRole("button", { name: "Confirm & Save" });
  await expect(confirm).toBeDisabled();
  await page.getByPlaceholder(/youtube\.com/).fill("https://youtu.be/Wb4nzibutiM?si=share");
  await confirm.click();
  await expect.poll(() => saved).toMatchObject({ id: "Wb4nzibutiM", title: "E2E talk" });
});

test("a rejected talk says why and keeps the review window as it was", async ({ page }) => {
  await login(page);
  const tooLong = { title: "E2E talk", summary: "One more sentence. ".repeat(60), tags: ["AI"], sources: [], notes: [] };
  await stubWriter(page, toPayload("talk", tooLong), "**Abstract:** How it works. \uE200cite\uE202turn1search1\uE201");
  await sendBrief(page, /^Talk/);
  await expect(page.locator(".ai-message-content").last()).toHaveText("Abstract: How it works.");

  await page.getByRole("button", { name: "Save as Talk" }).click();
  const link = page.getByPlaceholder(/youtube\.com/);
  await link.fill("https://youtu.be/Wb4nzibutiM");
  await page.getByRole("button", { name: "Confirm & Save" }).click();
  await expect(page.getByText("Description is over the limit of 1000 characters.").last()).toBeVisible();
  await expect(link).toHaveValue("https://youtu.be/Wb4nzibutiM");
});

test.describe("finished blog post", () => {
  test.setTimeout(120_000);
  const slugs: string[] = [];
  test.afterEach(() => {
    for (const slug of slugs.splice(0)) rmSync(`content/blog/${slug}.mdx`, { force: true });
  });

  test("opens in the editor as a draft, with its images in place", async ({ page }) => {
    const title = `E2E draft ${Date.now()}`;
    const slug = title.toLowerCase().replaceAll(" ", "-");
    slugs.push(slug);
    await login(page);
    await stubWriter(page, toPayload("blog", delivered(title)));

    const images = gate();
    const saving = gate();
    const requested: string[] = [];
    await page.route("**/api/admin/ai-writer/generate-image", async (route) => {
      requested.push(route.request().postDataJSON().kind);
      await images.opened;
      await route.fulfill({ json: { url: `/images/headshot.jpg?${requested.length}` } });
    });
    await page.route(`**/api/admin/blog/${slug}`, async (route) => {
      await saving.opened;
      await new Promise((resolve) => setTimeout(resolve, 1000)); // a slow save
      await route.continue();
    });

    await writeBlogPost(page, slug);

    const body = page.locator("textarea.w-md-editor-text-input");
    await expect(body).toHaveValue(/The last line of the article\./);
    await expect(page.getByPlaceholder("Post title...")).toHaveValue(title);
    await expect(page.locator("select")).toHaveValue("draft");
    // The video embed must not swallow the text after it in the preview.
    await expect(page.locator(".w-md-editor-preview")).toContainText("The last line of the article.");
    await expect(page.getByText("Confirm the latency target.")).toBeVisible();

    // Placeholders can't go live.
    await expect.poll(() => requested).toEqual(["cover"]);
    await page.locator("select").selectOption("published");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText(/still placeholders/)).toBeVisible();
    await page.locator("select").selectOption("draft");

    images.open();
    const cover = page.getByPlaceholder("/blog/images/...");
    await expect(cover).toHaveValue("/images/headshot.jpg?1");
    await expect(page.getByText("Images: 0 of 2 ready")).toBeVisible(); // in place, still saving
    saving.open();
    await expect(page.getByText("Images: 2 of 2 ready")).toBeVisible();
    await expect(body).toHaveValue(/!\[Most requests take the short path\.\]\(\/images\/headshot\.jpg\?2\)/);
    await expect(body).not.toHaveValue(/COVER_IMAGE|GENERATE_IMAGE/);
    expect(requested).toEqual(["cover", "inline"]); // once each

    // "Ready" means saved, without pressing Save.
    await page.goto(`/admin/blog/${slug}/edit`);
    await expect(body).toHaveValue(/headshot\.jpg\?2/);
    await expect(cover).toHaveValue("/images/headshot.jpg?1");
  });

  test("warns when a finished image could not be saved", async ({ page }) => {
    const title = `E2E unsaved ${Date.now()}`;
    const slug = title.toLowerCase().replaceAll(" ", "-");
    slugs.push(slug);
    await login(page);
    await stubWriter(page, toPayload("blog", delivered(title)));
    await page.route("**/api/admin/ai-writer/generate-image", (route) =>
      route.fulfill({ json: { url: `/images/headshot.jpg?${route.request().postDataJSON().kind}` } })
    );
    await page.route(`**/api/admin/blog/${slug}`, (route) => route.fulfill({ status: 500, json: {} }));

    await writeBlogPost(page, slug);
    await expect(page.getByText(/saving the draft failed\. Press Save to keep it/)).toHaveCount(2);
  });

  test("a rewrite keeps what changed in the article while it ran", async ({ page }) => {
    const title = `E2E rewrite ${Date.now()}`;
    const slug = title.toLowerCase().replaceAll(" ", "-");
    slugs.push(slug);
    await login(page);
    await stubWriter(page, toPayload("blog", delivered(title)));
    const images = gate();
    const rewrite = gate();
    await page.route("**/api/admin/ai-writer/generate-image", async (route) => {
      await images.opened;
      await route.fulfill({ json: { url: "/images/headshot.jpg" } });
    });
    await page.route("**/api/admin/ai-writer/rewrite-section", async (route) => {
      await rewrite.opened;
      await route.fulfill({ json: { rewritten: "A better ending." } });
    });

    await writeBlogPost(page, slug);

    // Select the second of two identical lines.
    const body = page.locator("textarea.w-md-editor-text-input");
    await body.press("Control+End");
    await page.keyboard.insertText("\n\nThe last line of the article.");
    await body.evaluate((el: HTMLTextAreaElement) =>
      el.setSelectionRange(el.value.lastIndexOf("The last line"), el.value.length)
    );
    await page.getByRole("button", { name: "Rewrite" }).click();
    await page.getByPlaceholder(/What should change/).fill("Better ending");
    await page.getByPlaceholder(/What should change/).press("Enter");

    images.open();
    await expect(page.getByText("Images: 2 of 2 ready")).toBeVisible();
    rewrite.open();
    await expect(body).toHaveValue(
      /!\[Most requests take the short path\.\]\([^)]+\)[\s\S]+The last line of the article\.\n+A better ending\.$/
    );
  });

  test("keeps the draft when its title is already taken", async ({ page }) => {
    const title = `E2E clash ${Date.now()}`;
    const slug = title.toLowerCase().replaceAll(" ", "-");
    slugs.push(slug, `${slug}-2`);
    writeFileSync(`content/blog/${slug}.mdx`, `---\ntitle: ${title}\nslug: ${slug}\nstatus: draft\n---\nOriginal\n`);
    await login(page);
    await stubWriter(page, toPayload("blog", delivered(title)));
    await page.route("**/api/admin/ai-writer/generate-image", (route) => route.abort());

    await writeBlogPost(page, `${slug}-2`);
    await expect(page.locator("textarea.w-md-editor-text-input")).toHaveValue(/Start with one workflow/);
  });
});
