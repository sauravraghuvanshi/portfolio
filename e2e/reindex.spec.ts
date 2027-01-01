/** The chatbot must never be left pointing at an index that has been deleted. */
import { test, expect } from "@playwright/test";
import { runRagPipeline } from "@/lib/ai/rag-pipeline";

test("a reindex that can't switch the chatbot keeps the index it is using", async () => {
  process.env.AZURE_FOUNDRY_PROJECT_ENDPOINT = "https://foundry.test";
  process.env.AZURE_OPENAI_API_KEY = "test";
  const deleted: string[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const path = new URL(String(input)).pathname;
    if (path.startsWith("/agents/")) return new Response("API keys are not accepted", { status: 403 });
    if (init?.method === "DELETE") deleted.push(path);
    if (init?.method === "POST") return Response.json({ id: path.endsWith("files") ? "new-file" : "new-store" });
    if (path.endsWith("/vector_stores")) return Response.json({ data: [{ id: "live-store", name: "portfolio-content" }] });
    if (path.endsWith("/files")) return Response.json({ data: [{ id: "live-file", purpose: "assistants" }] });
    return Response.json({ status: "completed" });
  };
  try {
    expect((await runRagPipeline()).status).toBe("error");
  } finally {
    globalThis.fetch = realFetch;
  }
  expect(deleted).toContain("/openai/vector_stores/new-store");
  expect(deleted.filter((p) => p.includes("live-"))).toEqual([]);
});
