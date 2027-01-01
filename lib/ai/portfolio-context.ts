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
 * Who Saurav is and what he has really done, read from the published site so it
 * never drifts from his profile. The writer may only claim what is in here, in
 * the portfolio index, or in the chat.
 */
export function getAuthorFacts(): string {
  const p = getProfile();
  const [current, ...earlier] = p.experience as Experience[];

  return [
    `${p.name}, ${p.title} at ${p.company}, based in ${p.location}.`,
    `Current role, since ${current.startDate}: ${current.summary} ${current.highlights.join(". ")}.`,
    ...earlier.map((e) => `Before that, ${e.role} at ${e.company} (${e.period}): ${e.summary}`),
    `Community: ${p.community.map((c: { role: string; org: string }) => `${c.role}, ${c.org}`).join("; ")}.`,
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
