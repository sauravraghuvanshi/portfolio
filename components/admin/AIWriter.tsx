"use client";

import {
  useState,
  useCallback,
  useMemo,
  useRef,
  FormEvent,
  useEffect,
  ChangeEvent,
} from "react";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport } from "ai";
import { useRouter } from "next/navigation";
import { motion, AnimatePresence } from "framer-motion";
import {
  Send,
  ArrowLeft,
  Sparkles,
  Paperclip,
  X,
  Image as ImageIcon,
  FileText,
  Maximize2,
  Minimize2,
} from "lucide-react";
import type { AIContentType, AIWriterPayload, WriterMessage, WriterStatus } from "@/types/ai-writer";
import { CONTENT_TYPES, listQuestions } from "@/lib/ai/content-schemas";
import { triggerReindex } from "@/lib/triggerReindex";
import ContentTypeSelector from "./ai-writer/ContentTypeSelector";
import ChatMessages, { getDraft } from "./ai-writer/ChatMessages";
import ContentPreview from "./ai-writer/ContentPreview";
import { rememberDraftNotes } from "./ai-writer/DraftAssistant";
import type { ReviewModalFields } from "./ai-writer/ReviewModal";

interface Attachment {
  id: string;
  name: string;
  type: "image" | "file";
  dataUrl: string;   // base64 data URL for images
  content?: string;  // text content for files
  mimeType: string;
  size: number;
}

export default function AIWriter() {
  const router = useRouter();
  const [contentType, setContentType] = useState<AIContentType | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [isExpanded, setIsExpanded] = useState(false);
  const [writerStatus, setWriterStatus] = useState<WriterStatus | null>(null);
  const mountedRef = useRef(true);
  const contentTypeRef = useRef<AIContentType | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Keep ref in sync
  contentTypeRef.current = contentType;

  // Single transport instance — body is a function so it always reads latest contentType
  const transport = useMemo(
    () =>
      new DefaultChatTransport({
        api: "/api/admin/ai-writer",
        body: () => ({ contentType: contentTypeRef.current }),
      }),
    []
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  /** Articles go straight to their own editor: saved as a draft first, so nothing can be lost on the way. */
  const openInEditor = useCallback(
    async (type: AIContentType, draft: AIWriterPayload) => {
      setIsSaving(true);
      setSaveError(null);
      try {
        const slug = await saveDraft(type, draft);
        rememberDraftNotes(slug, draft);
        // If the author has moved on to another page, the draft waits in the list.
        if (mountedRef.current) router.push(`${getEditPath(type, slug)}?images=auto`);
      } catch (err) {
        setSaveError(err instanceof Error ? err.message : "Could not save the draft");
        setIsSaving(false);
      }
    },
    [router]
  );

  const { messages, sendMessage, regenerate, stop, status, setMessages, error } =
    useChat<WriterMessage>({
      transport,
      onData: (part) => {
        if (part.type === "data-status") setWriterStatus(part.data);
      },
      onFinish: ({ message }) => {
        const type = contentTypeRef.current;
        const draft = getDraft(message);
        if (type && draft && CONTENT_TYPES[type].longForm) openInEditor(type, draft);
      },
    });

  const isLoading = status === "streaming" || status === "submitted";
  const draft = getDraft(messages.findLast((m) => m.role === "assistant"));

  // Auto-resize textarea
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    if (isExpanded) return; // don't auto-resize when in expanded mode
    el.style.height = "auto";
    const newHeight = Math.min(el.scrollHeight, 200); // max 200px in normal mode
    el.style.height = `${newHeight}px`;
  }, [input, isExpanded]);

  const buildMessageText = useCallback(() => {
    if (!input.trim() && attachments.length === 0) return "";

    let text = input.trim();

    // Append file/image context to the message
    if (attachments.length > 0) {
      const attachmentDescriptions = attachments.map((a) => {
        if (a.type === "image") {
          return `[Attached image: ${a.name}]`;
        }
        return `[Attached file: ${a.name}]\n${a.content ?? "(binary file)"}`;
      });
      text = text
        ? `${text}\n\n${attachmentDescriptions.join("\n\n")}`
        : attachmentDescriptions.join("\n\n");
    }

    return text;
  }, [input, attachments]);

  const handleSubmit = useCallback(
    (e?: FormEvent) => {
      e?.preventDefault();
      const text = buildMessageText();
      if (!text || isLoading) return;
      setInput("");
      setAttachments([]);
      setIsExpanded(false);
      setWriterStatus(null);
      sendMessage({ text });
    },
    [buildMessageText, isLoading, sendMessage]
  );

  const handleSelectType = useCallback(
    (type: AIContentType) => {
      contentTypeRef.current = type;
      setContentType(type);
      // The opening question never changes, so it needs no model call and no waiting.
      const text = `What should it be about? Rough notes are fine. These help:\n\n${listQuestions(CONTENT_TYPES[type])}`;
      setMessages([{ id: "opening-question", role: "assistant", parts: [{ type: "text", text }] }]);
    },
    [setMessages]
  );

  const handleBack = useCallback(() => {
    stop();
    setContentType(null);
    setMessages([]);
    setInput("");
    setAttachments([]);
    setIsExpanded(false);
    setSaveError(null);
  }, [stop, setMessages]);

  /** Resolves to false when the entry was not saved, so the review window can stay open. */
  const handleSaveWithReview = useCallback(async (fields: ReviewModalFields): Promise<boolean> => {
    if (!draft || !contentType) return false;
    const config = CONTENT_TYPES[contentType];
    if (!config.saveable || !config.saveEndpoint) return false;

    setIsSaving(true);
    setSaveError(null);
    try {
      const savePayload = buildSavePayloadFromReview(contentType, draft, fields);
      const res = await fetch(config.saveEndpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(savePayload),
      });

      if (res.ok) {
        const data = await res.json();
        triggerReindex();
        const editPath = getEditPath(contentType, data.slug || data.id || data.code);
        if (editPath) router.push(editPath);
      } else {
        const { error } = await res.json().catch(() => ({}));
        setSaveError(error || `Save failed (${res.status})`);
      }
      return res.ok;
    } finally {
      setIsSaving(false);
    }
  }, [draft, contentType, router]);

  const handleRegenerate = useCallback(() => {
    setWriterStatus(null);
    regenerate();
  }, [regenerate]);

  const handleFileChange = useCallback(async (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    if (!files.length) return;

    const newAttachments: Attachment[] = [];

    for (const file of files) {
      const isImage = file.type.startsWith("image/");
      const id = `att-${Date.now()}-${Math.random().toString(36).slice(2)}`;

      if (isImage) {
        const dataUrl = await readAsDataUrl(file);
        newAttachments.push({
          id,
          name: file.name,
          type: "image",
          dataUrl,
          mimeType: file.type,
          size: file.size,
        });
      } else if (file.type === "text/plain" || file.name.endsWith(".md") || file.name.endsWith(".txt")) {
        const content = await readAsText(file);
        newAttachments.push({
          id,
          name: file.name,
          type: "file",
          dataUrl: "",
          content,
          mimeType: file.type,
          size: file.size,
        });
      } else {
        // For other files (PDF, DOCX, etc.) — attach name only for context
        newAttachments.push({
          id,
          name: file.name,
          type: "file",
          dataUrl: "",
          content: `(File: ${file.name}, ${(file.size / 1024).toFixed(1)}KB — content not readable in browser)`,
          mimeType: file.type,
          size: file.size,
        });
      }
    }

    setAttachments((prev) => [...prev, ...newAttachments]);
    // Reset input so the same file can be re-attached
    e.target.value = "";
  }, []);

  const removeAttachment = useCallback((id: string) => {
    setAttachments((prev) => prev.filter((a) => a.id !== id));
  }, []);

  const hasContent = input.trim() || attachments.length > 0;

  return (
    <div className="flex h-[calc(100vh-48px)] gap-4">
      {/* Left panel — Chat */}
      <div className="flex flex-1 flex-col min-w-0">
        {/* Header */}
        <div className="flex items-center gap-3 pb-4 border-b border-slate-800 mb-4">
          {contentType ? (
            <button
              onClick={handleBack}
              className="flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium text-slate-400 hover:bg-slate-800 hover:text-white transition-colors"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back
            </button>
          ) : (
            <div className="flex items-center gap-2">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-brand-500 to-accent-500">
                <Sparkles className="h-4 w-4 text-white" />
              </div>
              <div>
                <h1 className="text-lg font-bold text-white leading-tight">AI Writer</h1>
                <p className="text-[11px] text-slate-500">Architect-level content generation</p>
              </div>
            </div>
          )}
          {contentType && (
            <span className="rounded-full bg-brand-500/10 px-2.5 py-1 text-[11px] font-semibold text-brand-400">
              {CONTENT_TYPES[contentType].label}
            </span>
          )}
        </div>

        {/* Content area */}
        <AnimatePresence mode="wait">
          {!contentType ? (
            <motion.div
              key="selector"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="flex-1 flex items-center justify-center"
            >
              <ContentTypeSelector onSelect={handleSelectType} />
            </motion.div>
          ) : (
            <motion.div
              key="chat"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="flex flex-1 flex-col min-h-0"
            >
              <ChatMessages
                messages={messages}
                isLoading={isLoading}
                status={writerStatus}
                opensInEditor={!!CONTENT_TYPES[contentType].longForm}
                isSaving={isSaving}
                saveError={saveError}
                onOpenDraft={(d) => openInEditor(contentType, d)}
              />

              {/* Error display */}
              {error && (
                <div className="mx-1 mt-2 rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-400">
                  <p className="font-medium">Error</p>
                  <p className="mt-1 text-xs text-red-400/80">{error.message}</p>
                </div>
              )}

              {/* Input area */}
              <form
                onSubmit={handleSubmit}
                className="mt-4 border-t border-slate-800 pt-4"
              >
                {/* Attachment previews */}
                {attachments.length > 0 && (
                  <div className="mb-2 flex flex-wrap gap-2">
                    {attachments.map((att) => (
                      <div
                        key={att.id}
                        className="relative flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-2 py-1.5 text-xs text-slate-300"
                      >
                        {att.type === "image" ? (
                          <ImageIcon className="h-3.5 w-3.5 text-brand-400 flex-shrink-0" />
                        ) : (
                          <FileText className="h-3.5 w-3.5 text-accent-400 flex-shrink-0" />
                        )}
                        <span className="max-w-[140px] truncate">{att.name}</span>
                        <span className="text-[10px] text-slate-500">
                          {(att.size / 1024).toFixed(1)}KB
                        </span>
                        <button
                          type="button"
                          onClick={() => removeAttachment(att.id)}
                          className="ml-1 rounded hover:text-white transition-colors"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {/* Textarea + controls */}
                <div className="relative rounded-xl border border-slate-700 bg-slate-800/50 focus-within:border-brand-500 focus-within:ring-1 focus-within:ring-brand-500/50 transition-all">
                  <textarea
                    ref={textareaRef}
                    data-ai-writer-input
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    placeholder="Describe what you want to create, add context, or upload reference files..."
                    rows={isExpanded ? 12 : 2}
                    style={isExpanded ? undefined : { resize: "none", overflow: "hidden" }}
                    className="w-full bg-transparent px-4 py-3 pr-24 text-sm text-white placeholder-slate-500 focus:outline-none resize-y"
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey && !isExpanded) {
                        e.preventDefault();
                        handleSubmit();
                      }
                    }}
                  />

                  {/* Toolbar — inside the textarea box */}
                  <div className="flex items-center gap-1 px-3 py-2 border-t border-slate-700/60">
                    {/* File attachment */}
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/*,.txt,.md,.pdf,.docx"
                      multiple
                      className="hidden"
                      onChange={handleFileChange}
                    />
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      title="Attach files or images"
                      className="flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-slate-400 hover:bg-slate-700 hover:text-white transition-colors"
                    >
                      <Paperclip className="h-3.5 w-3.5" />
                      Attach
                    </button>

                    {/* Expand/collapse */}
                    <button
                      type="button"
                      onClick={() => setIsExpanded((v) => !v)}
                      title={isExpanded ? "Collapse" : "Expand editor"}
                      className="flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-slate-400 hover:bg-slate-700 hover:text-white transition-colors"
                    >
                      {isExpanded ? (
                        <><Minimize2 className="h-3.5 w-3.5" /> Collapse</>
                      ) : (
                        <><Maximize2 className="h-3.5 w-3.5" /> Expand</>
                      )}
                    </button>

                    <p className="ml-auto text-[10px] text-slate-600">
                      {isExpanded ? "Shift+Enter for new line · Enter to send" : "Enter to send · Shift+Enter for new line"}
                    </p>

                    {/* Send button */}
                    <button
                      type="submit"
                      disabled={isLoading || !hasContent}
                      className="flex h-7 w-7 items-center justify-center rounded-lg bg-brand-600 text-white transition-colors hover:bg-brand-500 disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      <Send className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {isExpanded && (
                  <p className="mt-1.5 text-[10px] text-slate-600 text-center">
                    Pro tip: Paste architecture notes, requirements docs, or previous blog content to help the AI Writer match your style
                  </p>
                )}
              </form>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Right panel — Preview (appears when payload is extracted) */}
      <AnimatePresence>
        {draft && contentType && !CONTENT_TYPES[contentType].longForm && (
          <motion.div
            initial={{ opacity: 0, width: 0 }}
            animate={{ opacity: 1, width: "44%" }}
            exit={{ opacity: 0, width: 0 }}
            className="border-l border-slate-800 pl-4 overflow-hidden"
          >
            <ContentPreview
              payload={draft}
              onSave={handleSaveWithReview}
              onRegenerate={handleRegenerate}
              isSaving={isSaving}
              saveError={saveError}
              contentType={contentType}
            />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

// ---- Helpers ----

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function readAsText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = reject;
    reader.readAsText(file);
  });
}

/**
 * Save a finished article as a draft and return its slug. When the title is
 * already taken it gets a number, so a name clash never costs a draft. Fields are
 * cut to the lengths the API accepts for the same reason; they can be edited later.
 */
async function saveDraft(type: AIContentType, draft: AIWriterPayload): Promise<string> {
  const fields =
    type === "blog"
      ? { description: draft.summary.slice(0, 500) }
      : {
          subtitle: draft.summary.slice(0, 300),
          timeline: draft.timeline?.slice(0, 100),
          role: draft.role?.slice(0, 200),
          client: draft.client?.slice(0, 200),
          metrics: draft.metrics,
        };

  for (let n = 1; n < 10; n++) {
    const res = await fetch(CONTENT_TYPES[type].saveEndpoint!, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...fields,
        title: n === 1 ? draft.title : `${draft.title} (${n})`,
        category: draft.category,
        tags: draft.tags,
        content: draft.bodyMarkdown,
        status: "draft",
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok) return data.slug;
    if (res.status !== 409) {
      throw new Error(typeof data.error === "string" ? data.error : `Saving the draft failed (${res.status})`);
    }
  }
  throw new Error("Several posts already use this title. Delete one of them and try again.");
}

/**
 * Convert AI payload + review modal fields to the shape expected by each admin API route.
 */
function buildSavePayloadFromReview(
  contentType: AIContentType,
  payload: AIWriterPayload,
  fields: ReviewModalFields,
): Record<string, unknown> {
  switch (contentType) {
    case "project": {
      const projTags = fields.tags || payload.tags;
      return {
        title: fields.title || payload.title,
        description: fields.description || payload.summary,
        outcomes: fields.outcomes || payload.impact,
        tags: projTags,
        category: projTags.slice(0, 2),
        techStack: fields.techStack || payload.tech,
        githubUrl: fields.githubUrl || "",
        liveUrl: fields.liveUrl || "",
        featured: fields.featured ?? false,
        year: fields.year ?? new Date().getFullYear(),
        status: fields.status ?? "draft",
      };
    }
    case "talk":
      return {
        id: fields.videoId,
        title: fields.title || payload.title,
        topic: fields.topic || payload.tags[0] || "",
        description: fields.description || payload.summary,
        featured: fields.featured ?? false,
        tags: fields.tags || payload.tags,
        status: fields.status ?? "draft",
      };
    case "event":
      return {
        title: fields.title || payload.title,
        year: fields.year ?? new Date().getFullYear(),
        format: fields.format || "Speaker",
        topic: fields.topic || payload.tags[0] || "",
        tags: fields.tags || payload.tags,
        summary: fields.summary || payload.summary,
        highlights: fields.highlights || payload.impact,
        impact: [],
        featured: fields.featured ?? false,
        status: fields.status ?? "draft",
      };
    case "adr": {
      const num = fields.number ?? payload.number ?? (Date.now() % 1000);
      const id = payload.slug || `adr-${String(num).padStart(3, "0")}`;
      const validPillars = ["reliability", "security", "cost-optimization", "operational-excellence", "performance-efficiency"];
      const wafPillars = fields.wafPillars || payload.wafPillars || ["operational-excellence"];
      return {
        id,
        number: num,
        title: fields.title || payload.title,
        status: fields.adrStatus || payload.status || "accepted",
        // Publish state is separate from the decision lifecycle above.
        publishStatus: fields.status ?? "draft",
        date: fields.date || payload.date || new Date().toISOString().slice(0, 10),
        wafPillars: wafPillars.length > 0 ? wafPillars : ["operational-excellence"],
        context: payload.context || payload.summary,
        options: payload.options || payload.impact,
        decision: fields.decision || payload.decision || payload.summary,
        rationale: payload.rationale || "",
        tradeoffs: payload.tradeoffs || "",
        outcome: payload.outcome || "",
        tags: (fields.tags || payload.tags).filter((t) => !validPillars.includes(t)),
      };
    }
    case "tech-radar-entry": {
      const techName = fields.name || payload.title;
      const techId = payload.slug || techName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
      return {
        id: techId,
        name: techName,
        quadrant: fields.quadrant || payload.quadrant || "tools",
        ring: fields.ring || payload.ring || "trial",
        summary: fields.summary || payload.summary,
        useWhen: fields.useWhen || payload.useWhen || "",
        avoidWhen: fields.avoidWhen || payload.avoidWhen || "",
        tags: (fields.tags || payload.tags).filter((t) =>
          !["adopt", "trial", "assess", "hold", "languages", "platforms", "tools", "techniques"].includes(t)
        ),
        status: fields.status ?? "draft",
      };
    }
    default:
      return payload as unknown as Record<string, unknown>;
  }
}

function getEditPath(contentType: AIContentType, id: string): string | null {
  const map: Record<string, string> = {
    blog: `/admin/blog/${id}/edit`,
    "case-study": `/admin/case-studies/${id}/edit`,
    project: `/admin/projects/${id}/edit`,
    talk: `/admin/talks/${id}/edit`,
    event: `/admin/events/${id}/edit`,
    adr: `/admin/decisions/${id}/edit`,
    "tech-radar-entry": `/admin/tech-radar/${id}/edit`,
  };
  return map[contentType] ?? null;
}
