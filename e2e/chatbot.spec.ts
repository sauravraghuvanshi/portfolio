import { test, expect } from "@playwright/test";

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
