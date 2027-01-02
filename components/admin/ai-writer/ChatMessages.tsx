"use client";

import { useEffect, useRef } from "react";
import { motion } from "framer-motion";
import { Bot, FileText, User, Loader2 } from "lucide-react";
import type { AIWriterPayload, WriterMessage, WriterStatus } from "@/types/ai-writer";
import { stripCitationTokens } from "@/lib/ai/marker-processing";

/** Extract text content from a message's parts array. */
function getMessageText(msg: WriterMessage): string {
  return msg.parts
    .filter((p): p is { type: "text"; text: string } => p.type === "text")
    .map((p) => p.text)
    .join("");
}

/** The finished piece a message delivered, if any. */
export function getDraft(msg: WriterMessage | undefined): AIWriterPayload | null {
  for (const part of msg?.parts ?? []) {
    if (part.type === "data-draft") return part.data;
  }
  return null;
}

function progressLabel(status: WriterStatus | null): string {
  if (status?.phase === "research") return "Reading sources and your portfolio…";
  if (status?.phase === "writing") return `Writing… about ${status.words} words so far`;
  return "Thinking…";
}

interface ChatMessagesProps {
  messages: WriterMessage[];
  isLoading: boolean;
  status: WriterStatus | null;
  /** Articles open in their own editor; compact entries are reviewed in the side panel. */
  opensInEditor: boolean;
  isSaving: boolean;
  saveError: string | null;
  onOpenDraft: (draft: AIWriterPayload) => void;
}

export default function ChatMessages({
  messages,
  isLoading,
  status,
  opensInEditor,
  isSaving,
  saveError,
  onOpenDraft,
}: ChatMessagesProps) {
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, isLoading, status]);

  if (messages.length === 0) return null;

  return (
    <div
      ref={scrollRef}
      className="flex-1 overflow-y-auto space-y-4 pr-1 scrollbar-hide"
    >
      {messages.map((msg) => {
        const text = getMessageText(msg);
        const draft = getDraft(msg);
        if (!text && !draft) return null;
        return (
          <motion.div
            key={msg.id}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.2 }}
            className={`flex gap-3 ${msg.role === "user" ? "justify-end" : "justify-start"}`}
          >
            {msg.role === "assistant" && (
              <div className="flex-shrink-0 mt-1">
                <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-brand-500/15 text-brand-400">
                  <Bot className="h-3.5 w-3.5" />
                </div>
              </div>
            )}

            <div
              className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed ${
                msg.role === "user"
                  ? "bg-brand-600 text-white rounded-br-md"
                  : "bg-slate-800 text-slate-200 rounded-bl-md"
              }`}
            >
              {msg.role === "assistant" ? (
                text && (
                  <div className="ai-message-content whitespace-pre-wrap">
                    {formatAIMessage(stripCitationTokens(text))}
                  </div>
                )
              ) : (
                <p className="whitespace-pre-wrap">{text}</p>
              )}
              {draft && (
                <div className={`flex items-start gap-2.5 ${text ? "mt-3 border-t border-slate-700 pt-3" : ""}`}>
                  <FileText className="mt-0.5 h-4 w-4 flex-shrink-0 text-brand-400" />
                  <div>
                    <p className="font-semibold text-white">{draft.title}</p>
                    <p className="text-xs text-slate-400">
                      {!opensInEditor
                        ? "Ready to review in the panel on the right."
                        : isSaving
                          ? "Saved as a draft. Opening it in the editor…"
                          : "Your draft is ready."}
                    </p>
                    {opensInEditor && saveError && (
                      <p className="mt-1 text-xs text-red-400">{saveError}</p>
                    )}
                    {opensInEditor && !isSaving && !isLoading && (
                      <button
                        onClick={() => onOpenDraft(draft)}
                        className="mt-2 rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-brand-500"
                      >
                        Open in editor
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>

            {msg.role === "user" && (
              <div className="flex-shrink-0 mt-1">
                <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-slate-700 text-slate-300">
                  <User className="h-3.5 w-3.5" />
                </div>
              </div>
            )}
          </motion.div>
        );
      })}

      {isLoading && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          className="flex gap-3"
        >
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-brand-500/15 text-brand-400 flex-shrink-0">
            <Bot className="h-3.5 w-3.5" />
          </div>
          <div
            role="status"
            className="flex items-center gap-2.5 rounded-2xl rounded-bl-md bg-slate-800 px-4 py-3 text-sm text-slate-300"
          >
            <Loader2 className="h-4 w-4 animate-spin text-brand-400" />
            {progressLabel(status)}
          </div>
        </motion.div>
      )}
    </div>
  );
}

/**
 * Simple markdown-like formatting for AI messages.
 * Renders bold and code blocks using safe React elements (no innerHTML).
 */
function formatAIMessage(content: string): React.ReactNode {
  // Split by code blocks
  const parts = content.split(/(```[\s\S]*?```)/g);

  return parts.map((part, i) => {
    if (part.startsWith("```") && part.endsWith("```")) {
      const inner = part.slice(3, -3);
      const firstNewline = inner.indexOf("\n");
      const code = firstNewline > -1 ? inner.slice(firstNewline + 1) : inner;
      return (
        <pre
          key={i}
          className="my-2 overflow-x-auto rounded-lg bg-slate-900 p-3 text-xs text-slate-300 border border-slate-700"
        >
          <code>{code}</code>
        </pre>
      );
    }

    // Bold text — split on **…** markers and render as React elements
    const boldParts = part.split(/\*\*(.*?)\*\*/g);
    return (
      <span key={i}>
        {boldParts.map((segment, j) =>
          j % 2 === 1 ? (
            <strong key={j} className="font-semibold text-white">
              {segment}
            </strong>
          ) : (
            segment
          )
        )}
      </span>
    );
  });
}
