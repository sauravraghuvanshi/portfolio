import type { ReactNode } from "react";
import { MotionCard } from "@/components/admin/ui/MotionCard";
import { ago, number } from "@/lib/admin-format";
import { cn } from "@/lib/utils";

/** Building blocks of the Analytics, SEO and Infrastructure pages: the answer first, then the numbers, then where they come from. */

export type Tone = "good" | "watch" | "bad" | "calm";
export const FILL: Record<Tone, string> = {
  good: "bg-emerald-400",
  watch: "bg-amber-400",
  bad: "bg-rose-400",
  calm: "bg-brand-400",
};
export const INK: Record<Tone, string> = {
  good: "text-emerald-400",
  watch: "text-amber-400",
  bad: "text-rose-400",
  calm: "text-brand-400",
};

/** The look of every button and link beside a verdict. */
export const CONTROL =
  "inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-surface-dark px-3 py-2 text-sm font-medium text-slate-200 transition hover:border-brand-500/60 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 disabled:cursor-wait disabled:opacity-60";

/** One sentence that says how things stand. Put what matters in <strong>. */
export function Verdict({
  page,
  tone,
  children,
  note,
  actions,
}: {
  page: string;
  tone: Tone;
  children: ReactNode;
  note?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="flex flex-wrap items-start justify-between gap-x-8 gap-y-4">
      <div className="relative min-w-72 max-w-3xl flex-1 pl-5">
        <span aria-hidden className={cn("absolute inset-y-1 left-0 w-[3px] rounded-full", FILL[tone])} />
        <h1 className="text-xs font-semibold uppercase tracking-wider text-brand-400">{page}</h1>
        <p
          data-testid="verdict"
          className="mt-2 text-2xl font-semibold leading-snug tracking-tight text-slate-400 lg:text-[28px] [&_strong]:font-semibold [&_strong]:text-white"
        >
          {children}
        </p>
        {note && <p className="mt-2 text-sm text-slate-400">{note}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

/** A card whose title is the finding, and whose last line says who measured it and when. */
export function Panel({
  title,
  note,
  source,
  at,
  error,
  className,
  children,
}: {
  title: ReactNode;
  note?: ReactNode;
  source?: ReactNode;
  at?: number | string;
  /** Why the numbers could not be renewed. They are then from `at`. */
  error?: string;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <MotionCard className={cn("flex flex-col p-5", className)}>
      <h2 className="text-base font-semibold text-white">{title}</h2>
      {note && <p className="mt-1 text-sm text-slate-400">{note}</p>}
      <div className="mt-4 flex-1">{children}</div>
      {source && (
        <p className="mt-5 border-t border-slate-800/80 pt-3 font-mono text-[11px] leading-relaxed text-slate-400">
          {source}
          {at && ` · ${ago(at)}`}
          {error && <span className="text-amber-300"> · could not be renewed: {error}</span>}
        </p>
      )}
    </MotionCard>
  );
}

export function NotMeasured({ title, reason, className }: { title: string; reason?: string; className?: string }) {
  return (
    <Panel title={title} className={className}>
      <p className="text-sm text-slate-400">
        <span className="font-medium text-amber-300">Not measured.</span> {reason}
      </p>
    </Panel>
  );
}

/** Shown while Azure or GitHub is being asked. */
export function Waiting({ title, className }: { title: string; className?: string }) {
  return (
    <MotionCard aria-busy className={cn("p-5", className)}>
      <p className="text-base font-semibold text-slate-400">{title}</p>
      <div className="mt-5 space-y-3">
        {["w-11/12", "w-2/3", "w-4/5"].map((width) => (
          <div key={width} className={cn("h-2.5 rounded-full bg-slate-800 motion-safe:animate-pulse", width)} />
        ))}
      </div>
    </MotionCard>
  );
}

export interface BarRow {
  key?: string;
  name: ReactNode;
  value: number;
  /** When the value is not a plain number. */
  shown?: string;
  detail?: ReactNode;
  tone?: Tone;
}

/** `most` is the value of a full bar, for a list that continues somewhere else. */
export function Bars({ rows, most = Math.max(...rows.map((row) => row.value), 1) }: { rows: BarRow[]; most?: number }) {
  return (
    <ul className="space-y-3.5">
      {rows.map((row) => (
        <li key={row.key ?? String(row.name)}>
          <div className="flex items-baseline justify-between gap-4 text-sm">
            <span className="min-w-0 truncate text-slate-200">{row.name}</span>
            <span className={cn("shrink-0 font-semibold tabular-nums", row.value ? "text-white" : "text-slate-500")}>
              {row.shown ?? number(row.value)}
            </span>
          </div>
          <div aria-hidden className="mt-1.5 h-1 overflow-hidden rounded-full bg-slate-800/80">
            <div
              className={cn("h-full rounded-full", FILL[row.tone ?? "calm"])}
              style={{ width: `${row.value ? Math.max(2, (row.value / most) * 100) : 0}%` }}
            />
          </div>
          {row.detail && <p className="mt-1 text-xs leading-relaxed text-slate-400">{row.detail}</p>}
        </li>
      ))}
    </ul>
  );
}

/** Numbers with a name, side by side. */
export function Facts({
  facts,
  className,
}: {
  facts: { name: string; value: ReactNode; note?: ReactNode }[];
  className?: string;
}) {
  return (
    <dl className={cn("grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4", className)}>
      {facts.map(({ name, value, note }) => (
        <div key={name}>
          <dt className="text-xs text-slate-400">{name}</dt>
          <dd className="mt-1 text-xl font-semibold tabular-nums text-white">{value}</dd>
          {note && <dd className="mt-0.5 text-xs text-slate-400">{note}</dd>}
        </div>
      ))}
    </dl>
  );
}

/** A line over time. `most` is the top of the scale, for example 100 for a percentage. */
export function TinyLine({
  values,
  most,
  tone = "calm",
  label,
  className,
}: {
  values: (number | null)[];
  most?: number;
  tone?: Tone;
  label: string;
  className?: string;
}) {
  const known = values.flatMap((value, i) => (value === null ? [] : [{ value, x: (i / Math.max(values.length - 1, 1)) * 100 }]));
  if (known.length < 2) return null;
  const top = most ?? Math.max(...known.map((p) => p.value), 1);
  const line = known
    .map(({ value, x }, i) => `${i ? "L" : "M"}${x.toFixed(1)},${(30 - (Math.min(value, top) / top) * 28).toFixed(1)}`)
    .join(" ");
  return (
    <svg viewBox="0 0 100 30" preserveAspectRatio="none" role="img" aria-label={label} className={cn("h-10 w-full", INK[tone], className)}>
      <path d={`${line} L${known[known.length - 1].x},30 L${known[0].x},30 Z`} fill="currentColor" opacity="0.14" />
      <path d={line} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}
