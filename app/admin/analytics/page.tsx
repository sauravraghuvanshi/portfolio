import { Suspense } from "react";
import Link from "next/link";
import { BookOpen, ExternalLink, Handshake, Percent, Users } from "lucide-react";
import { Bars, CONTROL, NotMeasured, Panel, Verdict, Waiting, type BarRow, type Tone } from "@/components/admin/insights/parts";
import { ContentTimelineChart } from "@/components/admin/charts/ContentTimelineChart";
import { StatCard } from "@/components/admin/ui/StatCard";
import { getAnalyticsMetrics, PERIODS, WINDOW_DAYS, type RankedItem } from "@/lib/admin-analytics";
import { ago, count, duration, fullDay, number, shortDay } from "@/lib/admin-format";
import { getVisits } from "@/lib/azure-monitor";
import { getPageNames, type PageName } from "@/lib/page-names";
import { requireAdmin } from "@/lib/require-admin";
import { cn } from "@/lib/utils";
import { ACTIONS } from "@/lib/visitor-actions";

export const dynamic = "force-dynamic";

/** Below this, one click more or less changes the rate too much to mean anything. */
const ENOUGH_VISITS = 20;

const SERIES = [
  { key: "pages", color: "#60a5fa" },
  { key: "visits", color: "#34d399" },
];

const named = (items: RankedItem[], most = 4) => items.slice(0, most).map((i) => `${i.name} ${number(i.value)}`).join(" · ");
const lower = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

export default async function AnalyticsPage({ searchParams }: { searchParams: Promise<{ days?: string }> }) {
  await requireAdmin();
  const asked = Number((await searchParams).days);
  const days = PERIODS.find((period) => period === asked) ?? WINDOW_DAYS;
  const a = getAnalyticsMetrics(days);
  const nameOf = getPageNames();
  const dashboard = process.env.APPINSIGHTS_DASHBOARD_URL;

  const row = (action: string): BarRow => {
    const done = a.actions.find((x) => x.action === action);
    return {
      key: action,
      name: ACTIONS[action].name,
      value: done?.clicks ?? 0,
      detail: named(done?.details ?? []),
      tone: ACTIONS[action].contact ? "good" : "calm",
    };
  };
  const contacts = Object.keys(ACTIONS).filter((action) => ACTIONS[action].contact);
  const done = a.actions.filter((x) => ACTIONS[x.action]);
  const interest = done.filter((x) => !ACTIONS[x.action].contact);

  const clicksBeganLater = a.clicksSince === null || a.clicksSince > a.trend[0].date;
  const clicksSince = a.clicksSince ? `since ${fullDay(a.clicksSince)}` : "from the next visit on";
  const sender = a.channels.find((c) => c.channel !== "Direct");
  const busiest = a.trend.reduce((best, day) => (day.pages > best.pages ? day : best));

  return (
    <div className="space-y-8">
      <Verdict
        page="Analytics"
        tone={a.contacts > 0 ? "good" : "calm"}
        note={
          <>
            Today so far: {count(a.visitsToday, "visit")}, {count(a.viewsToday, "page")} read.
            {clicksBeganLater && ` Clicks are counted ${clicksSince}.`}
          </>
        }
        actions={
          <>
            <nav aria-label="Period" className="flex rounded-lg border border-slate-700 bg-surface-dark p-0.5 text-sm font-medium">
              {PERIODS.map((period) => (
                <Link
                  key={period}
                  href={`/admin/analytics?days=${period}`}
                  aria-current={period === days ? "page" : undefined}
                  className={cn(
                    "rounded-md px-3 py-1.5 transition",
                    period === days ? "bg-brand-600 text-white" : "text-slate-400 hover:text-white"
                  )}
                >
                  {period} days
                </Link>
              ))}
            </nav>
            {dashboard && (
              <a href={dashboard} target="_blank" rel="noopener noreferrer" className={CONTROL}>
                Open in Azure
                <ExternalLink aria-hidden className="h-4 w-4" />
              </a>
            )}
          </>
        }
      >
        {a.visits === 0 ? (
          <>
            <strong>Nobody</strong> visited in the last {days} days.
          </>
        ) : (
          <>
            <strong>{count(a.visits, "visit")}</strong> in the last {days} days.{" "}
            {a.contacts > 0 ? (
              <>
                <strong>{count(a.contacts, "click")}</strong> on your booking page, email, LinkedIn or résumé.
              </>
            ) : (
              a.clicksSince && "No click yet on your booking page, email, LinkedIn or résumé."
            )}
          </>
        )}
      </Verdict>

      <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
        <StatCard
          label="Visits"
          value={a.visits}
          delta={a.visitsDelta ?? undefined}
          deltaLabel="vs before"
          icon={<Users />}
          accent="text-emerald-400"
          hint="One person on one day"
        />
        <StatCard
          label="Pages"
          value={a.views}
          delta={a.viewsDelta ?? undefined}
          deltaLabel="vs before"
          icon={<BookOpen />}
          accent="text-brand-400"
          hint={a.visits ? `${(a.views / a.visits).toFixed(1)} per visit` : undefined}
          delay={0.05}
        />
        <StatCard
          label="Contact clicks"
          value={a.contacts}
          icon={<Handshake />}
          accent="text-amber-400"
          hint="Booking, email, LinkedIn, résumé"
          delay={0.1}
        />
        <StatCard
          label="Per 100 visits"
          value={a.visitsWithClicks >= ENOUGH_VISITS ? Math.round((a.contacts / a.visitsWithClicks) * 100) : "—"}
          icon={<Percent />}
          accent="text-violet-400"
          hint={
            a.visitsWithClicks >= ENOUGH_VISITS
              ? `Contact clicks, from ${count(a.visitsWithClicks, "visit")}`
              : `Contact clicks, shown from ${ENOUGH_VISITS} visits on, now ${number(a.visitsWithClicks)}`
          }
          delay={0.15}
        />
      </div>

      <Panel
        title={busiest.pages ? `The busiest day was ${busiest.label}, with ${count(busiest.pages, "page")} read` : "No pages read in this period"}
        source="Counted by this site"
      >
        <ContentTimelineChart data={a.trend} series={SERIES} xKey="label" height="h-64" />
      </Panel>

      <div className="grid gap-5 xl:grid-cols-2">
        <Panel
          title={done.length ? `Most often, visitors ${lower(ACTIONS[done[0].action].name)}` : "No click that matters yet"}
          note="What visits led to"
          source={`Counted by this site ${clicksSince}${a.chatLinks ? ` · ${count(a.chatLinks, "click")} on links the chatbot gave` : ""}`}
        >
          <h3 className="mb-3 text-xs font-medium text-slate-400">Contact</h3>
          <Bars rows={contacts.map(row)} />
          <h3 className="mb-3 mt-6 text-xs font-medium text-slate-400">Interest in your work</h3>
          {interest.length ? <Bars rows={interest.map((x) => row(x.action))} /> : <p className="text-sm text-slate-400">Nothing yet.</p>}
        </Panel>

        <Panel
          title={sender ? `${sender.channel} sent the most people` : "No other site sent anyone yet"}
          note="Where visits came from"
          source={`Counted by this site${clicksBeganLater ? ` · ${clicksSince}, a visit counts once; before that, every page of it did` : ""}`}
        >
          {a.channels.length ? (
            <Bars
              rows={a.channels.map((c) => ({
                name: c.channel,
                value: c.visits,
                detail:
                  c.channel === "Direct"
                    ? "Typed the address, used a bookmark, or came from an app that doesn't say"
                    : named(c.hosts),
                tone: c.channel === "Direct" ? "calm" : "good",
              }))}
            />
          ) : (
            <p className="text-sm text-slate-400">No visits in this period.</p>
          )}
        </Panel>
      </div>

      <Panel
        title={a.pages.length ? `“${nameOf(a.pages[0].path).title}” was opened the most` : "No pages read in this period"}
        note="What visitors read"
        source="Counted by this site"
      >
        <div className="grid gap-x-10 gap-y-3.5 xl:grid-cols-2">
          {[a.pages.slice(0, 6), a.pages.slice(6, 12)].map(
            (pages, i) =>
              pages.length > 0 && (
                <Bars
                  key={i}
                  most={a.pages[0].views}
                  rows={pages.map((page) => ({
                    key: page.path,
                    name: (
                      <a href={page.path} target="_blank" rel="noopener" className="hover:text-white hover:underline">
                        {nameOf(page.path).title}
                      </a>
                    ),
                    value: page.views,
                    detail: [
                      nameOf(page.path).kind !== "Page" && nameOf(page.path).kind,
                      page.began > 0 && `${count(page.began, "visit")} began here`,
                      page.clicks > 0 && `${count(page.clicks, "click")} that ${page.clicks === 1 ? "matters" : "matter"}`,
                    ]
                      .filter(Boolean)
                      .join(" · "),
                  }))}
                />
              )
          )}
        </div>
      </Panel>

      <div className="grid gap-5 xl:grid-cols-2">
        <Suspense
          key={days}
          fallback={["Asking where visitors are…", "Asking what they use…", "Asking how fast pages were…", "Asking what went wrong…"].map(
            (title) => <Waiting key={title} title={title} />
          )}
        >
          <FromBrowsers days={days} nameOf={nameOf} />
        </Suspense>
      </div>

      <details className="rounded-2xl border border-slate-800/80 p-5 text-sm text-slate-400">
        <summary className="cursor-pointer font-medium text-slate-200">How these numbers work</summary>
        <ul className="mt-3 list-disc space-y-1.5 pl-5">
          <li>A visit is one person on one day. Nobody can be recognised the next day, because the site stores no cookies and no addresses.</li>
          <li>You don&apos;t count while you are signed in here, and neither do search engines and other programs.</li>
          <li>The site counts visits, pages and clicks itself. It keeps 200 days; the oldest one left is {fullDay(a.since)}.</li>
          <li>
            Places, devices, load times and errors come from Application Insights. Some ad blockers stop it, so it sees fewer visits than
            the site does.
          </li>
        </ul>
      </details>
    </div>
  );
}

/** What only the visitor's browser knows. */
async function FromBrowsers({ days, nameOf }: { days: number; nameOf: (path: string) => PageName }) {
  const { value, at, error } = await getVisits(days);
  if (!value) return <NotMeasured title="Places, devices, load times and errors" reason={error} className="xl:col-span-2" />;

  const source = `Application Insights${value.since ? `, since ${shortDay(value.since)}` : ""}`;
  const known = { source, at, error };
  const none = <p className="text-sm text-slate-400">No visits reported in this period.</p>;
  const speedTone = (seconds: number): Tone => (seconds <= 2.5 ? "good" : seconds <= 4 ? "watch" : "bad");
  const [place] = value.places;
  const [device] = value.devices;
  const [page] = value.speed;
  // The running version may have fixed what an older one got wrong.
  const released = process.env.NEXT_PUBLIC_BUILD_TIME;
  const isOld = (lastSeen: string) => Boolean(released) && Date.parse(lastSeen) < Date.parse(released!);
  const open = value.errors.filter((e) => !isOld(e.lastSeen)).length;

  return (
    <>
      <Panel title={place ? `Most visits came from ${place.country || "an unknown place"}` : "Where visitors are"} {...known}>
        {place ? (
          <Bars
            rows={value.places.slice(0, 6).map((p) => ({
              key: `${p.country}${p.city}`,
              name: [p.city, p.country].filter(Boolean).join(", ") || "Unknown",
              value: p.visits,
            }))}
          />
        ) : (
          none
        )}
      </Panel>

      <Panel title={device ? `Most visitors used ${device.device}` : "What visitors use"} {...known}>
        {device ? <Bars rows={value.devices.map((d) => ({ name: d.device, value: d.visits }))} /> : none}
      </Panel>

      <Panel
        title={page ? `“${nameOf(page.page).title}” is usually ready in ${duration(page.typical)}` : "How fast pages were"}
        note="From the click until everything has loaded"
        {...known}
      >
        {page ? (
          <Bars
            rows={value.speed.slice(0, 6).map((p) => ({
              key: p.page,
              name: nameOf(p.page).title,
              value: p.typical,
              shown: duration(p.typical),
              detail: p.loads > 1 ? `${count(p.loads, "load")}, one in ten took longer than ${duration(p.slow)}` : "1 load",
              tone: speedTone(p.typical),
            }))}
          />
        ) : (
          none
        )}
      </Panel>

      <Panel
        title={
          open
            ? `${count(open, "kind")} of error in visitors’ browsers`
            : `No errors in visitors’ browsers${value.errors.length ? " since the last release" : ""}`
        }
        {...known}
      >
        {value.errors.length > 0 && (
          <ul className="space-y-3 text-sm">
            {value.errors.slice(0, 5).map((e) => (
              <li key={`${e.message}${e.page}`}>
                <p className="line-clamp-2 break-words text-slate-200">{e.message}</p>
                <p className="mt-0.5 text-xs text-slate-400">
                  {nameOf(e.page).title} · {count(e.times, "time")} · {ago(e.lastSeen)}
                  {isOld(e.lastSeen) && ", not since the last release"}
                </p>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </>
  );
}
