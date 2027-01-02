import { streamFoundryAgent } from "@/lib/ai/foundry-agent";
import { buildChatbotSystemPrompt } from "@/lib/ai/chatbot-prompt";
import { getKnownLinks, keepKnownLinks } from "@/lib/ai/known-links";
import { recordAction } from "@/lib/analytics-store";
import { ChatRequestSchema } from "@/lib/api-schemas";
import { countsAsVisitor } from "@/lib/counts-as-visitor";
import { refuseSite, refuseVisitor } from "@/lib/rate-limit";
import type { ChatMessage } from "@/types/foundry";

export const maxDuration = 60;

/** Encode a UI message stream SSE line */
function sse(data: unknown): Uint8Array {
  return new TextEncoder().encode(`data: ${JSON.stringify(data)}\n\n`);
}

async function* answer(messages: ChatMessage[]) {
  for await (const event of streamFoundryAgent(buildChatbotSystemPrompt(), messages, "chatbot", true, 2_000)) {
    if (event.type === "text-delta") yield event.text;
  }
}

export async function POST(req: Request) {
  const refused = refuseVisitor(req, "chatbot", { limit: 10, windowSeconds: 3600 });
  if (refused) return refused;

  const parsed = ChatRequestSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return Response.json({ error: parsed.error.issues[0].message }, { status: 400 });
  }
  const { messages } = parsed.data;

  const full = refuseSite("chatbot");
  if (full) return full;
  if (await countsAsVisitor(req)) recordAction({ action: "chat" });

  const textId = `txt-${Date.now()}`;

  const stream = new ReadableStream({
    async start(controller) {
      controller.enqueue(sse({ type: "start", messageId: `msg-${Date.now()}` }));
      controller.enqueue(sse({ type: "start-step" }));
      controller.enqueue(sse({ type: "text-start", id: textId }));

      try {
        for await (const delta of keepKnownLinks(answer(messages), getKnownLinks())) {
          controller.enqueue(sse({ type: "text-delta", id: textId, delta }));
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.error("[chatbot] Stream error:", msg);
        controller.enqueue(
          sse({ type: "text-delta", id: textId, delta: "Sorry, something went wrong. Please try again." })
        );
      }

      controller.enqueue(sse({ type: "text-end", id: textId }));
      controller.enqueue(sse({ type: "finish-step" }));
      controller.enqueue(sse({ type: "finish" }));
      controller.enqueue(new TextEncoder().encode("data: [DONE]\n\n"));
      controller.close();
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream",
      "cache-control": "no-cache, no-transform",
      "connection": "keep-alive",
      "x-vercel-ai-ui-message-stream": "v1",
      "x-accel-buffering": "no",
    },
  });
}
