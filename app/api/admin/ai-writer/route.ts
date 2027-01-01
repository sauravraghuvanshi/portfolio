import { createUIMessageStream, createUIMessageStreamResponse } from "ai";
import { auth } from "@/auth";
import { CONTENT_TYPES } from "@/lib/ai/content-schemas";
import { draftTool, toPayload } from "@/lib/ai/draft-tool";
import { buildSystemPrompt } from "@/lib/ai/system-prompt";
import { streamWriter } from "@/lib/ai/writer";
import { checkRateLimit, rateLimitResponse } from "@/lib/rate-limit";
import type { AIContentType, WriterMessage, WriterStatus } from "@/types/ai-writer";
import type { ChatMessage } from "@/types/foundry";

export const maxDuration = 300; // 5 min

/** App Service closes a connection that stays silent for about four minutes; research can be quiet for a while. */
const HEARTBEAT_MS = 15_000;

export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user) {
    return new Response("Unauthorized", { status: 401 });
  }

  const rl = checkRateLimit(`ai-writer:${session.user.id}`, { limit: 3, windowSeconds: 60 });
  if (!rl.allowed) return rateLimitResponse(rl.resetInSeconds);

  const body = await req.json();
  const messages = body.messages as ChatMessage[];
  const contentType = body.contentType as AIContentType;
  const config = CONTENT_TYPES[contentType];
  if (!config) {
    return new Response("Invalid content type", { status: 400 });
  }

  const stream = createUIMessageStream<WriterMessage>({
    execute: async ({ writer }) => {
      let status: WriterStatus = { phase: "thinking" };
      const sendStatus = () => writer.write({ type: "data-status", data: status, transient: true });
      sendStatus();
      const heartbeat = setInterval(sendStatus, HEARTBEAT_MS);

      const textId = "reply";
      let textOpen = false;
      try {
        for await (const event of streamWriter(
          buildSystemPrompt(contentType, config),
          messages,
          draftTool(contentType)
        )) {
          if (event.type === "text") {
            if (!textOpen) writer.write({ type: "text-start", id: textId });
            textOpen = true;
            writer.write({ type: "text-delta", id: textId, delta: event.text });
          } else if (event.type === "draft") {
            writer.write({ type: "data-draft", id: "draft", data: toPayload(contentType, event.args) });
          } else {
            status = event.type === "writing" ? { phase: "writing", words: event.words } : { phase: "research" };
            sendStatus();
          }
        }
        if (textOpen) writer.write({ type: "text-end", id: textId });
      } finally {
        clearInterval(heartbeat);
      }
    },
    onError: (err) => {
      console.error("[ai-writer] Stream error:", err);
      return err instanceof Error ? err.message : "Something went wrong while writing. Please try again.";
    },
  });

  return createUIMessageStreamResponse({ stream });
}
