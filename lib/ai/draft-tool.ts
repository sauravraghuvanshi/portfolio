/**
 * The `deliver_draft` function the AI Writer model calls to hand over finished
 * content. Strict JSON schemas mean the app never has to dig a draft out of
 * chat text, and the article itself never shows up in the chat.
 */

import type { AIContentType, AIWriterPayload } from "@/types/ai-writer";
import { BLOG_CATEGORIES, CASE_STUDY_CATEGORIES } from "@/lib/constants";
import { slugify } from "@/lib/utils";
import { buildImageMarker, cleanMarkdown, convertYoutubeMarkers, plainText } from "./marker-processing";

type Schema = Record<string, unknown>;

const str = (description: string): Schema => ({ type: "string", description });
const list = (description: string): Schema => ({ type: "array", items: { type: "string" }, description });
const oneOf = (values: string[], description = ""): Schema => ({ type: "string", enum: values, description });
const object = (properties: Record<string, Schema>): Schema => ({
  type: "object",
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});

const PICTURE = "What the picture shows: the parts and how they connect. Describe what each part does, never product names or logos. It will have no words in it, so do not ask for labels. Leave out colors and art style; those are added for you.";

const COMMON = {
  sources: list("URLs you relied on."),
  notes: list("Things I should check or add before publishing: claims you could not confirm, places where a real example of mine would help."),
};

const ARTICLE = {
  tags: list("Three to six specific tags."),
  cover: str(PICTURE),
  images: {
    type: "array",
    items: object({ prompt: str(PICTURE), caption: str("One plain sentence, printed under the image.") }),
    description: "One or two images for the body. Put [IMAGE: 1] and [IMAGE: 2] on their own lines in the body where they belong.",
  },
  body: str("The full article in Markdown, without the title. Sections start at ##. No HTML."),
  ...COMMON,
};

const WAF_PILLARS = ["reliability", "security", "cost-optimization", "operational-excellence", "performance-efficiency"];

const SCHEMAS: Record<AIContentType, Record<string, Schema>> = {
  blog: {
    title: str("Up to 12 words, no colon."),
    summary: str("One or two sentences for the blog list and search results, under 160 characters."),
    category: { type: "array", items: { type: "string", enum: BLOG_CATEGORIES }, description: "One or two." },
    ...ARTICLE,
  },
  "case-study": {
    title: str("Up to 12 words, no colon."),
    summary: str("One or two sentences, under 250 characters."),
    category: { type: "array", items: { type: "string", enum: CASE_STUDY_CATEGORIES }, description: "One or two." },
    timeline: str("For example 'August 2024 - June 2025'. Empty if I did not say."),
    role: str("My role. Empty if I did not say."),
    client: str("Anonymised unless the name is already public on my portfolio."),
    metrics: {
      type: "array",
      items: object({ value: str("For example '14%'."), label: str("What the value measures.") }),
      description: "Up to four real results. Empty if there are none.",
    },
    ...ARTICLE,
  },
  project: {
    title: str("Project name."),
    summary: str("Two or three sentences: what it does, who uses it, why I built it."),
    tech: list("Every service, language and tool that matters, each under 50 characters."),
    impact: list("Three to six concrete results."),
    tags: list("Searchable keywords that are not already in tech."),
    githubUrl: str("Empty if none."),
    liveUrl: str("Empty if none."),
    ...COMMON,
  },
  talk: {
    title: str("Talk title."),
    summary: str("The abstract, three to five sentences, under 900 characters."),
    tags: list("Specific topics covered, the main one first."),
    ...COMMON,
  },
  event: {
    title: str("Event name."),
    summary: str("Two to four sentences: what it was, my role, the theme."),
    impact: list("Attendance, sessions, reach, key moments."),
    tags: list("Event type and topics, the main one first."),
    ...COMMON,
  },
  social: {
    title: str("A short reference name for the post."),
    summary: str("The complete post, ready to paste."),
    tags: list("Topics, without #."),
    ...COMMON,
  },
  adr: {
    number: { type: "integer", description: "ADR number." },
    title: str("Short title of what was decided."),
    summary: str("The decision in one line."),
    status: oneOf(["accepted", "proposed", "deprecated", "superseded"]),
    date: str("YYYY-MM-DD."),
    wafPillars: { type: "array", items: { type: "string", enum: WAF_PILLARS }, description: "The pillars it really affects." },
    context: str("The problem or constraint that forced a decision. Under 2000 characters."),
    options: list("The real alternatives, each under 200 characters."),
    decision: str("The choice, in one sentence."),
    rationale: str("The deciding factors. Under 2000 characters."),
    tradeoffs: str("What was given up. Under 2000 characters."),
    outcome: str("What happened afterwards. Under 2000 characters."),
    tags: list("Short tags."),
    ...COMMON,
  },
  "tech-radar-entry": {
    title: str("Technology name."),
    summary: str("My opinion in two or three sentences."),
    ring: oneOf(["adopt", "trial", "assess", "hold"]),
    quadrant: oneOf(["languages", "platforms", "tools", "techniques"]),
    useWhen: str("Specific conditions for reaching for it. One or two short sentences that name the conditions, without \"I\"."),
    avoidWhen: str("Specific conditions for avoiding it. One or two short sentences that name the conditions, without \"I\"."),
    tags: list("Short tags, without the ring or quadrant."),
    ...COMMON,
  },
};

export function draftTool(contentType: AIContentType) {
  return {
    type: "function",
    name: "deliver_draft",
    description: "Hand over the finished piece. Call it once, when the piece is complete.",
    strict: true,
    parameters: object(SCHEMAS[contentType]),
  };
}

/** Every field except the article body is shown as plain text. */
function plainStrings<T>(value: T, keepAddresses = false): T {
  if (typeof value === "string") return plainText(value, keepAddresses) as T;
  if (Array.isArray(value)) return value.map((v) => plainStrings(v, keepAddresses)) as T;
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, plainStrings(v, keepAddresses)])) as T;
  }
  return value;
}

/** Turn the arguments of a `deliver_draft` call into the payload the admin UI works with. */
export function toPayload(
  contentType: AIContentType,
  args: Record<string, unknown>
): AIWriterPayload {
  const { body, cover, images, notes, ...rest } = args as Record<string, unknown> & {
    body?: string;
    cover?: string;
    images?: { prompt: string; caption: string }[];
    notes?: string[];
  };
  // A social post is pasted somewhere else, so a link in it has to stay an address.
  const fields = plainStrings(rest, contentType === "social") as Partial<AIWriterPayload>;
  const title = (fields.title ?? "").slice(0, 200);

  let bodyMarkdown = "";
  if (body) {
    bodyMarkdown = convertYoutubeMarkers(cleanMarkdown(body)).replace(
      /\[IMAGE:\s*(\d+)\]/g,
      (_match, n: string) => {
        const img = images?.[Number(n) - 1];
        return img ? buildImageMarker("inline", img.prompt, cleanMarkdown(img.caption)) : "";
      }
    );
    if (cover) bodyMarkdown = `${buildImageMarker("cover", cover)}\n\n${bodyMarkdown}`;
  }

  return {
    category: [],
    tech: [],
    impact: [],
    sources: [],
    ...fields,
    contentType,
    title,
    slug: contentType === "adr" ? `adr-${String(fields.number).padStart(3, "0")}` : slugify(title),
    summary: fields.summary ?? "",
    tags: (fields.tags ?? []).slice(0, 20).map((t) => t.slice(0, 50)),
    bodyMarkdown,
    verificationNotes: plainStrings(notes ?? [], true),
  };
}