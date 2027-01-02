import { test, expect } from "@playwright/test";
import { getKnownLinks, keepKnownLinks } from "@/lib/ai/known-links";
import { getPortfolioDocuments } from "@/lib/ai/rag-pipeline";
import { SITE_URL } from "@/lib/constants";
import { getCertifications, getEvents, getProfile, getProjects } from "@/lib/content";

/** Their demos ask for a Microsoft sign-in. */
const CODE_ONLY = ["marina-meals", "frontier-boardroom"];

test("the chatbot can look up every public link", () => {
  const text = getPortfolioDocuments().map((doc) => doc.content).join("\n");
  const { email, social } = getProfile();
  const links = [
    email, social.calendly, social.linkedin,
    ...getProjects().flatMap((p) => [`${SITE_URL}/projects/${p.id}`, p.githubUrl, CODE_ONLY.includes(p.id) ? "#" : p.liveUrl]),
    ...getEvents().map((e) => `${SITE_URL}/events/${e.slug}`),
    ...getCertifications().map((c) => c.verifyUrl),
  ].filter((link) => link !== "#");
  expect(links.length).toBeGreaterThan(60);
  expect(links.filter((link) => !text.includes(link))).toEqual([]);
  expect(text).not.toMatch(/: #$/m);
});

test("the chatbot can't send visitors to a demo that asks for a sign-in", () => {
  const known = getKnownLinks();
  for (const project of getProjects().filter((p) => CODE_ONLY.includes(p.id))) {
    expect(known).toContain(project.githubUrl);
    expect(known).not.toContain(project.liveUrl.replace(/\/$/, ""));
  }
});

test("a made-up link never reaches a visitor, however the answer is cut up", async () => {
  const known = new Set(["https://github.com/someone/real", "me@example.com"]);
  const answer =
    "See [the code](https://github.com/someone/real) or https://github.com/someone/real/. " +
    "Not [the demo](https://made-up.example/demo) or https://made-up.example/x here. " +
    "[1] And [write](mailto:me@example.com) [soon";
  for (let size = 1; size <= answer.length; size++) {
    const parts = async function* () {
      for (let i = 0; i < answer.length; i += size) yield answer.slice(i, i + size);
    };
    let seen = "";
    for await (const text of keepKnownLinks(parts(), known)) seen += text;
    expect(seen).toBe(
      "See [the code](https://github.com/someone/real) or https://github.com/someone/real/. " +
      "Not the demo or  here. [1] And [write](mailto:me@example.com) [soon"
    );
  }
});

test("chat answers never show the search tool's citation codes", async ({ page }) => {
  const answer = "He is a **Digital Solution Engineer**. \uE200filecite\uE202turn0file0\uE202turn0file4\uE201\n\nAsk me more. \uE200filecite\uE202turn1fi";
  const events = [
    { type: "start" },
    { type: "text-start", id: "t" },
    { type: "text-delta", id: "t", delta: answer },
    { type: "text-end", id: "t" },
    { type: "finish" },
  ];
  await page.route("**/api/chat", (route) =>
    route.fulfill({
      headers: { "content-type": "text/event-stream", "x-vercel-ai-ui-message-stream": "v1" },
      body: [...events.map((e) => JSON.stringify(e)), "[DONE]"].map((d) => `data: ${d}\n\n`).join(""),
    })
  );

  await page.goto("/");
  await page.getByRole("button", { name: "Open chat assistant" }).click();
  await page.getByPlaceholder("Ask about Saurav...").fill("What does he do?");
  await page.getByPlaceholder("Ask about Saurav...").press("Enter");

  const chat = page.getByLabel("Chat with Saurav's AI assistant");
  await expect(chat).toContainText("Ask me more.");
  await expect(chat).not.toContainText(/filecite|turn\d/);
});
