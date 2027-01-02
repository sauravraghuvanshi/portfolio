import type { UIMessage } from "ai";

export type AIContentType = "blog" | "case-study" | "project" | "talk" | "event" | "social" | "adr" | "tech-radar-entry";

export interface ContentTypeConfig {
  key: AIContentType;
  label: string;
  description: string;
  icon: string; // lucide icon name
  requiredQuestions: string[];
  optionalQuestions: string[];
  saveable: boolean; // false for social (clipboard-only)
  saveEndpoint?: string; // admin API route
  longForm?: boolean; // full articles: saved as a draft and opened in their own editor
  aboutMyWork?: boolean; // the piece documents something the author did, so the writer gets his past work
}

export interface GroundingResult {
  title: string;
  url: string;
  snippet: string;
}

export interface AIWriterPayload {
  contentType: AIContentType;
  title: string;
  slug: string;
  summary: string;
  bodyMarkdown: string;
  category: string[];
  tags: string[];
  tech: string[];
  impact: string[];
  sources: string[];
  verificationNotes: string[];
  githubUrl?: string;
  liveUrl?: string;
  // Case study fields
  timeline?: string;
  role?: string;
  client?: string;
  metrics?: { value: string; label: string }[];
  // Tech Radar Entry fields
  ring?: string;
  quadrant?: string;
  useWhen?: string;
  avoidWhen?: string;
  // ADR fields
  number?: number;
  status?: string;
  date?: string;
  wafPillars?: string[];
  context?: string;
  options?: string[];
  decision?: string;
  rationale?: string;
  tradeoffs?: string;
  outcome?: string;
}

/** Progress shown in the chat while the writer is working. */
export interface WriterStatus {
  phase: "thinking" | "research" | "writing";
  words?: number;
}

export type WriterMessage = UIMessage<
  unknown,
  { status: WriterStatus; draft: AIWriterPayload }
>;
