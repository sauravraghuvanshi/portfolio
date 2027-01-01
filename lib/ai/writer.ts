/**
 * Model calls for the AI Writer.
 *
 * The writer calls its model directly instead of going through the chatbot's
 * Foundry agent, so it can run a stronger model with its own instructions. It
 * borrows the agent's tools (portfolio index, web search, Microsoft Learn), which
 * keeps its grounding in step with the chatbot, including after a reindex.
 */

import type { ChatMessage } from "@/types/foundry";
import type { AIWriterPayload } from "@/types/ai-writer";
import { fetchWithRetry, getFoundryHeaders, messageText, parseSSE } from "./foundry-agent";

export const WRITER_MODEL = process.env.AI_WRITER_MODEL || "gpt-6.3-astra";

const LABEL = "ai-writer";

export type WriterEvent =
  | { type: "text"; text: string }
  | { type: "research" }
  | { type: "writing"; words: number }
  | { type: "draft"; args: Record<string, unknown> };

interface Tool {
  type: string;
  [key: string]: unknown;
}

/** The run broke for a reason that a fresh attempt can get past. */
class InterruptedRun extends Error {
  waitMs: number;
  constructor(message: string, waitMs: number) {
    super(message);
    this.waitMs = waitMs;
  }
}

function projectEndpoint(): string {
  const endpoint = process.env.AZURE_FOUNDRY_PROJECT_ENDPOINT;
  if (!endpoint) throw new Error("Missing AZURE_FOUNDRY_PROJECT_ENDPOINT");
  return endpoint.replace(/\/$/, "");
}

/** The chatbot agent's tools. Without them the writer would be guessing, so a failure here stops the run. */
async function getGroundingTools(headers: Record<string, string>): Promise<Tool[]> {
  const agentName = process.env.AZURE_FOUNDRY_AGENT_NAME;
  if (!agentName) throw new Error("Missing AZURE_FOUNDRY_AGENT_NAME");
  const res = await fetch(
    `${projectEndpoint()}/agents/${agentName}?api-version=2025-05-15-preview`,
    { headers }
  );
  if (!res.ok) throw new Error(`Could not load the portfolio grounding tools (${res.status})`);
  const agent = await res.json();
  const tools: Tool[] = agent.versions?.latest?.definition?.tools ?? [];
  return tools.map((t) => {
    // Read-only documentation lookups; waiting for approval would stall the stream.
    if (t.type === "mcp") return { ...t, require_approval: "never" };
    // The default returns about 18K tokens, re-read on every later step of the run.
    if (t.type === "file_search") return { ...t, max_num_results: 6 };
    return t;
  });
}

/** Chat history as model input. A delivered draft is part of the conversation, so follow-up edits have something to edit. */
function toInput(messages: ChatMessage[]): { role: string; content: string }[] {
  return messages.flatMap((m) => {
    const draft = m.parts?.find((part) => part.type === "data-draft") as
      | { data?: AIWriterPayload }
      | undefined;
    const content = [messageText(m), draft?.data && `[Draft delivered]\n${JSON.stringify(draft.data)}`]
      .filter(Boolean)
      .join("\n\n");
    return content ? [{ role: m.role === "user" ? "user" : "assistant", content }] : [];
  });
}

async function createResponse(body: Record<string, unknown>, headers: Record<string, string>) {
  const res = await fetchWithRetry(
    `${projectEndpoint()}/openai/v1/responses`,
    { method: "POST", headers, body: JSON.stringify({ model: WRITER_MODEL, store: false, ...body }) },
    LABEL
  );
  if (!res.ok) {
    const detail = await res.text();
    console.error(`[${LABEL}] ${WRITER_MODEL} error:`, res.status, detail);
    throw new Error(`The writing model returned an error (${res.status}). ${detail.slice(0, 300)}`);
  }
  return res;
}

async function* runOnce(
  instructions: string,
  messages: ChatMessage[],
  tool: Tool
): AsyncGenerator<WriterEvent> {
  const headers = await getFoundryHeaders();
  const res = await createResponse(
    {
      instructions,
      input: toInput(messages),
      tools: [...(await getGroundingTools(headers)), tool],
      reasoning: { effort: "medium" },
      // Bound one run so research cannot use up the deployment's per-minute quota.
      max_tool_calls: 10,
      max_output_tokens: 24_000,
      stream: true,
    },
    headers
  );
  if (!res.body) throw new Error("The writing model returned an empty response");

  let written = 0;
  let reported = 0;
  for await (const sse of parseSSE(res.body, LABEL)) {
    if (sse.data === "[DONE]") break;
    const event = JSON.parse(sse.data);
    switch (event.type) {
      case "response.output_item.added":
        if (/^(web_search|file_search|mcp)_call$/.test(event.item.type)) yield { type: "research" };
        break;
      case "response.output_text.delta":
        yield { type: "text", text: event.delta };
        break;
      case "response.function_call_arguments.delta": {
        // About six characters per English word; close enough for a progress counter.
        written += event.delta.length;
        const words = Math.round(written / 6);
        if (words - reported >= 20) {
          reported = words;
          yield { type: "writing", words };
        }
        break;
      }
      case "response.function_call_arguments.done": {
        const args = JSON.parse(event.arguments);
        if (!args.title) throw new InterruptedRun("The writing model handed over an empty draft", 0);
        yield { type: "draft", args };
        break;
      }
      case "response.incomplete":
        throw new Error("The draft was cut off before it was finished. Please try again.");
      case "response.failed":
      case "error": {
        const error = event.response?.error ?? event;
        throw new InterruptedRun(
          error.message ?? "The writing model stopped unexpectedly",
          error.code === "rate_limit_exceeded" ? 60_000 : 2_000
        );
      }
    }
  }
}

/**
 * Run one turn of the conversation: chat text (a question, a compact entry), a
 * finished draft, or both. Runs last a minute or more, and now and then one loses
 * its connection or hits the per-minute token limit. If nothing has reached the
 * author yet, it starts over once instead of losing the piece.
 */
export async function* streamWriter(
  instructions: string,
  messages: ChatMessage[],
  tool: Tool
): AsyncGenerator<WriterEvent> {
  for (let attempt = 1; ; attempt++) {
    let delivered = false;
    try {
      for await (const event of runOnce(instructions, messages, tool)) {
        if (event.type === "text" || event.type === "draft") delivered = true;
        yield event;
      }
      return;
    } catch (err) {
      // fetch reports a dropped connection as a TypeError.
      const waitMs = err instanceof InterruptedRun ? err.waitMs : err instanceof TypeError ? 2_000 : null;
      if (waitMs === null || delivered || attempt === 2) throw err;
      console.warn(`[${LABEL}] Run interrupted, starting over in ${waitMs / 1000}s:`, err);
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
  }
}

/** A single answer with no tools, for small edits such as rewriting a selected passage. */
export async function writeText(instructions: string, input: string): Promise<string> {
  const headers = await getFoundryHeaders();
  const res = await createResponse({ instructions, input, reasoning: { effort: "low" } }, headers);
  const data = await res.json();
  return (data.output ?? [])
    .filter((item: { type: string }) => item.type === "message")
    .flatMap((item: { content: { type: string; text?: string }[] }) => item.content)
    .filter((c: { type: string }) => c.type === "output_text")
    .map((c: { text?: string }) => c.text ?? "")
    .join("");
}
