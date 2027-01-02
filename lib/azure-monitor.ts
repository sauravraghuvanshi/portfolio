import { azureAuth } from "./azure-credential";
import { dayKey } from "./day-key";

/** What Azure knows about this site: load, cost, AI use and visits. Read only, with the site's own identity. */

/** An answer and when Azure gave it. After a failure, `value` is the last good answer, if there is one. */
export interface Measured<T> {
  at: number;
  value?: T;
  error?: string;
}

const measurements = new Map<string, { until: number; result: Promise<Measured<unknown>> }>();

/** Asks once per period, however often a page is opened. After a failure it tries again a minute later. */
export function measure<T>(key: string, minutes: number, load: () => Promise<T>): Promise<Measured<T>> {
  const known = measurements.get(key) as { until: number; result: Promise<Measured<T>> } | undefined;
  if (known && known.until > Date.now()) return known.result;

  const entry = {
    until: Date.now() + minutes * 60_000,
    result: Promise.resolve()
      .then(load)
      .then(
        (value): Measured<T> => ({ at: Date.now(), value }),
        async (err): Promise<Measured<T>> => {
          entry.until = Date.now() + Math.min(minutes, 1) * 60_000;
          const before = await known?.result;
          const error = err instanceof Error ? err.message : String(err);
          return before?.value === undefined ? { at: Date.now(), error } : { ...before, error };
        }
      ),
  };
  measurements.set(key, entry);
  return entry.result;
}

/** The answer, or the reason why there is none. For measurements that build on another one. */
async function needed<T>(measurement: Promise<Measured<T>>): Promise<T> {
  const { value, error } = await measurement;
  if (value === undefined) throw new Error(error);
  return value;
}

// ─── Azure Resource Manager ───────────────────────────────────────

/** App Service names its own resource group. On a laptop, both values can be put in .env.local. */
function resourceGroup(): string {
  const subscription = process.env.WEBSITE_OWNER_NAME?.split("+")[0] ?? process.env.AZURE_SUBSCRIPTION_ID;
  const group = process.env.WEBSITE_RESOURCE_GROUP;
  if (!subscription || !group) throw new Error("Only measured on Azure.");
  return `/subscriptions/${subscription}/resourceGroups/${group}`;
}

async function azure<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(`https://management.azure.com${path}`, {
    method: body ? "POST" : "GET",
    headers: {
      ...(await azureAuth("https://management.azure.com/.default")),
      "Content-Type": "application/json",
      // Everyone who asks for costs without a name shares one small quota.
      ClientType: "saurav-portfolio",
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20_000),
  });
  if (res.status === 401 || res.status === 403) {
    throw new Error("The site isn't allowed to read this. Its identity needs the Monitoring Reader and Cost Management Reader roles.");
  }
  if (res.status === 429) throw new Error("Azure asked to slow down. Try again in a few minutes.");
  if (!res.ok) throw new Error(`Azure answered with an error (${res.status}).`);
  return res.json();
}

interface Resource {
  id: string;
  name: string;
  type: string;
}

/** Found by type, so nothing has to be renamed here when the site is set up somewhere else. */
async function findResources(type: string): Promise<Resource[]> {
  const all = await needed(
    measure("resources", 60, async () =>
      (await azure<{ value: Resource[] }>(`${resourceGroup()}/resources?api-version=2021-04-01`)).value
    )
  );
  return all.filter((r) => r.type.toLowerCase() === type.toLowerCase());
}

// ─── Metrics ──────────────────────────────────────────────────────

export type Points = { at: string; value: number | null }[];

interface Series {
  metric: string;
  /** What the filter splits by, for example the name of a model. */
  of?: string;
  points: Points;
}

interface MetricsAnswer {
  value: {
    name: { value: string };
    timeseries: {
      metadatavalues?: { value: string }[];
      data: { timeStamp: string; total?: number; average?: number }[];
    }[];
  }[];
}

async function getMetrics(
  resource: string,
  metrics: string[],
  aggregation: "Total" | "Average",
  { from, to = new Date(), interval, filter }: { from: Date; to?: Date; interval: string; filter?: string }
): Promise<Series[]> {
  const query = new URLSearchParams({
    "api-version": "2023-10-01",
    metricnames: metrics.join(","),
    aggregation,
    interval,
    timespan: `${from.toISOString()}/${to.toISOString()}`,
    ...(filter && { $filter: filter }),
  });
  const answer = await azure<MetricsAnswer>(`${resource}/providers/Microsoft.Insights/metrics?${query}`);
  return answer.value.flatMap((metric) =>
    metric.timeseries.map((series) => ({
      metric: metric.name.value,
      of: series.metadatavalues?.[0]?.value,
      points: series.data.map((d) => ({ at: d.timeStamp, value: (aggregation === "Total" ? d.total : d.average) ?? null })),
    }))
  );
}

/** One week of load, in steps of six hours. */
export const getServerLoad = () =>
  measure("load", 5, async () => {
    const week = { from: new Date(Date.now() - 7 * 86_400_000), interval: "PT6H" };
    const [site] = await findResources("Microsoft.Web/sites");
    const [plan] = await findResources("Microsoft.Web/serverfarms");
    if (!site || !plan) throw new Error("No App Service found in this resource group.");
    const series = await Promise.all([
      getMetrics(site.id, ["Requests", "Http5xx"], "Total", week),
      getMetrics(site.id, ["HttpResponseTime"], "Average", week),
      getMetrics(plan.id, ["CpuPercentage", "MemoryPercentage"], "Average", week),
    ]);
    const points = (metric: string): Points => series.flat().find((s) => s.metric === metric)?.points ?? [];
    return {
      requests: points("Requests"),
      failures: points("Http5xx"),
      answerTime: points("HttpResponseTime"),
      processor: points("CpuPercentage"),
      memory: points("MemoryPercentage"),
    };
  });

// ─── AI models ────────────────────────────────────────────────────

export interface Model {
  deployment: string;
  model: string;
  /** The day Azure switches it off. Anything still using it stops working. */
  until: string | null;
}

/** The AI models that are set up for this site. */
export const getModels = () =>
  measure("models", 720, async (): Promise<Model[]> => {
    const accounts = await findResources("Microsoft.CognitiveServices/accounts");
    const models = await Promise.all(
      accounts.map(async ({ id }) => {
        const api = "api-version=2024-10-01";
        const { value: deployments } = await azure<{
          value: { name: string; properties: { model: { name: string; version: string } } }[];
        }>(`${id}/deployments?${api}`);
        if (deployments.length === 0) return [];
        const { value: catalogue } = await azure<{
          value: { name: string; version: string; deprecation?: { inference?: string } }[];
        }>(`${id}/models?${api}`);
        return deployments.map(({ name, properties: { model } }) => ({
          deployment: name,
          model: model.name,
          until: catalogue.find((m) => m.name === model.name && m.version === model.version)?.deprecation?.inference ?? null,
        }));
      })
    );
    return models.flat();
  });

/** The first day of the month that `day` is in, or of an earlier month. */
function monthStart(day: string, months = 0): Date {
  const [year, month] = day.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1 + months, 1));
}

export interface ModelDay {
  model: string;
  date: string;
  requests: number;
  input: number;
  output: number;
}

/** Last month and this month. Asked for one by one: Azure moves the start of anything longer than 31 days. */
async function getModelDays(today: string): Promise<ModelDay[]> {
  const accounts = await findResources("Microsoft.CognitiveServices/accounts");
  const fields = { ModelRequests: "requests", InputTokens: "input", OutputTokens: "output" } as const;
  const perModel = "ModelName eq '*'";
  const tomorrow = new Date(Date.parse(today) + 86_400_000);
  const spans = [
    { from: monthStart(today, -1), to: monthStart(today) },
    { from: monthStart(today), to: tomorrow },
  ];
  const series = await Promise.all(
    accounts.flatMap((a) =>
      spans.flatMap((span) => [
        // A refused request costs nothing, and the health check sends one on purpose.
        getMetrics(a.id, ["ModelRequests"], "Total", { ...span, interval: "P1D", filter: `${perModel} and StatusCode eq '200'` }),
        getMetrics(a.id, ["InputTokens", "OutputTokens"], "Total", { ...span, interval: "P1D", filter: perModel }),
      ])
    )
  );
  const days = new Map<string, ModelDay>();
  for (const { metric, of: model, points } of series.flat()) {
    if (!model) continue;
    for (const { at, value } of points) {
      if (!value) continue;
      const date = at.slice(0, 10);
      const day = days.get(`${model} ${date}`) ?? { model, date, requests: 0, input: 0, output: 0 };
      day[fields[metric as keyof typeof fields]] += value;
      days.set(`${model} ${date}`, day);
    }
  }
  return [...days.values()];
}

// ─── Cost ─────────────────────────────────────────────────────────

export interface ModelCost {
  model: string;
  requests: number;
  input: number;
  output: number;
  /** What Azure charged, plus an estimate for days it has not priced yet. Null while the model has no price at all. */
  cost: number | null;
}

export interface Costs {
  currency: string;
  /** Since the first day of last month. */
  since: string;
  thisMonth: number;
  lastMonth: number;
  /** AI use that Azure has not put a price on, at the prices it charged before. */
  notPriced: number;
  typicalDay: number;
  /** This month so far, what is not priced yet, and a typical day for every day that is left. */
  expected: number;
  services: { name: string; thisMonth: number; lastMonth: number }[];
  days: { date: string; total: number; ai: number }[];
  /** What `notPriced` consists of, by day. */
  estimates: { date: string; cost: number }[];
  models: ModelCost[];
  pricedUntil: string;
}

const AI_SERVICES = /foundry|cognitive|openai/i;

/** Amount, day as 20270102, service, meter and currency, the way Cost Management returns them. */
export type CostRow = [cost: number, day: number, service: string, meter: string, currency: string];

/** "gpt-6.3-astra" and the meter "6.3 astra ShortCo Inp Std Gl 1M Tokens" both begin with "63astra". */
const plain = (name: string) => name.toLowerCase().replace(/^gpt/, "").replace(/[^a-z0-9]/g, "");
const median = (numbers: number[]) => numbers.toSorted((a, b) => a - b)[Math.floor(numbers.length / 2)] ?? 0;

export function summariseCosts(rows: CostRow[], use: ModelDay[], today: string): Costs {
  const month = today.slice(0, 7);
  const days = new Map<string, Costs["days"][number]>();
  const services = new Map<string, Costs["services"][number]>();
  // The longest name wins, so "gpt-5.4-mini" is not taken for "gpt-5.4".
  const names = [...new Set(use.map((u) => u.model))].sort((a, b) => b.length - a.length);
  const charged = new Map(names.map((name) => [name, { input: 0, output: 0 }]));
  const aiDays = new Set<string>();

  for (const [amount, number, service, meter] of rows) {
    const date = String(number).replace(/(\d{4})(\d\d)(\d\d)/, "$1-$2-$3");
    const day = days.get(date) ?? { date, total: 0, ai: 0 };
    day.total += amount;
    days.set(date, day);
    const known = services.get(service) ?? { name: service, thisMonth: 0, lastMonth: 0 };
    known[date.startsWith(month) ? "thisMonth" : "lastMonth"] += amount;
    services.set(service, known);

    if (!AI_SERVICES.test(service)) continue;
    day.ai += amount;
    aiDays.add(date);
    const model = names.find((name) => plain(meter).startsWith(plain(name)));
    // Meters for answers say "opt" or "outp"; all others are for what the model reads.
    if (model) charged.get(model)![/\b(opt|outp)/i.test(meter) ? "output" : "input"] += amount;
  }

  const estimates = new Map<string, number>();
  const models = names.map((model): ModelCost => {
    const all = use.filter((u) => u.model === model);
    const sum = (list: ModelDay[], key: "requests" | "input" | "output") => list.reduce((total, u) => total + u[key], 0);
    const priced = all.filter((u) => aiDays.has(u.date));
    const { input, output } = charged.get(model)!;
    const price = (amount: number, tokens: number) => (tokens > 0 ? amount / tokens : 0);
    const estimate = (list: ModelDay[]) =>
      price(input, sum(priced, "input")) * sum(list, "input") + price(output, sum(priced, "output")) * sum(list, "output");
    const open = all.filter((u) => !aiDays.has(u.date));
    for (const u of open) estimates.set(u.date, (estimates.get(u.date) ?? 0) + estimate([u]));
    return {
      model,
      requests: sum(all, "requests"),
      input: sum(all, "input"),
      output: sum(all, "output"),
      cost: input + output > 0 ? input + output + estimate(open) : null,
    };
  });

  const sorted = [...days.values()].sort((a, b) => a.date.localeCompare(b.date));
  const all = [...services.values()].sort((a, b) => b.thisMonth - a.thisMonth || b.lastMonth - a.lastMonth);
  const total = (key: "thisMonth" | "lastMonth") => all.reduce((sum, s) => sum + s[key], 0);
  const [year, monthNumber] = month.split("-").map(Number);
  const daysInMonth = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  const daysLeft = daysInMonth - sorted.filter((d) => d.date.startsWith(month)).length;
  const typicalDay = median(sorted.map((d) => d.total));
  const notPriced = [...estimates.values()].reduce((sum, cost) => sum + cost, 0);

  return {
    currency: rows[0]?.[4] ?? "USD",
    since: sorted[0]?.date ?? today,
    thisMonth: total("thisMonth"),
    lastMonth: total("lastMonth"),
    notPriced,
    typicalDay,
    expected: total("thisMonth") + notPriced + typicalDay * daysLeft,
    services: all,
    days: sorted,
    estimates: [...estimates].map(([date, cost]) => ({ date, cost })),
    models: models.filter((m) => m.requests > 0).sort((a, b) => (b.cost ?? 0) - (a.cost ?? 0)),
    pricedUntil: sorted.at(-1)?.date ?? today,
  };
}

/** Azure limits how often costs can be asked, and only updates them a few times a day. */
export const getCosts = () =>
  measure("costs", 180, async () => {
    const today = dayKey();
    const [answer, use] = await Promise.all([
      azure<{ properties: { rows: CostRow[] } }>(
        `${resourceGroup()}/providers/Microsoft.CostManagement/query?api-version=2024-08-01`,
        {
          type: "ActualCost",
          timeframe: "Custom",
          timePeriod: { from: monthStart(today, -1).toISOString(), to: `${today}T23:59:59Z` },
          dataset: {
            granularity: "Daily",
            aggregation: { cost: { name: "Cost", function: "Sum" } },
            grouping: [
              { type: "Dimension", name: "ServiceName" },
              { type: "Dimension", name: "Meter" },
            ],
          },
        }
      ),
      getModelDays(today),
    ]);
    return summariseCosts(answer.properties.rows, use, today);
  });

// ─── Application Insights ─────────────────────────────────────────

/** Rows from Application Insights, as objects. */
export async function askInsights<T>(question: string, days: number): Promise<T[]> {
  const components = await findResources("Microsoft.Insights/components");
  const details = await Promise.all(
    components.map((c) =>
      azure<{ id: string; properties: { InstrumentationKey: string } }>(`${c.id}?api-version=2020-02-02`)
    )
  );
  // The AI project has its own. The visits are in the one this site reports to.
  const connection = process.env.NEXT_PUBLIC_APPINSIGHTS_CONNECTION_STRING ?? "";
  const source = details.find((c) => connection.includes(c.properties.InstrumentationKey));
  if (!source) throw new Error("This site doesn't report to Application Insights.");
  const { tables } = await azure<{ tables: { columns: { name: string }[]; rows: unknown[][] }[] }>(
    `${source.id}/query?api-version=2018-04-20`,
    { query: question, timespan: `P${days}D` }
  );
  return tables[0].rows.map((row) => Object.fromEntries(row.map((v, i) => [tables[0].columns[i].name, v])) as T);
}

export interface Visits {
  /** The first report in this period, or null without any. */
  since: string | null;
  places: { country: string; city: string; visits: number }[];
  devices: { device: string; visits: number }[];
  speed: { page: string; loads: number; typical: number; slow: number }[];
  errors: { message: string; page: string; times: number; lastSeen: string }[];
}

/** Everything a cookie-less counter can't know. */
export const getVisits = (days: number) =>
  measure(`visits-${days}`, 5, async (): Promise<Visits> => {
    const [[{ firstSeen }], places, devices, speed, errors] = await Promise.all([
      askInsights<{ firstSeen: string | null }>("pageViews | summarize firstSeen = min(timestamp)", days),
      askInsights<Visits["places"][number]>(
        "pageViews | summarize visits = dcount(session_Id) by country = client_CountryOrRegion, city = client_City | top 12 by visits",
        days
      ),
      askInsights<Visits["devices"][number]>(
        "pageViews | extend device = case(client_OS has 'iOS' or client_OS has 'iPhone', 'iPhone or iPad', client_OS has 'Android', 'Android', client_OS has 'Windows', 'Windows', client_OS has 'Mac', 'Mac', 'Other') | summarize visits = dcount(session_Id) by device | order by visits desc",
        days
      ),
      askInsights<Visits["speed"][number]>(
        "browserTimings | summarize loads = count(), typical = percentile(totalDuration, 50) / 1000, slow = percentile(totalDuration, 90) / 1000 by page = name | top 8 by loads",
        days
      ),
      // Errors thrown on purpose while testing say so.
      askInsights<Visits["errors"][number]>(
        "exceptions | where outerMessage !has 'please ignore' | summarize times = count(), lastSeen = max(timestamp) by message = outerMessage, page = operation_Name | top 10 by lastSeen desc",
        days
      ),
    ]);
    return { since: firstSeen, places, devices, speed, errors };
  });

/** Google's three speed marks, as three out of four visits had them or better, over the same 28 days Google uses. */
export const getSpeedMarks = () =>
  measure("speed-marks", 5, () =>
    askInsights<{ mark: "LCP" | "INP" | "CLS"; value: number; visits: number }>(
      "customMetrics | where name in ('LCP', 'INP', 'CLS') | summarize arg_max(timestamp, value) by mark = name, id = tostring(customDimensions.id) | summarize value = percentile(value, 75), visits = count() by mark",
      28
    )
  );
