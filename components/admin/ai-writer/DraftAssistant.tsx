"use client";

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Image as ImageIcon,
  Loader2,
  RefreshCw,
  X,
  XCircle,
} from "lucide-react";
import { applyImage, findImageMarkers, type ImageMarker } from "@/lib/ai/marker-processing";
import type { AIWriterPayload } from "@/types/ai-writer";

interface DraftNotes {
  notes: string[];
  sources: string[];
}

const notesKey = (slug: string) => `draft-notes:${slug}`;

/** Keep the writer's notes for the editor. They are for the author only, so they never go into the post itself. */
export function rememberDraftNotes(slug: string, draft: AIWriterPayload): void {
  const { verificationNotes: notes, sources } = draft;
  if (notes.length + sources.length === 0) return;
  localStorage.setItem(notesKey(slug), JSON.stringify({ notes, sources }));
}

interface FinishedImage extends ImageMarker {
  url: string;
}

interface DraftAssistantProps {
  slug: string;
  /** Update route for this record; finished images are saved to drafts as they arrive. */
  endpoint: string;
  isDraft: boolean;
  content: string;
  onContentChange: (content: string) => void;
  coverImage: string;
  onCoverImageChange: (url: string) => void;
  editorRef: RefObject<HTMLDivElement | null>;
}

/**
 * Finishes an AI Writer draft inside the editor: creates the images its markers
 * ask for, puts them in place, and lists what to check before publishing.
 * Renders nothing for posts that have neither.
 */
export default function DraftAssistant({
  slug,
  endpoint,
  isDraft,
  content,
  onContentChange,
  coverImage,
  onCoverImageChange,
  editorRef,
}: DraftAssistantProps) {
  const autoStart = useSearchParams().get("images") === "auto";
  const [finished, setFinished] = useState<FinishedImage[]>([]);
  const [working, setWorking] = useState<string | null>(null); // marker text or image URL
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [changing, setChanging] = useState<string | null>(null);
  const [feedback, setFeedback] = useState("");
  const [notes, setNotes] = useState<DraftNotes | null>(null);

  // Images take minutes and the author keeps typing, so results are applied to the newest text.
  const latest = useRef({ content, coverImage });
  useEffect(() => {
    latest.current = { content, coverImage };
  }, [content, coverImage]);

  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  useEffect(() => {
    const saved = localStorage.getItem(notesKey(slug));
    if (saved) setNotes(JSON.parse(saved));
  }, [slug]);

  const createImage = useCallback(
    async (prompt: string, kind: ImageMarker["kind"]): Promise<string> => {
      const res = await fetch("/api/admin/ai-writer/generate-image", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt, slug, kind }),
        signal: request.current?.signal,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.url) {
        throw new Error(typeof data.error === "string" ? data.error : `Image generation failed (${res.status})`);
      }
      return data.url;
    },
    [slug]
  );

  /** Put new text in the editor without moving the author's cursor, and save it if this is a draft. */
  const apply = useCallback(
    async (next: { content: string; coverImage: string }, changedAt: number) => {
      const previous = latest.current.content;
      latest.current = next;

      const textarea = editorRef.current?.querySelector("textarea");
      const caret = textarea && document.activeElement === textarea ? textarea.selectionStart : null;
      onContentChange(next.content);
      onCoverImageChange(next.coverImage);
      if (textarea && caret !== null) {
        const shift = caret > changedAt ? next.content.length - previous.length : 0;
        requestAnimationFrame(() => {
          textarea.selectionStart = textarea.selectionEnd = Math.max(0, caret + shift);
        });
      }

      if (!isDraft) return;
      const res = await fetch(endpoint, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(next),
        signal: request.current?.signal,
      });
      if (!res.ok) throw new Error("The image is in place, but saving the draft failed. Press Save to keep it.");
    },
    [editorRef, endpoint, isDraft, onContentChange, onCoverImageChange]
  );

  /** Save an image that is now in the text. It counts as ready only after this, because the author may leave then. */
  const save = useCallback(
    async (url: string, next: { content: string; coverImage: string }, changedAt: number) => {
      setWorking(url);
      try {
        await apply(next, changedAt);
      } catch (err) {
        if (request.current?.signal.aborted) return;
        setErrors((prev) => ({ ...prev, [url]: err instanceof Error ? err.message : "Something went wrong" }));
      }
    },
    [apply]
  );

  /** Run image jobs one at a time; the image model allows only a couple of requests a minute. */
  const run = useCallback(async (jobs: { key: string; job: () => Promise<void> }[]) => {
    const controller = new AbortController();
    request.current = controller;
    for (const { key, job } of jobs) {
      setWorking(key);
      setErrors((prev) => ({ ...prev, [key]: "" }));
      try {
        await job();
      } catch (err) {
        if (controller.signal.aborted) return;
        setErrors((prev) => ({ ...prev, [key]: err instanceof Error ? err.message : "Something went wrong" }));
      }
    }
    setWorking(null);
  }, []);

  const createFromMarkers = useCallback(
    (markers: ImageMarker[]) =>
      run(
        markers.map((marker) => ({
          key: marker.raw,
          job: async () => {
            const url = await createImage(marker.prompt, marker.kind);
            const { content: text, coverImage: cover } = latest.current;
            const at = text.indexOf(marker.raw);
            if (at < 0) return; // the author removed it in the meantime
            setFinished((prev) => [...prev, { ...marker, url }]);
            await save(
              url,
              { content: applyImage(text, marker, url), coverImage: marker.kind === "cover" ? url : cover },
              at
            );
          },
        }))
      ),
    [run, createImage, save]
  );

  const changeImage = (image: FinishedImage, request: string) => {
    setChanging(null);
    setFeedback("");
    return run([
      {
        key: image.url,
        job: async () => {
          const prompt = `${image.prompt} Change from the previous version: ${request}`;
          const url = await createImage(prompt, image.kind);
          const { content: text, coverImage: cover } = latest.current;
          setFinished((prev) => prev.map((f) => (f.url === image.url ? { ...f, prompt, url } : f)));
          await save(
            url,
            {
              content: text.replaceAll(image.url, url),
              coverImage: cover === image.url ? url : cover,
            },
            text.indexOf(image.url)
          );
        },
      },
    ]);
  };

  useEffect(() => {
    if (!autoStart) return;
    // The admin shell mounts a page twice while it animates in. Waiting until it has
    // settled keeps every image from being generated, and billed, twice.
    const timer = setTimeout(() => {
      const markers = findImageMarkers(latest.current.content);
      if (markers.length > 0) createFromMarkers(markers);
    }, 1000);
    return () => clearTimeout(timer);
    // Only when the editor opens; later runs are started by hand.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const waiting = findImageMarkers(content);
  const total = waiting.length + finished.length;
  const ready = finished.filter((image) => image.url !== working).length;
  if (total === 0 && !notes) return null;

  return (
    <div className="space-y-4 rounded-xl border border-slate-800 bg-surface-dark p-5">
      {total > 0 && (
        <section aria-label="Draft images" className="space-y-2">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <ImageIcon className="h-4 w-4 text-brand-400" />
            <span className="font-semibold text-white">
              Images: {ready} of {total} ready
            </span>
            {working && <span className="text-slate-400">You can keep editing while these are created.</span>}
            {!working && waiting.length > 0 && (
              <button
                onClick={() => createFromMarkers(waiting)}
                className="ml-auto rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-brand-700"
              >
                Create {waiting.length === 1 ? "image" : `${waiting.length} images`}
              </button>
            )}
          </div>

          {waiting.map((marker) => (
            <div key={marker.raw} className="rounded-lg bg-surface-dark-2 px-3 py-2 text-xs text-slate-400">
              <div className="flex items-center gap-2">
                {working === marker.raw ? (
                  <Loader2 className="h-3.5 w-3.5 flex-shrink-0 animate-spin text-brand-400" />
                ) : errors[marker.raw] ? (
                  <XCircle className="h-3.5 w-3.5 flex-shrink-0 text-red-400" />
                ) : (
                  <Clock className="h-3.5 w-3.5 flex-shrink-0 text-slate-500" />
                )}
                <span className="truncate">
                  <span className="font-medium text-slate-300">{marker.kind === "cover" ? "Cover" : "In the article"}:</span>{" "}
                  {marker.caption || marker.prompt}
                </span>
              </div>
              {errors[marker.raw] && <p className="mt-1 pl-5 text-red-400">{errors[marker.raw]}</p>}
            </div>
          ))}

          {finished.map((image) => (
            <div key={image.url} className="rounded-lg bg-surface-dark-2 px-3 py-2 text-xs text-slate-400">
              <div className="flex items-center gap-2">
                {working === image.url ? (
                  <Loader2 className="h-3.5 w-3.5 flex-shrink-0 animate-spin text-brand-400" />
                ) : (
                  <CheckCircle2 className="h-3.5 w-3.5 flex-shrink-0 text-accent-400" />
                )}
                <span className="flex-1 truncate">
                  <span className="font-medium text-slate-300">{image.kind === "cover" ? "Cover" : "In the article"}:</span>{" "}
                  {image.caption || image.prompt}
                </span>
                <a href={image.url} target="_blank" rel="noopener noreferrer" title="Open full size">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={image.url} alt="" className="h-9 w-16 rounded object-cover" />
                </a>
                <button
                  onClick={() => setChanging(changing === image.url ? null : image.url)}
                  disabled={!!working}
                  className="inline-flex items-center gap-1 rounded px-2 py-1 text-slate-300 transition hover:bg-slate-800 disabled:opacity-40"
                >
                  <RefreshCw className="h-3 w-3" />
                  Change
                </button>
              </div>
              {errors[image.url] && <p className="mt-1 pl-5 text-red-400">{errors[image.url]}</p>}
              {changing === image.url && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (feedback.trim()) changeImage(image, feedback.trim());
                  }}
                  className="mt-2 flex gap-2 pl-5"
                >
                  <input
                    value={feedback}
                    onChange={(e) => setFeedback(e.target.value)}
                    placeholder="What should be different?"
                    autoFocus
                    className="flex-1 rounded-lg border border-slate-700 bg-surface-dark px-3 py-1.5 text-white placeholder-slate-500 outline-none focus:border-brand-500"
                  />
                  <button
                    type="submit"
                    disabled={!feedback.trim()}
                    className="rounded-lg bg-brand-600 px-3 py-1.5 font-semibold text-white transition hover:bg-brand-700 disabled:opacity-40"
                  >
                    Redo
                  </button>
                </form>
              )}
            </div>
          ))}
        </section>
      )}

      {notes && (
        <section aria-label="Check before publishing" className="text-sm">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-yellow-400" />
            <span className="font-semibold text-white">Check before publishing</span>
            <button
              onClick={() => {
                localStorage.removeItem(notesKey(slug));
                setNotes(null);
              }}
              title="Dismiss"
              className="ml-auto rounded p-1 text-slate-400 transition hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <ul className="mt-2 list-disc space-y-1 pl-9 text-slate-300">
            {notes.notes.map((note) => (
              <li key={note}>{note}</li>
            ))}
            {notes.sources.length > 0 && (
              <li>
                Sources used:{" "}
                {notes.sources.map((url, i) => (
                  <span key={url}>
                    {i > 0 && ", "}
                    <a href={url} target="_blank" rel="noopener noreferrer" className="text-brand-400 hover:underline">
                      {url.replace(/^https?:\/\/(www\.)?/, "").slice(0, 60)}
                    </a>
                  </span>
                ))}
              </li>
            )}
          </ul>
        </section>
      )}
    </div>
  );
}
