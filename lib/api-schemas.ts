import { z } from "zod";
import { MAX_QUESTION_LENGTH } from "./constants";

/**
 * Build a PATCH-style update schema from a create schema.
 *
 * `.partial()` alone is NOT safe here: it makes keys optional but leaves any
 * inner `.default()` intact, so an update payload that omits a key still parses
 * to the default and overwrites stored data — a save without `status` silently
 * unpublished the record, and one without `tags` wiped them. Stripping the
 * defaults leaves omitted keys `undefined` so route handlers' `?? existing.x`
 * fallbacks actually fire.
 */
function toUpdateSchema<T extends z.ZodObject<z.ZodRawShape>>(
  schema: T
): ReturnType<T["partial"]> {
  const shape: Record<string, z.ZodTypeAny> = {};
  for (const [key, field] of Object.entries(schema.shape)) {
    let inner = field as z.ZodTypeAny;
    // Unwrap ZodDefault/ZodOptional layers to reach the real validator.
    while (inner instanceof z.ZodDefault || inner instanceof z.ZodOptional) {
      inner = inner.def.innerType as z.ZodTypeAny;
    }
    shape[key] = inner.optional();
  }
  // Statically identical to `schema.partial()` (every key optional); only the
  // runtime differs, in that omitted keys no longer resolve to their defaults.
  return z.object(shape) as unknown as ReturnType<T["partial"]>;
}

/** Why a save was rejected, in words the admin editors can show as they are. */
export function validationMessage(error: z.ZodError): string {
  return error.issues
    .map((issue) => {
      const [field, index] = issue.path;
      const name = String(field ?? "request").replace(/([A-Z])/g, " $1").toLowerCase();
      const label = name[0].toUpperCase() + name.slice(1) + (typeof index === "number" ? ` (item ${index + 1})` : "");
      if (issue.code === "too_big") {
        const unit = { string: " characters", array: " items" }[issue.origin as string] ?? "";
        return `${label} is over the limit of ${issue.maximum}${unit}.`;
      }
      return issue.message.toLowerCase().startsWith(name) ? `${issue.message}.` : `${label}: ${issue.message}.`;
    })
    .join(" ");
}

// ---------- Blog ----------
export const BlogPostSchema = z.object({
  title: z.string().min(1, "Title is required").max(200),
  description: z.string().max(500).optional().default(""),
  category: z.union([z.string(), z.array(z.string())]).optional(),
  tags: z.array(z.string().max(50)).max(20).optional().default([]),
  coverImage: z.string().max(500).optional(),
  featured: z.boolean().optional().default(false),
  status: z.enum(["draft", "published"]).optional().default("draft"),
  content: z.string().optional().default(""),
  externalUrl: z.string().url().max(500).optional().or(z.literal("")),
  externalSource: z.string().max(100).optional(),
});

export const BlogPostUpdateSchema = toUpdateSchema(BlogPostSchema);

// ---------- Case Study ----------
export const CaseStudySchema = z.object({
  title: z.string().min(1, "Title is required").max(200),
  subtitle: z.string().max(300).optional().default(""),
  category: z.union([z.string(), z.array(z.string())]).optional(),
  tags: z.array(z.string().max(50)).max(20).optional().default([]),
  timeline: z.string().max(100).optional().default(""),
  role: z.string().max(200).optional().default(""),
  client: z.string().max(200).optional().default(""),
  featured: z.boolean().optional().default(false),
  status: z.enum(["draft", "published"]).optional().default("draft"),
  coverImage: z.string().max(500).optional().default(""),
  metrics: z
    .array(z.object({ label: z.string(), value: z.string() }))
    .max(20)
    .optional()
    .default([]),
  content: z.string().optional().default(""),
});

export const CaseStudyUpdateSchema = toUpdateSchema(CaseStudySchema);

// ---------- Project ----------
export const ProjectSchema = z.object({
  title: z.string().min(1, "Title is required").max(200),
  description: z.string().max(1000).optional().default(""),
  outcomes: z.array(z.string().max(500)).max(20).optional().default([]),
  tags: z.array(z.string().max(50)).max(20).optional().default([]),
  category: z.union([z.string(), z.array(z.string())]).optional(),
  techStack: z.array(z.string().max(50)).max(30).optional().default([]),
  githubUrl: z.string().max(500).optional().default("#"),
  liveUrl: z.string().max(500).optional().default("#"),
  featured: z.boolean().optional().default(false),
  status: z.enum(["draft", "published"]).optional().default("draft"),
  year: z.number().int().min(2000).max(2100).optional(),
});

export const ProjectUpdateSchema = toUpdateSchema(ProjectSchema);

// ---------- Talk ----------
export const TalkSchema = z.object({
  id: z.string().min(1, "ID is required").max(100),
  title: z.string().min(1, "Title is required").max(200),
  topic: z.string().max(200).optional().default(""),
  description: z.string().max(1000).optional(),
  featured: z.boolean().optional().default(false),
  status: z.enum(["draft", "published"]).optional().default("draft"),
});

export const TalkUpdateSchema = toUpdateSchema(TalkSchema);

// ---------- Event ----------
const LocationSchema = z
  .object({
    city: z.string().max(100),
    country: z.string().max(100),
    lat: z.number(),
    lng: z.number(),
  })
  .nullable()
  .optional();

export const EventSchema = z.object({
  title: z.string().min(1, "Title is required").max(300),
  year: z.number().int().min(2000).max(2100).optional(),
  format: z.string().max(50).optional().default("Speaker"),
  topic: z.string().max(300).optional().default(""),
  tags: z.array(z.string().max(50)).max(20).optional().default([]),
  summary: z.string().max(2000).optional().default(""),
  highlights: z.array(z.string().max(500)).max(20).optional().default([]),
  impact: z.array(z.string().max(500)).max(20).optional().default([]),
  coverImage: z.string().max(500).nullable().optional(),
  coverImagePosition: z.enum(["top", "center", "bottom"]).optional(),
  images: z.array(z.string().max(500)).max(50).optional().default([]),
  featured: z.boolean().optional().default(false),
  status: z.enum(["draft", "published"]).optional().default("draft"),
  location: LocationSchema,
});

export const EventUpdateSchema = toUpdateSchema(EventSchema);

// ---------- Certification ----------
export const CertificationSchema = z.object({
  code: z.string().min(1, "Code is required").max(30),
  name: z.string().min(1, "Name is required").max(200),
  issuer: z.string().max(100).optional().default(""),
  year: z.number().int().min(2000).max(2100).optional(),
  verifyUrl: z.string().max(500).optional().default("#"),
  badge: z.string().max(500).optional().default(""),
  color: z.string().max(30).optional().default("blue"),
  credentialId: z.string().max(100).optional(),
  featured: z.boolean().optional().default(false),
  status: z.enum(["draft", "published"]).optional().default("draft"),
});

export const CertificationUpdateSchema = toUpdateSchema(CertificationSchema);

// ---------- Tech Radar ----------
export const RadarEntrySchema = z.object({
  id: z.string().min(1, "ID is required").max(100).regex(/^[a-z0-9-]+$/, "ID must be lowercase alphanumeric with hyphens"),
  name: z.string().min(1, "Name is required").max(100),
  quadrant: z.enum(["languages", "platforms", "tools", "techniques"]),
  ring: z.enum(["adopt", "trial", "assess", "hold"]),
  summary: z.string().min(1, "Summary is required").max(1000),
  useWhen: z.string().max(500).optional(),
  avoidWhen: z.string().max(500).optional(),
  movedFrom: z.enum(["adopt", "trial", "assess", "hold"]).optional(),
  tags: z.array(z.string().max(50)).max(20).optional().default([]),
  status: z.enum(["draft", "published"]).optional().default("draft"),
});

export const RadarEntryUpdateSchema = toUpdateSchema(RadarEntrySchema);

// ---------- ADR Gallery ----------
export const ADREntrySchema = z.object({
  id: z
    .string()
    .min(1, "ID is required")
    .max(100)
    .regex(/^[a-z0-9-]+$/, "ID must be lowercase alphanumeric with hyphens"),
  number: z.number().int().min(1).max(999),
  title: z.string().min(1, "Title is required").max(300),
  status: z.enum(["accepted", "proposed", "deprecated", "superseded"]).default("accepted"),
  // Publish state — distinct from `status`, which is the decision lifecycle.
  publishStatus: z.enum(["draft", "published"]).optional().default("draft"),
  date: z.string().min(1, "Date is required").max(20),
  wafPillars: z
    .array(
      z.enum([
        "reliability",
        "security",
        "cost-optimization",
        "operational-excellence",
        "performance-efficiency",
      ])
    )
    .min(1)
    .max(5),
  context: z.string().min(1, "Context is required").max(2000),
  options: z.array(z.string().max(200)).max(10).optional().default([]),
  decision: z.string().min(1, "Decision is required").max(500),
  rationale: z.string().min(1, "Rationale is required").max(2000),
  tradeoffs: z.string().min(1, "Trade-offs are required").max(2000),
  outcome: z.string().min(1, "Outcome is required").max(2000),
  tags: z.array(z.string().max(50)).max(20).optional().default([]),
});

export const ADREntryUpdateSchema = toUpdateSchema(ADREntrySchema);

// ---------- Chatbot ----------
/**
 * A conversation from the chat panel, reduced to who said what. It has to end with the visitor's own
 * question: the server puts the chatbot's rules in front of that, so without one there would be none.
 */
export const ChatRequestSchema = z.object({
  messages: z
    .array(
      z
        .object({
          role: z.enum(["user", "assistant"]),
          parts: z.array(z.object({ type: z.string(), text: z.string().optional() })),
        })
        .transform(({ role, parts }) => ({
          role,
          content: parts.map((part) => (part.type === "text" ? part.text ?? "" : "")).join(""),
        }))
    )
    .max(10, "Conversation limit reached. Please start a new chat.")
    .refine((all) => all.at(-1)?.role === "user" && all.at(-1)?.content.trim(), "Please ask a question.")
    .refine(
      (all) => all.every((m) => m.role === "assistant" || m.content.length <= MAX_QUESTION_LENGTH),
      `Questions can be up to ${MAX_QUESTION_LENGTH} characters long.`
    )
    .refine(
      (all) => all.reduce((length, m) => length + m.content.length, 0) <= 20_000,
      "This conversation is too long. Please start a new chat."
    ),
});

// ---------- AI Architecture Advisor ----------
export const WAF_PILLARS = [
  "reliability",
  "security",
  "cost-optimization",
  "operational-excellence",
  "performance-efficiency",
] as const;

export const AdvisorRequestSchema = z.object({
  workload: z.string().min(10, "Describe the workload in at least 10 characters").max(2000),
  scale: z.string().max(200).optional().default(""),
  constraints: z.array(z.string().max(200)).max(10).optional().default([]),
  region: z.string().max(100).optional().default(""),
});

const CitationSchema = z.object({
  title: z.string().max(300),
  url: z.string().url().max(500),
});

const PillarAssessmentSchema = z.object({
  score: z.number().int().min(1).max(5),
  summary: z.string().max(1000),
  risks: z.array(z.string().max(300)).max(8).default([]),
  recommendations: z.array(z.string().max(300)).max(8).default([]),
  azureServices: z.array(z.string().max(80)).max(10).default([]),
  citations: z.array(CitationSchema).max(5).default([]),
});

export const AdvisorResultSchema = z.object({
  overall: z.object({
    score: z.number().int().min(1).max(5),
    summary: z.string().max(2000),
  }),
  pillars: z.object({
    reliability: PillarAssessmentSchema,
    security: PillarAssessmentSchema,
    costOptimization: PillarAssessmentSchema,
    operationalExcellence: PillarAssessmentSchema,
    performanceEfficiency: PillarAssessmentSchema,
  }),
  topRisks: z.array(z.string().max(300)).min(1).max(8),
  recommendedAzureServices: z.array(z.string().max(80)).max(20).default([]),
  suggestedADR: z.object({
    title: z.string().min(1).max(300),
    context: z.string().min(1).max(2000),
    options: z.array(z.string().max(200)).max(10).default([]),
    decision: z.string().min(1).max(500),
    rationale: z.string().min(1).max(2000),
    tradeoffs: z.string().min(1).max(2000),
    outcome: z.string().min(1).max(2000),
    wafPillars: z.array(z.enum(WAF_PILLARS)).min(1).max(5),
    tags: z.array(z.string().max(50)).max(20).default([]),
  }),
});

// ---------- Advisor Quiz ----------
export const ADVISOR_PILLAR_KEYS = [
  "reliability",
  "security",
  "costOptimization",
  "operationalExcellence",
  "performanceEfficiency",
] as const;

export const QuizGenerateRequestSchema = z.object({
  brief: z.string().min(10, "Describe the workload in at least 10 characters").max(500),
});

const QuizOptionSchema = z.object({
  label: z.string().min(1).max(200),
  weight: z.number().min(0).max(1),
});

const QuizQuestionSchema = z.object({
  id: z.string().min(1).max(80),
  pillar: z.enum(ADVISOR_PILLAR_KEYS),
  question: z.string().min(1).max(300),
  options: z.array(QuizOptionSchema).min(2).max(5),
});

export const QuizSchema = z.object({
  brief: z.string().max(500),
  questions: z.array(QuizQuestionSchema).min(15).max(35),
});

// ---------- Page view beacon ----------
// The beacon is public and unauthenticated, so the schema is deliberately
// strict: a path must look like a path, and the referrer is capped so a crafted
// payload cannot bloat the analytics file.
export const PageViewSchema = z.object({
  path: z
    .string()
    .min(1)
    .max(300)
    .refine((v) => v.startsWith("/"), "path must start with /"),
  /** The first page since the visitor opened the site. */
  first: z.boolean().optional(),
  referrer: z.string().max(500).optional(),
  /** Set when a link was clicked instead of a page opened. */
  href: z.string().max(2000).optional(),
  /** The link was in an answer from the chatbot. */
  chat: z.boolean().optional(),
});

// ---------- AI Writer images ----------
export const GenerateImageSchema = z.object({
  prompt: z.string().min(1).max(4000),
  slug: z.string().regex(/^[\w-]+$/, "Invalid slug").max(200),
  kind: z.enum(["cover", "inline"]),
});

// ---------- Upload params ----------
export const UploadParamsSchema = z.object({
  folder: z
    .string()
    .max(100)
    .transform((v) => v.replace(/[^a-zA-Z0-9._-]/g, "-"))
    .optional(),
  slug: z
    .string()
    .max(200)
    .transform((v) => v.replace(/[^a-zA-Z0-9._-]/g, "-"))
    .optional(),
});
