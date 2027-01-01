/** Types for Azure AI Foundry Responses API */

export interface ChatMessage {
  role: "user" | "assistant" | "system";
  content: string | { type: string; text?: string }[];
  parts?: { type: string; text?: string }[];
}

/** Streaming event types yielded by streamFoundryAgent() */
export type FoundryStreamEvent =
  | { type: "text-delta"; text: string }
  | { type: "done"; responseId: string };
