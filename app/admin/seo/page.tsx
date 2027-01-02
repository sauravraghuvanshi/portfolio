import { Suspense } from "react";
import Link from "next/link";
import sitemap from "@/app/sitemap";
import { ChevronRight, ExternalLink, Pencil } from "lucide-react";
import { ActionButton } from "@/components/admin/insights/ActionButton";
import { Bars, Facts, INK, NotMeasured, Panel, TinyLine, Verdict, Waiting, type Tone } from "@/components/admin/insights/parts";
import { SharePreview } from "@/components/admin/insights/SharePreview";
import { HealthScore } from "@/components/admin/ui/HealthScore";
import { MotionCard } from "@/components/admin/ui/MotionCard";
import { getAnalyticsMetrics } from "@/lib/admin-analytics";
import { ago, count, duration, fullDay, number, olderThan, shortDay } from "@/lib/admin-format";
import { getSpeedMarks } from "@/lib/azure-monitor";
import { SITE_URL } from "@/lib/constants";
import { getAllBlogPosts, getCertifications, getProjects } from "@/lib/content";
import { getCrawlers } from "@/lib/crawlers";
import { getPageNames, type PageName } from "@/lib/page-names";
import { requireAdmin } from "@/lib/require-admin";
import { editLink, getAudits, type Audit, type Problem, type Severity } from "@/lib/site-audit";
import { cn } from "@/lib/utils";
import { channelFor } from "@/lib/visitor-actions";

export const dynamic = "force-dynamic";

const URGENCY: Record<Severity, { label: string; tone: Tone }> = {
  high: { label: "Fix first", tone: "bad" },
  medium: { label: "Fix next", tone: "watch" },
  low: { label: "When you have time", tone: "calm" },
};

/** Google's own limits: up to `good` is good, above `poor` is poor. */
const MARKS = {
  LCP: { name: "The main content is visible", good: 2500, poor: 4000, show: (ms: number) => duration(ms / 1000) },
  INP: { name: "The page reacts to a click", good: 200, poor: 500, show: (ms: number) => `${Math.round(ms)} ms` },
  CLS: { name: "Things jump around while loading", good: 0.1, poor: 0.25, show: (shift: number) => shift.toFixed(2) },
};

const has = (link?: string) => Boolean(link && link !== "#");

export default async function AdminSeoPage() {
  await requireAdmin();
  const { latest, history } = getAudits();
  const nameOf = getPageNames();
  const serious = latest?.problems.filter((p) => p.severity === "high") ?? [];
  const next = latest?.problems.filter((p) => p.severity === "medium") ?? [];

  return (
    <div className="space-y-8">
      <Verdict
        page="SEO"
        tone={!latest ? "calm" : serious.length ? "bad" : next.length ? "watch" : "good"}
        note={
          latest
            ? `Every page was opened the way a search engine does it, ${ago(latest.at)}, in ${latest.seconds} seconds.`
            : "The first check starts by itself and takes about a minute."
        }
        actions={
          <ActionButton
            label="Check the live site"
            busy="Opening every page…"
            url="/api/admin/site-audit"
            auto={!latest || olderThan(latest.at, 24)}
          />
        }
      >
        {latest ? (
          <>
            <strong>
              {latest.clean} of {latest.pages.length} pages
            </strong>{" "}
            have nothing important to fix.{" "}
            {latest.problems[0] && `Next to fix: ${latest.problems[0].title.charAt(0).toLowerCase()}${latest.problems[0].title.slice(1)}.`}
          </>
        ) : (
          "Nobody has checked this site yet."
        )}
      </Verdict>

      {latest && (
        <>
          <Overview audit={latest} history={history} />
          <Problems problems={latest.problems} nameOf={nameOf} at={latest.at} />
          <Panel
            title="What people see before they click"
            note="Google and LinkedIn cut long texts. This is where."
            source="From the last check"
            at={latest.at}
          >
            <SharePreview
              pages={latest.pages.map((p) => ({
                path: p.path,
                name: `${nameOf(p.path).kind}: ${nameOf(p.path).title}`,
                title: p.title,
                description: p.description,
                picture: p.picture,
              }))}
            />
          </Panel>
        </>
      )}

      <div className="grid gap-5 xl:grid-cols-2">
        <Crawlers />
        <Found nameOf={nameOf} />
        <Suspense fallback={<Waiting title="Asking how fast pages felt…" />}>
          <SpeedMarks />
        </Suspense>
        <OnlyElsewhere />
        {latest && <ForMachines audit={latest} />}
        <MissingProof />
      </div>
    </div>
  );
}

function Overview({ audit, history }: { audit: Audit; history: { at: string; pages: number; clean: number }[] }) {
  const share = (check: { pages: number; clean: number }) => Math.round((check.clean / check.pages) * 100);
  const kinds = (severity: Severity) => audit.problems.filter((p) => p.severity === severity).length;
  const before = history.at(-2);
  const newest = getAllBlogPosts().map((post) => post.date).sort().at(-1);

  return (
    <div className="grid gap-5 lg:grid-cols-[240px_minmax(0,1fr)]">
      <MotionCard className="flex items-center justify-center p-5">
        <HealthScore score={share({ pages: audit.pages.length, clean: audit.clean })} label="% in order" size={160} />
      </MotionCard>
      <Panel
        title={
          before
            ? `${audit.clean} pages in order, ${before.clean} at the check before`
            : "From the second check on, you can see here whether it gets better"
        }
        source={`${count(history.length, "check")} so far`}
      >
        <Facts
          facts={[
            { name: "To fix first", value: kinds("high") },
            { name: "To fix next", value: kinds("medium") },
            { name: "Small things", value: kinds("low") },
            { name: "Newest article", value: newest ? shortDay(newest) : "—", note: newest && ago(newest) },
          ]}
        />
        {history.length > 1 && (
          <div className="mt-5">
            <TinyLine
              values={history.map(share)}
              most={100}
              tone="good"
              label={`Share of pages in order, from ${share(history[0])}% to ${share(history[history.length - 1])}%`}
            />
          </div>
        )}
      </Panel>
    </div>
  );
}

function Problems({ problems, nameOf, at }: { problems: Problem[]; nameOf: (path: string) => PageName; at: string }) {
  return (
    <Panel title={problems.length ? "What to fix, most important first" : "Nothing to fix"} source="From the last check" at={at}>
      <ul className="-mx-2 divide-y divide-slate-800/70">
        {problems.map((problem) => (
          <li key={problem.id}>
            <details className="group/problem">
              <summary className="flex cursor-pointer list-none items-center gap-3 rounded-lg px-2 py-3 text-sm transition hover:bg-slate-800/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 [&::-webkit-details-marker]:hidden">
                <ChevronRight aria-hidden className="h-4 w-4 shrink-0 text-slate-500 transition group-open/problem:rotate-90" />
                <span className="min-w-0 flex-1 font-medium text-white">{problem.title}</span>
                <span className={cn("hidden shrink-0 text-xs font-medium sm:block", INK[URGENCY[problem.severity].tone])}>
                  {URGENCY[problem.severity].label}
                </span>
                <span className="w-16 shrink-0 text-right text-xs tabular-nums text-slate-400">{count(problem.pages.length, "page")}</span>
              </summary>
              <div className="pb-4 pl-9 pr-2">
                <p className="text-sm text-slate-400">{problem.why}</p>
                <ul className="mt-3 space-y-2">
                  {problem.pages.map(({ path, detail }, i) => {
                    const edit = editLink(path);
                    return (
                      <li key={`${path}${i}`} className="flex items-baseline gap-3 text-sm">
                        <a href={path} target="_blank" rel="noopener" className="min-w-0 flex-1 truncate text-slate-200 hover:underline">
                          {nameOf(path).title}
                          {detail && <span className="text-slate-400"> · {detail}</span>}
                        </a>
                        {edit && (
                          <Link href={edit} className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-brand-400 hover:text-brand-300">
                            <Pencil aria-hidden className="h-3 w-3" />
                            Edit
                          </Link>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            </details>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

/** Which search engines and AI services open the site. */
function Crawlers() {
  const days = 30;
  const pages = sitemap().map((page) => new URL(page.url).pathname);
  const { since, crawlers } = getCrawlers(days, pages);
  const seen = crawlers.filter((c) => c.visits > 0).sort((a, b) => b.visits - a.visits);
  const missing = crawlers.filter((c) => c.visits === 0 && c.kind !== "Someone shared a link");
  const google = seen.find((c) => c.agent === "Googlebot");

  return (
    <Panel
      title={
        google && google.pages === 0
          ? "Google came by, but hasn't opened a page yet"
          : google
          ? `Google opened ${google.pages} of your ${pages.length} pages in the last ${days} days`
          : seen.length
            ? `${seen[0].name} comes the most, Google hasn't come yet`
            : "No search engine or AI has come yet"
      }
      note="Who reads the site for search results and AI answers"
      source={
        since ? `Counted by this site since ${fullDay(since)}, by the name each one gives` : "Counted by this site from their next visit on"
      }
    >
      {seen.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[420px] text-left text-sm">
            <thead className="text-xs text-slate-400">
              <tr>
                <th className="pb-2 font-medium">Who</th>
                <th className="pb-2 text-right font-medium">Opened</th>
                <th className="pb-2 text-right font-medium">Pages</th>
                <th className="pb-2 text-right font-medium">Last time</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {seen.map((c) => (
                <tr key={c.agent}>
                  <td className="py-2 pr-3 text-slate-200">
                    {c.name}
                    <span className="block text-xs text-slate-400">
                      {c.kind}
                      {c.readSitemap && ", reads the sitemap"}
                    </span>
                  </td>
                  <td className="py-2 text-right tabular-nums text-white">{number(c.visits)}</td>
                  <td className="py-2 text-right tabular-nums text-white">{number(c.pages)}</td>
                  <td className="py-2 pl-3 text-right text-xs text-slate-400">{c.last && ago(c.last)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {missing.length > 0 && (
        <p className={cn("text-xs leading-relaxed text-slate-400", seen.length > 0 && "mt-4")}>
          Not seen yet: {missing.map((c) => c.name).join(" · ")}
        </p>
      )}
    </Panel>
  );
}

/** What being found brings. */
function Found({ nameOf }: { nameOf: (path: string) => PageName }) {
  const days = 90;
  const { channels, arrivals, clicksSince } = getAnalyticsMetrics(days);
  const visits = (channel: string) => channels.find((c) => c.channel === channel)?.visits ?? 0;
  const hosts = channels.filter((c) => c.channel === "Search" || c.channel === "AI assistants").flatMap((c) => c.hosts);
  const pages = arrivals.filter((a) => hosts.some((h) => h.name === a.host));

  return (
    <Panel
      title={`Search sent ${count(visits("Search"), "visit")} in ${days} days, AI assistants ${number(visits("AI assistants"))}`}
      note="People who found you there and came over"
      source={`Counted by this site · ${clicksSince ? `since ${fullDay(clicksSince)}` : "from now on"}, a visit counts once; before that, every page of it did`}
    >
      {hosts.length ? (
        <Bars rows={hosts.map((h) => ({ name: h.name, value: h.value, tone: channelFor(h.name) === "Search" ? "calm" : "good" }))} />
      ) : (
        <p className="text-sm text-slate-400">Nobody came from a search or an AI assistant in this period.</p>
      )}
      {pages.length > 0 && (
        <>
          <h3 className="mb-3 mt-6 text-xs font-medium text-slate-400">Where they arrived</h3>
          <Bars
            rows={pages.slice(0, 5).map((p) => ({ key: `${p.host}${p.path}`, name: nameOf(p.path).title, value: p.visits, detail: `From ${p.host}` }))}
          />
        </>
      )}
    </Panel>
  );
}

/** LCP, INP and CLS from real visits. */
async function SpeedMarks() {
  const { value, at, error } = await getSpeedMarks();
  if (!value) return <NotMeasured title="Google's speed marks" reason={error} />;
  const rows = value.map(({ mark, value: measured, visits }) => {
    const { name, good, poor, show } = MARKS[mark];
    const tone: Tone = measured <= good ? "good" : measured <= poor ? "watch" : "bad";
    return { mark, name, tone, shown: show(measured), goal: show(good), visits };
  });
  const weak = rows.filter((r) => r.tone !== "good").length;
  const visits = Math.max(0, ...rows.map((r) => r.visits));

  return (
    <Panel
      title={
        rows.length === 0
          ? "No visit has measured Google's speed marks yet"
          : weak
            ? `${weak} of ${rows.length} speed marks ${weak === 1 ? "needs" : "need"} work`
            : "Google would call these pages fast"
      }
      note={
        rows.length
          ? "Google looks at these when it ranks pages. Three out of four visits were at least this good."
          : "Google looks at these when it ranks pages. They are measured in visitors’ browsers from the next visit on."
      }
      source="Application Insights, last 28 days"
      at={at}
      error={error}
    >
      <ul className="space-y-3 text-sm">
        {rows.map((r) => (
          <li key={r.mark} className="flex items-baseline justify-between gap-4">
            <span className="text-slate-200">
              {r.name}
              <span className="block text-xs text-slate-400">
                {r.mark}, good up to {r.goal}
              </span>
            </span>
            <span className={cn("shrink-0 font-semibold tabular-nums", INK[r.tone])}>{r.shown}</span>
          </li>
        ))}
      </ul>
      {rows.length > 0 && visits < 50 && (
        <p className="mt-4 text-xs text-slate-400">From only {count(visits, "visit")} so far, so one slow visit weighs a lot.</p>
      )}
    </Panel>
  );
}

/** What the pages tell programs about themselves. */
function ForMachines({ audit }: { audit: Audit }) {
  const kinds = new Map<string, number>();
  for (const page of audit.pages) for (const kind of new Set(page.schemas)) kinds.set(kind, (kinds.get(kind) ?? 0) + 1);
  const rows = [...kinds].sort((a, b) => b[1] - a[1]).map(([name, value]) => ({ name, value }));

  return (
    <Panel
      title={`The pages describe themselves in ${count(rows.length, "way")}`}
      note="Structured data, which search engines and AI read to understand who you are and what a page is"
      source="Pages with each kind, from the last check"
      at={audit.at}
    >
      <Bars rows={rows} />
      <p className="mt-4 text-xs text-slate-400">
        {audit.files.map((file) => `${file.name}: ${file.status === 200 ? "found" : "missing"}`).join(" · ")}
      </p>
    </Panel>
  );
}

/** Founders and search engines both trust what they can check. */
function MissingProof() {
  const missing = [
    ...getProjects()
      .filter((p) => !has(p.liveUrl) && !has(p.githubUrl))
      .map((p) => ({ name: p.title, what: "Project without a demo or code", edit: `/admin/projects/${p.id}/edit` })),
    ...getCertifications()
      .filter((c) => !has(c.verifyUrl))
      .map((c) => ({ name: c.name, what: "Certificate without a link to check it", edit: `/admin/certifications/${c.code}/edit` })),
  ];
  return (
    <Panel
      title={missing.length ? `${count(missing.length, "claim")} nobody can check` : "Everything you claim can be checked"}
      note="A link to the code, a demo or a certificate makes a claim believable"
      source="From your content, right now"
    >
      <ul className="space-y-2.5 text-sm">
        {missing.map((m) => (
          <li key={m.edit} className="flex items-baseline justify-between gap-4">
            <span className="min-w-0 text-slate-200">
              <span className="block truncate">{m.name}</span>
              <span className="text-xs text-slate-400">{m.what}</span>
            </span>
            <Link href={m.edit} className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-brand-400 hover:text-brand-300">
              <Pencil aria-hidden className="h-3 w-3" />
              Add
            </Link>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function OnlyElsewhere() {
  const links = [
    {
      name: "Google Search Console",
      what: "Which words people search for, where you rank and who clicks. Needs your Google account once.",
      href: "https://search.google.com/search-console/welcome",
    },
    {
      name: "Bing Webmaster Tools",
      what: "The same for Bing, which Copilot uses too.",
      href: "https://www.bing.com/webmasters",
    },
    {
      name: "LinkedIn Post Inspector",
      what: "Makes LinkedIn fetch a new preview after you changed a title or picture.",
      href: `https://www.linkedin.com/post-inspector/inspect/${encodeURIComponent(SITE_URL)}`,
    },
    {
      name: "Your pages in Google",
      what: "Everything Google lists from this site today.",
      href: `https://www.google.com/search?q=${encodeURIComponent(`site:${new URL(SITE_URL).hostname}`)}`,
    },
  ];
  return (
    <Panel title="What only Google, Bing and LinkedIn can tell you" note="They don't share this with the site">
      <ul className="space-y-3 text-sm">
        {links.map((link) => (
          <li key={link.name}>
            <a
              href={link.href}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 font-medium text-brand-400 hover:text-brand-300"
            >
              {link.name}
              <ExternalLink aria-hidden className="h-3.5 w-3.5" />
            </a>
            <p className="text-xs text-slate-400">{link.what}</p>
          </li>
        ))}
      </ul>
    </Panel>
  );
}
