"use client";

import { useEffect, useRef, useState, type FormEvent, type RefObject } from "react";
import { Loader2, Wand2 } from "lucide-react";

interface RewriteSelectionProps {
  title: string;
  content: string;
  onContentChange: (content: string) => void;
  editorRef: RefObject<HTMLDivElement | null>;
}

/** Toolbar button that rewrites the text selected in the editor, in the site's own voice. */
export default function RewriteSelection({
  title,
  content,
  onContentChange,
  editorRef,
}: RewriteSelectionProps) {
  const [open, setOpen] = useState(false);
  // `nth` tells repeated words apart: the first, second or later time the passage appears.
  const [passage, setPassage] = useState({ text: "", nth: 1 });
  const [instruction, setInstruction] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // A rewrite takes a few seconds. The author may type, or an image may arrive, in the meantime.
  const latest = useRef(content);
  useEffect(() => {
    latest.current = content;
  }, [content]);

  function toggle() {
    const textarea = editorRef.current?.querySelector("textarea");
    const text = textarea?.value.slice(textarea.selectionStart, textarea.selectionEnd) ?? "";
    const nth = textarea?.value.slice(0, textarea.selectionStart).split(text).length ?? 1;
    setPassage({ text, nth });
    setError(null);
    setOpen((prev) => !prev);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!instruction.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/ai-writer/rewrite-section", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ selectedText: passage.text, feedback: instruction, title }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Rewrite failed (${res.status})`);

      // Textareas always report \n, but a file saved on Windows can hold \r\n.
      const pieces = latest.current.replace(/\r\n/g, "\n").split(passage.text);
      if (pieces.length <= passage.nth) throw new Error("The selected text has changed. Select it again.");
      // Keep the blank lines around the passage, or it would run into its neighbours.
      const before = passage.text.match(/^\s*/)![0];
      const after = passage.text.match(/\s*$/)![0];
      onContentChange(
        pieces.slice(0, passage.nth).join(passage.text) +
          before + data.rewritten + after +
          pieces.slice(passage.nth).join(passage.text)
      );
      setOpen(false);
      setInstruction("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Rewrite failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="relative">
      <button
        onClick={toggle}
        aria-expanded={open}
        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-surface-dark px-3 py-2 text-sm text-slate-300 transition hover:bg-slate-800"
      >
        <Wand2 className="h-4 w-4" />
        Rewrite
      </button>
      {open && (
        <div className="absolute left-0 top-full z-20 mt-2 w-96 max-w-[80vw] space-y-2 rounded-xl border border-slate-700 bg-surface-dark p-3 text-sm shadow-xl">
          {passage.text.trim() ? (
            <form onSubmit={submit} className="space-y-2">
              <p className="line-clamp-2 text-xs italic text-slate-400">{passage.text.trim()}</p>
              <input
                value={instruction}
                onChange={(e) => setInstruction(e.target.value)}
                placeholder="What should change? e.g. shorter, add an example"
                autoFocus
                disabled={busy}
                className="w-full rounded-lg border border-slate-700 bg-surface-dark-2 px-3 py-2 text-white placeholder-slate-500 outline-none focus:border-brand-500"
              />
              {error && <p className="text-xs text-red-400">{error}</p>}
              <button
                type="submit"
                disabled={busy || !instruction.trim()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3 py-1.5 font-medium text-white transition hover:bg-brand-700 disabled:opacity-50"
              >
                {busy && <Loader2 className="h-4 w-4 animate-spin" />}
                {busy ? "Rewriting..." : "Rewrite"}
              </button>
            </form>
          ) : (
            <p className="text-slate-300">Select the text you want to change in the editor, then press Rewrite.</p>
          )}
        </div>
      )}
    </div>
  );
}
