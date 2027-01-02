import { Suspense } from "react";
import next from "next/package.json";
import { ExternalLink } from "lucide-react";
import { ActionButton } from "@/components/admin/insights/ActionButton";
import { Bars, CONTROL, Facts, FILL, INK, NotMeasured, Panel, TinyLine, Verdict, Waiting, type Tone } from "@/components/admin/insights/parts";
import { ago, compact, count, dayAndTime, duration, fullDay, money, number, olderThan, shortDay } from "@/lib/admin-format";
import { WRITER_MODEL } from "@/lib/ai/writer";
import { getCosts, getModels, getServerLoad, type Costs, type Points } from "@/lib/azure-monitor";
import { getChatbotAgent, getHealth } from "@/lib/health";
import { SITE_LIMITS, usedOfSiteLimit } from "@/lib/rate-limit";
import { getReleases, RELEASES_URL, type Outcome } from "@/lib/releases";
import { requireAdmin } from "@/lib/require-admin";
import { getSignIns } from "@/lib/sign-in-log";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";

const STARTED = Date.now() - process.uptime() * 1000;

/** Less than three months left. */
const soon = (day: string) => olderThan(day, -90 * 24);

const average = (numbers: number[]) => (numbers.length ? numbers.reduce((sum, n) => sum + n, 0) / numbers.length : 0);

export default async function AdminInfraPage() {
  await requireAdmin();
  return (
    <div className="space-y-8">
      <Suspense
        fallback={
          <>
            <Verdict page="Infrastructure" tone="calm">
              Trying every part of the site…
            </Verdict>
            <Waiting title="This takes a few seconds" />
          </>
        }
      >
        <Health />
      </Suspense>

      <div className="grid gap-5 xl:grid-cols-2">
        <Suspense fallback={<Waiting title="Asking Azure what this costs…" className="xl:col-span-2" />}>
          <Money />
        </Suspense>
        <Suspense fallback={<Waiting title="Asking Azure what each AI model costs…" className="xl:col-span-2" />}>
          <Models />
        </Suspense>
        <Suspense fallback={<Waiting title="Asking how hard the server works…" />}>
          <Load />
        </Suspense>
        <Suspense fallback={<Waiting title="Asking GitHub about releases…" />}>
          <Releases />
        </Suspense>
        <SignIns />
        <Running />
      </div>
    </div>
  );
}

// ─── Does it work? ────────────────────────────────────────────────

async function Health() {
  const { value: checks, at } = await getHealth();
  if (!checks) return null;
  const failed = checks.filter((c) => !c.ok);
  const slowest = checks.reduce((a, b) => (b.ms > a.ms ? b : a));

  return (
    <>
      <Verdict
        page="Infrastructure"
        tone={failed.length ? "bad" : "good"}
        note={`Each part was tried just now, the way the site uses it. The slowest was “${slowest.name}”, with ${duration(slowest.ms / 1000)}.`}
        actions={<ActionButton label="Check again" busy="Checking…" />}
      >
        {failed.length === 0 ? (
          <>
            <strong>All {checks.length} parts work.</strong>
          </>
        ) : (
          <>
            <strong>
              {failed.length} of {checks.length} parts {failed.length === 1 ? "has" : "have"} a problem:
            </strong>{" "}
            {failed.map((c) => c.name).join(", ")}.
          </>
        )}
      </Verdict>

      <Panel title="Every part, tried for real" source="Called by the site itself, at no cost" at={at}>
        <ul className="grid gap-x-10 xl:grid-cols-2">
          {checks.map((c) => (
            <li key={c.name} className="flex gap-3 border-b border-slate-800/60 py-3">
              <span aria-hidden className={cn("mt-1.5 h-2 w-2 shrink-0 rounded-full", FILL[c.ok ? "good" : "bad"])} />
              <div className="min-w-0 flex-1 text-sm">
                <p className="font-medium text-white">
                  {c.name}
                  <span className="sr-only">{c.ok ? " works" : " has a problem"}</span>
                </p>
                <p className={c.ok ? "text-slate-400" : INK.bad}>{c.detail}</p>
                {!c.ok && <p className="mt-0.5 text-slate-400">{c.matters}</p>}
                {c.repair === "index" && (
                  <div className="mt-2">
                    <ActionButton label="Teach it everything again" busy="Reading everything, takes about two minutes…" url="/api/admin/reindex" />
                  </div>
                )}
              </div>
              <span className="shrink-0 text-xs tabular-nums text-slate-400">{duration(c.ms / 1000)}</span>
            </li>
          ))}
        </ul>
      </Panel>
    </>
  );
}

// ─── What does it cost? ───────────────────────────────────────────

async function Money() {
  const { value: c, at, error } = await getCosts();
  if (!c) return <NotMeasured title="What this site costs" reason={error} className="xl:col-span-2" />;
  const pay = (amount: number) => money(amount, c.currency);
  const times = c.lastMonth ? c.expected / c.lastMonth : 0;

  return (
    <Panel
      className="xl:col-span-2"
      title={`This month will cost about ${pay(c.expected)}${times >= 1.5 ? `, ${times.toFixed(1)} times last month` : ""}`}
      note="If the rest of the month is like a typical day"
      source={`Azure Cost Management, priced until ${fullDay(c.pricedUntil)}`}
      at={at}
      error={error}
    >
      <Facts
        facts={[
          { name: "Charged so far", value: pay(c.thisMonth) },
          { name: "AI use not charged yet", value: c.notPriced ? `≈ ${pay(c.notPriced)}` : pay(0), note: "Azure needs a day or two" },
          { name: "Last month", value: pay(c.lastMonth) },
          { name: "On a typical day", value: pay(c.typicalDay) },
        ]}
      />
      <div className="mt-6 grid gap-x-10 gap-y-6 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Days costs={c} />
        <div>
          <h3 className="mb-3 text-xs font-medium text-slate-400">This month by service</h3>
          <Bars
            rows={c.services.filter((s) => s.thisMonth + s.lastMonth >= 1).map((s) => ({ name: s.name, value: s.thisMonth, shown: pay(s.thisMonth), detail: `Last month ${pay(s.lastMonth)}` }))}
          />
        </div>
      </div>
    </Panel>
  );
}

/** One column per day: AI on top of everything else. */
function Days({ costs }: { costs: Costs }) {
  const pay = (amount: number) => money(amount, costs.currency);
  const days = [...new Set([...costs.days, ...costs.estimates].map((d) => d.date))].sort().map((date) => {
    const { total = 0, ai = 0 } = costs.days.find((d) => d.date === date) ?? {};
    const estimate = costs.estimates.find((d) => d.date === date)?.cost ?? 0;
    return { date, rest: total - ai, ai, estimate, height: total + estimate };
  });
  const most = Math.max(...days.map((d) => d.height), 1);
  const highest = days.find((d) => d.height === most);
  const parts = [
    { key: "estimate", look: "border border-dashed border-amber-400 bg-amber-400/15" },
    { key: "ai", look: FILL.watch },
    { key: "rest", look: FILL.calm },
  ] as const;
  return (
    <div className="flex flex-col">
      <h3 className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-medium text-slate-400">
        Per day
        <span className="inline-flex items-center gap-1.5 font-normal">
          <span aria-hidden className={cn("h-2 w-2 rounded-sm", FILL.watch)} /> AI
        </span>
        <span className="inline-flex items-center gap-1.5 font-normal">
          <span aria-hidden className={cn("h-2 w-2 rounded-sm", FILL.calm)} /> Everything else
        </span>
        {costs.estimates.length > 0 && (
          <span className="inline-flex items-center gap-1.5 font-normal">
            <span aria-hidden className={cn("h-2 w-2 rounded-sm", parts[0].look)} /> AI, not charged yet
          </span>
        )}
      </h3>
      <div
        role="img"
        aria-label={highest ? `Cost per day. The highest was ${pay(highest.height)} on ${shortDay(highest.date)}.` : "Cost per day"}
        className="mt-3 flex min-h-36 flex-1 items-stretch gap-[3px]"
      >
        {days.map((d) => (
          <div
            key={d.date}
            title={`${shortDay(d.date)}: ${pay(d.height)}, of which AI ${pay(d.ai + d.estimate)}${d.estimate ? " (estimated)" : ""}`}
            className="flex min-w-0 flex-1 flex-col justify-end gap-px rounded-sm hover:bg-slate-800/50"
          >
            {parts.map(({ key, look }) => d[key] > 0 && <span key={key} className={cn("block rounded-[2px]", look)} style={{ height: `${(d[key] / most) * 100}%` }} />)}
          </div>
        ))}
      </div>
      {days.length > 1 && (
        <p className="mt-2 flex justify-between text-xs text-slate-400">
          <span>{shortDay(days[0].date)}</span>
          <span>{shortDay(days[days.length - 1].date)}</span>
        </p>
      )}
    </div>
  );
}

// ─── What does one answer cost? ───────────────────────────────────

const SHARED_BY_VISITORS = { chatbot: "Chatbot", advisor: "Advisor", "advisor-quiz": "Advisor quiz" } as const;

async function Models() {
  const [costs, models, agent] = await Promise.all([getCosts(), getModels(), getChatbotAgent()]);
  const c = costs.value;
  if (!c) return <NotMeasured title="What one AI answer costs" reason={costs.error} className="xl:col-span-2" />;

  const pay = (amount: number) => money(amount, c.currency);
  const use: Record<string, string> = {
    [WRITER_MODEL]: "AI Writer",
    [process.env.AZURE_OPENAI_IMAGE_DEPLOYMENT || "gpt-image-2-1"]: "Pictures",
    ...(agent.value && { [agent.value.model]: "Chatbot and advisor" }),
  };
  const rows = [
    ...c.models.map((m) => ({ ...m, set: models.value?.filter((x) => x.model === m.model) ?? [] })),
    // Set up and needed, but not used in this time.
    ...(models.value ?? [])
      .filter((m) => use[m.deployment] && !c.models.some((x) => x.model === m.model))
      .map((m) => ({ model: m.model, requests: 0, input: 0, output: 0, cost: 0, set: [m] })),
  ].map((m) => ({
    ...m,
    job: m.set.map((x) => use[x.deployment]).find(Boolean),
    until: m.set.find((x) => use[x.deployment])?.until ?? null,
  }));

  const chatbot = rows.find((m) => m.job === use[agent.value?.model ?? ""]);
  const perAnswer = chatbot?.requests && chatbot.cost ? chatbot.cost / chatbot.requests : null;
  const allowed = Object.values(SITE_LIMITS).reduce((sum, limit) => sum + limit, 0);
  const firstToGo = rows.filter((m) => m.until).sort((a, b) => a.until!.localeCompare(b.until!))[0];

  return (
    <Panel
      className="xl:col-span-2"
      title={
        perAnswer
          ? `One chatbot request costs about ${pay(perAnswer)}, because it reads ${compact(chatbot!.input / chatbot!.requests)} tokens`
          : "What the AI models cost"
      }
      note={
        firstToGo &&
        `${firstToGo.job} will need another model before ${fullDay(firstToGo.until!)}, when Azure switches off ${firstToGo.model}.`
      }
      source={`Azure Cost Management and Azure Monitor, since ${fullDay(c.since)}. Days without a price yet are estimated.`}
      at={costs.at}
      error={costs.error ?? models.error}
    >
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] text-left text-sm">
          <thead className="text-xs text-slate-400">
            <tr>
              <th className="pb-2 font-medium">Model</th>
              <th className="pb-2 text-right font-medium">Requests</th>
              <th className="pb-2 text-right font-medium">Tokens each</th>
              <th className="pb-2 text-right font-medium">Cost</th>
              <th className="pb-2 text-right font-medium">Per request</th>
              <th className="pb-2 text-right font-medium">Works until</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/60">
            {rows.map((m) => (
              <tr key={m.model}>
                <td className="py-2.5 pr-3 text-slate-200">
                  {m.model}
                  <span className="block text-xs text-slate-400">{m.job ?? "Not used by the site now"}</span>
                </td>
                <td className="py-2.5 text-right tabular-nums text-white">{number(m.requests)}</td>
                <td className="py-2.5 text-right tabular-nums text-slate-300">
                  {m.requests ? `${compact(Math.round(m.input / m.requests))} in, ${compact(Math.round(m.output / m.requests))} out` : "—"}
                </td>
                <td className="py-2.5 text-right tabular-nums text-white">{m.cost === null ? "No price yet" : pay(m.cost)}</td>
                <td className="py-2.5 text-right tabular-nums text-white">{m.cost && m.requests ? pay(m.cost / m.requests) : "—"}</td>
                <td className={cn("py-2.5 pl-3 text-right text-xs", m.until && soon(m.until) ? INK.watch : "text-slate-400")}>
                  {m.until ? fullDay(m.until) : "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h3 className="mb-3 mt-6 text-xs font-medium text-slate-400">
        What visitors may use each day
        {perAnswer && `. If they used all of it, that day would cost about ${pay(perAnswer * allowed)}`}
      </h3>
      <div className="grid gap-x-10 gap-y-3.5 sm:grid-cols-3">
        {(Object.keys(SITE_LIMITS) as (keyof typeof SITE_LIMITS)[]).map((name) => (
          <Bars
            key={name}
            most={SITE_LIMITS[name]}
            rows={[{ name: SHARED_BY_VISITORS[name], value: usedOfSiteLimit(name), shown: `${usedOfSiteLimit(name)} of ${SITE_LIMITS[name]}` }]}
          />
        ))}
      </div>
    </Panel>
  );
}

// ─── How hard does the server work? ───────────────────────────────

async function Load() {
  const { value: load, at, error } = await getServerLoad();
  if (!load) return <NotMeasured title="How hard the server works" reason={error} />;

  const known = (points: Points) => points.flatMap((p) => (p.value === null ? [] : [p.value]));
  const sum = (points: Points) => known(points).reduce((total, n) => total + n, 0);
  const requests = sum(load.requests);
  const failures = sum(load.failures);
  const memory = average(known(load.memory));
  const processor = average(known(load.processor));
  const fullness = (percent: number): Tone => (percent > 90 ? "bad" : percent > 80 ? "watch" : "good");
  const tightest = memory >= processor ? { name: "Memory", share: memory } : { name: "The processor", share: processor };

  const lines = [
    { name: "Memory", value: `${Math.round(memory)}%`, points: load.memory, most: 100, tone: fullness(memory) },
    { name: "Processor", value: `${Math.round(processor)}%`, points: load.processor, most: 100, tone: fullness(processor) },
    { name: "Time to answer", value: duration(average(known(load.answerTime))), points: load.answerTime, tone: "calm" as const },
    { name: "Requests", value: compact(requests), points: load.requests, tone: "calm" as const },
  ];

  return (
    <Panel
      title={
        tightest.share > 80
          ? `${tightest.name} is ${Math.round(tightest.share)}% full and could slow the site down`
          : `The server has room: ${tightest.name.toLowerCase()} is the tightest, at ${Math.round(tightest.share)}%`
      }
      note={
        requests > 0
          ? failures === 0
            ? `All ${number(requests)} requests were answered.`
            : `${number(failures)} of ${number(requests)} requests failed.`
          : undefined
      }
      source="Azure Monitor, last 7 days"
      at={at}
      error={error}
    >
      <div className="grid grid-cols-2 gap-x-8 gap-y-6">
        {lines.map((line) => (
          <div key={line.name}>
            <p className="flex items-baseline justify-between text-sm">
              <span className="text-slate-400">{line.name}</span>
              <span className="font-semibold tabular-nums text-white">{line.value}</span>
            </p>
            <div className="mt-2">
              <TinyLine
                values={line.points.map((p) => p.value)}
                most={line.most}
                tone={line.tone}
                label={`${line.name} over seven days`}
                className="h-16"
              />
            </div>
          </div>
        ))}
      </div>
    </Panel>
  );
}

// ─── What was released? ───────────────────────────────────────────

const STEPS: Record<string, string> = { content: "Fetch articles", build: "Build", deploy: "Publish", verify: "Check the live site" };
const OUTCOMES: Record<Outcome, { tone: Tone; name: string }> = {
  success: { tone: "good", name: "worked" },
  failure: { tone: "bad", name: "failed" },
  running: { tone: "watch", name: "running" },
  skipped: { tone: "calm", name: "skipped" },
};

async function Releases() {
  const { value, at, error } = await getReleases();
  if (!value) return <NotMeasured title="Releases" reason={error} />;
  const [last] = value.releases;
  const stuck = value.steps.find((s) => s.outcome === "failure");

  return (
    <Panel
      title={
        !last
          ? "No release yet"
          : last.outcome === "running"
            ? "A release is on its way"
            : last.outcome === "failure"
              ? `The last release failed${stuck ? ` at “${STEPS[stuck.name] ?? stuck.name}”` : ""}. The version before is still live.`
              : `The last release took ${duration(last.seconds)} and went well`
      }
      source="GitHub Actions"
      at={at}
      error={error}
    >
      <ol className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
        {value.steps.map((step) => (
          <li key={step.name} className="flex items-center gap-2 text-slate-300">
            <span aria-hidden className={cn("h-2 w-2 rounded-full", FILL[OUTCOMES[step.outcome].tone])} />
            {STEPS[step.name] ?? step.name}
            <span className="sr-only">{OUTCOMES[step.outcome].name}</span>
            <span className="text-xs tabular-nums text-slate-400">{duration(step.seconds)}</span>
          </li>
        ))}
      </ol>
      <ul className="mt-5 space-y-2 border-t border-slate-800/60 pt-4 text-sm">
        {value.releases.slice(0, 5).map((r) => (
          <li key={r.url} className="flex items-baseline gap-3">
            <span aria-hidden className={cn("h-2 w-2 shrink-0 rounded-full", FILL[OUTCOMES[r.outcome].tone])} />
            <a href={r.url} target="_blank" rel="noopener noreferrer" className="min-w-0 flex-1 truncate text-slate-200 hover:underline">
              {r.title}
              <span className="sr-only">, {OUTCOMES[r.outcome].name}</span>
            </a>
            <span className="shrink-0 text-xs text-slate-400">{ago(r.at)}</span>
          </li>
        ))}
      </ul>
      <a href={RELEASES_URL} target="_blank" rel="noopener noreferrer" className={cn(CONTROL, "mt-5")}>
        All releases
        <ExternalLink aria-hidden className="h-4 w-4" />
      </a>
    </Panel>
  );
}

// ─── Who came in? ─────────────────────────────────────────────────

function SignIns() {
  const all = getSignIns();
  const wrong = all.filter((s) => !s.ok).length;
  return (
    <Panel
      title={
        all.length === 0 ? "No sign-in recorded yet" : wrong ? `Someone typed a wrong password ${count(wrong, "time")}` : "Nobody typed a wrong password"
      }
      note="Who signed in to this admin panel, and from where. If one isn't yours, change the password."
      source={`The last ${count(all.length, "sign-in")}, recorded by this site`}
    >
      <ul className="space-y-2 text-sm">
        {all.slice(0, 7).map((s) => (
          <li key={s.at} className="flex items-baseline gap-3">
            <span aria-hidden className={cn("h-2 w-2 shrink-0 rounded-full", FILL[s.ok ? "good" : "bad"])} />
            <span className={s.ok ? "text-slate-200" : INK.bad}>{s.ok ? "Signed in" : "Wrong password"}</span>
            <span className="min-w-0 flex-1 truncate font-mono text-xs text-slate-400">{s.address}</span>
            <span className="shrink-0 text-xs text-slate-400">{dayAndTime(s.at)}</span>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

// ─── What is running? ─────────────────────────────────────────────

function Running() {
  const commit = process.env.NEXT_PUBLIC_BUILD_COMMIT?.slice(0, 7);
  const committed = process.env.NEXT_PUBLIC_BUILD_TIME;
  return (
    <Panel title={`Running without a break since ${dayAndTime(STARTED)}`} source="Read from the running server">
      <Facts
        className="sm:grid-cols-3"
        facts={[
          { name: "Version", value: commit ?? "Local", note: committed && `From ${dayAndTime(committed)}` },
          { name: "Node.js", value: process.version.slice(1) },
          { name: "Next.js", value: next.version },
          { name: "Region", value: process.env.REGION_NAME ?? "—" },
          { name: "Plan", value: process.env.WEBSITE_SKU ?? "—" },
        ]}
      />
    </Panel>
  );
}
