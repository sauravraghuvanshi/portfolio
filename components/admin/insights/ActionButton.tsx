"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { RefreshCw } from "lucide-react";
import { cn } from "@/lib/utils";
import { CONTROL } from "./parts";

/** Starts something on the server and then shows the page again with what it found. */
export function ActionButton({
  label,
  busy,
  url,
  auto = false,
}: {
  label: string;
  busy: string;
  /** What to start. Without it, the page only measures again. */
  url?: string;
  /** Start without waiting for a click. */
  auto?: boolean;
}) {
  const router = useRouter();
  const [working, setWorking] = useState(false);
  const [renewing, startRenewing] = useTransition();
  const [problem, setProblem] = useState("");
  const button = useRef<HTMLButtonElement>(null);
  const started = useRef(false);

  useEffect(() => {
    if (!auto || started.current) return;
    started.current = true;
    button.current?.click();
  }, [auto]);

  async function run() {
    setProblem("");
    if (url) {
      setWorking(true);
      try {
        const res = await fetch(url, { method: "POST" });
        if (!res.ok) throw new Error((await res.json().catch(() => null))?.error);
      } catch (err) {
        setProblem((err instanceof Error && err.message) || "That didn't work. Try again in a minute.");
        return;
      } finally {
        setWorking(false);
      }
    }
    startRenewing(() => router.refresh());
  }

  const waiting = working || renewing;
  return (
    <span className="inline-flex flex-wrap items-center gap-3">
      <button ref={button} type="button" onClick={run} disabled={waiting} className={CONTROL}>
        <RefreshCw aria-hidden className={cn("h-4 w-4", waiting && "motion-safe:animate-spin")} />
        {waiting ? busy : label}
      </button>
      <span role="status" className="text-sm text-rose-300 empty:hidden">
        {problem}
      </span>
    </span>
  );
}
