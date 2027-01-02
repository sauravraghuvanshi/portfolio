/** What a visit can lead to, and where it came from. */

/** `contact` marks the ones that can start a conversation. */
export const ACTIONS: Record<string, { name: string; contact?: boolean }> = {
  booking: { name: "Opened the booking page", contact: true },
  email: { name: "Started an email", contact: true },
  linkedin: { name: "Opened your LinkedIn", contact: true },
  resume: { name: "Downloaded the résumé", contact: true },
  chat: { name: "Asked the chatbot" },
  advisor: { name: "Had a design reviewed" },
  demo: { name: "Opened a live demo" },
  code: { name: "Looked at your code" },
  talk: { name: "Opened a talk" },
  certificate: { name: "Checked a certificate" },
};

interface KnownLinks {
  projects: { title: string; githubUrl: string; liveUrl: string }[];
  talks: { id: string; title: string }[];
  certificates: { name: string; verifyUrl: string }[];
}

const same = (a: string, b: string) => a.replace(/\/$/, "") === b.replace(/\/$/, "");

/** Turns a clicked link into an action, for example `code|Token Economics Live`. Other links don't count. */
export function actionFor(href: string, known: KnownLinks): string | null {
  if (href.startsWith("mailto:")) return "email";
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  const { hostname, pathname, searchParams } = url;
  if (pathname === "/resume.pdf") return "resume";
  if (hostname === "outlook.office.com" && pathname.startsWith("/bookwithme/")) return "booking";
  if (/(^|\.)linkedin\.com$/.test(hostname) && !pathname.startsWith("/sharing")) return "linkedin";

  const code = known.projects.find((p) => same(p.githubUrl, href));
  if (code) return `code|${code.title}`;
  if (hostname === "github.com") return "code";
  const demo = known.projects.find((p) => same(p.liveUrl, href));
  if (demo) return `demo|${demo.title}`;

  const video = hostname === "youtu.be" ? pathname.slice(1) : searchParams.get("v");
  const talk = known.talks.find((t) => t.id === video);
  if (talk) return `talk|${talk.title}`;
  const certificate = known.certificates.find((c) => same(c.verifyUrl, href));
  return certificate ? `certificate|${certificate.name}` : null;
}

export const CHANNELS = ["Search", "AI assistants", "Social and messages", "GitHub", "Other sites", "Direct"] as const;
export type Channel = (typeof CHANNELS)[number];

/** Most specific first: gemini.google.com is an assistant, not a search. */
const CHANNEL_HOSTS: [Channel, RegExp][] = [
  ["Direct", /^direct$/],
  ["AI assistants", /(^|\.)(chatgpt\.com|chat\.openai\.com|perplexity\.ai|claude\.ai|copilot\.microsoft\.com|m365\.cloud\.microsoft|gemini\.google\.com|grok\.com|meta\.ai|chat\.deepseek\.com|chat\.mistral\.ai|you\.com|phind\.com)$/],
  ["Social and messages", /(^|\.)(linkedin\.com|lnkd\.in|x\.com|twitter\.com|t\.co|facebook\.com|instagram\.com|youtube\.com|reddit\.com|news\.ycombinator\.com|whatsapp\.com|t\.me|telegram\.org|slack\.com|teams\.microsoft\.com|teams\.cloud\.microsoft|statics\.teams\.cdn\.office\.net|onecdn\.static\.microsoft|outlook\.(office|live)\.com|mail\.google\.com)$|^com\.linkedin/],
  ["GitHub", /(^|\.)github\.(com|io)$/],
  ["Search", /(^|\.)(google|bing|duckduckgo|yahoo|yandex|baidu|ecosia|startpage|qwant)\.[a-z.]+$|^search\.brave\.com$/],
];

export const channelFor = (host: string): Channel => CHANNEL_HOSTS.find(([, hosts]) => hosts.test(host))?.[0] ?? "Other sites";
