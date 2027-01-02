import { SITE_URL } from "@/lib/constants";
import { getAllCaseStudies, getProfile, getProjects } from "@/lib/content";

interface Experience {
  role: string;
  company: string;
  period: string;
  startDate: string;
  summary: string;
  highlights: string[];
}

/**
 * What Saurav does, for whom, and what he puts first, so that a piece reads as if
 * he wrote it. There are no projects, talks or numbers in here on purpose: a
 * writer that can see them works them into every article.
 */
export function getAuthorBackground(): string {
  const p = getProfile();
  const earlier = (p.experience as Experience[]).slice(1);

  return `I am ${p.name}, ${p.title} at ${p.company}, based in ${p.location}.

My work: I help founders and engineering leads at startups, unicorns and software companies that build on Azure. I design the platform with them, help them put AI into their product, take it from a prototype to something their customers rely on, and keep cost, security and reliability in hand while they grow.

What I put first:
- It has to hold up in production, with real users and a small team behind it.
- I look at what a useful result costs. Quality has to stay where it is while the bill comes down.
- A team should pick the simplest thing it can run by itself, and keep the next step open.
- Security and permissions belong in the first design.

Before this: ${earlier.map((e) => `${e.role}, ${e.company} (${e.period})`).join("; ")}.

Community: ${p.community.map((c: { role: string; org: string }) => `${c.role}, ${c.org}`).join("; ")}. I teach cloud and AI to students and working engineers, many of them seeing the topic for the first time.`;
}

/** What Saurav has built and led, for pieces that are about his own work. */
export function getPastWork(): string {
  const p = getProfile();
  const experience = p.experience as Experience[];

  return [
    ...experience.map((e) => `${e.role} at ${e.company} (${e.period}): ${e.summary}`),
    `Career numbers: ${p.credibilityStats.map((s: { value: string; label: string }) => `${s.value} ${s.label}`).join("; ")}.`,
    "",
    "Projects I built or led:",
    ...getProjects().map((x) => `- ${x.title} (${x.year}, ${SITE_URL}/projects/${x.id}): ${x.outcomes.slice(0, 3).join("; ")}`),
    "",
    "Case studies:",
    ...getAllCaseStudies().map(
      (c) => `- ${c.title} (${c.timeline}, for ${c.client}, ${SITE_URL}/case-studies/${c.slug}): ${c.metrics.map((m) => `${m.value} ${m.label}`).join("; ")}`
    ),
  ].join("\n");
}
