/**
 * Image markers in AI Writer drafts, and the clean-up generated Markdown needs
 * before it can be published as MDX. Pure and client-safe.
 *
 *   [COVER_IMAGE: "prompt"]               becomes the post's cover image
 *   [GENERATE_IMAGE: "prompt" "caption"]  becomes an image in the article
 *
 * A marker stays in the saved draft until its image exists, so generation that
 * was interrupted can be picked up later from the editor.
 */

export interface ImageMarker {
  /** The exact marker text in the draft. */
  raw: string;
  kind: "cover" | "inline";
  prompt: string;
  caption: string;
}

const IMAGE_MARKER_RE = /\[(COVER_IMAGE|GENERATE_IMAGE):\s*"([^"]*)"(?:\s+"([^"]*)")?\]/g;

export function buildImageMarker(
  kind: ImageMarker["kind"],
  prompt: string,
  caption = ""
): string {
  const quoteSafe = (s: string) => s.replace(/"/g, "'").replace(/\s+/g, " ").trim();
  const name = kind === "cover" ? "COVER_IMAGE" : "GENERATE_IMAGE";
  return `[${name}: "${quoteSafe(prompt)}"${caption ? ` "${quoteSafe(caption)}"` : ""}]`;
}

export function findImageMarkers(markdown: string): ImageMarker[] {
  return [...markdown.matchAll(IMAGE_MARKER_RE)].map((m) => ({
    raw: m[0],
    kind: m[1] === "COVER_IMAGE" ? "cover" : "inline",
    prompt: m[2],
    caption: m[3] ?? "",
  }));
}

/** Swap a marker for its finished image. The cover is shown by the page header, so it leaves the body. */
export function applyImage(markdown: string, marker: ImageMarker, url: string): string {
  if (marker.kind === "cover") return markdown.replace(marker.raw, "").trimStart();
  const alt = marker.caption.replace(/[[\]]/g, "");
  return markdown.replace(marker.raw, () => `![${alt}](${url})`);
}

/** The video ID in a YouTube link. A bare ID works too. */
export function getYoutubeId(link: string): string | undefined {
  return link.trim().match(/(?:[?&]v=|youtu\.be\/|\/(?:embed|live|shorts)\/|^)([\w-]{11})(?![\w-])/)?.[1];
}

const YOUTUBE_MARKER_RE = /\[YOUTUBE:\s*"([^"]+)"\s+"([^"]+)"\]/g;

/**
 * Convert [YOUTUBE: "url" "title"] to the embed the editor inserts. The explicit
 * closing tag matters: the editor preview parses HTML, where a self-closing
 * custom tag would swallow the rest of the article.
 */
export function convertYoutubeMarkers(markdown: string): string {
  return markdown.replace(YOUTUBE_MARKER_RE, (_match, url: string, title: string) => {
    const videoId = getYoutubeId(url);
    if (!videoId) return `[${title}](${url})`;
    return `<YouTubeEmbed videoId="${videoId}" title="${title}" width="100%"></YouTubeEmbed>`;
  });
}

/**
 * Search-tool leftovers: citation tokens wrapped in private-use characters, and 【source】 tags.
 * A token that is still streaming in has no end yet, so an open one at the end goes too.
 */
export function stripCitationTokens(text: string): string {
  return text
    .replace(/[ \t]*\uE200[^\uE201\n]*(?:\uE201|$)/g, "")
    .replace(/[\uE000-\uF8FF]/g, "")
    .replace(/[ \t]*【[^】]*】/g, "");
}

/** Text a model wrote: no tool residue or tracking tags, keyboard punctuation, ordinary spaces. */
export function cleanText(text: string): string {
  return stripCitationTokens(text)
    .replace(/https?:\/\/[^\s)\]"'<>]+/g, (url) =>
      url.replace(/([?&])utm_source=(?:openai|chatgpt\.com)(&|$)/, (_m, lead, rest) => (rest ? lead : ""))
    )
    .replace(/\r\n/g, "\n")
    .replace(/[\u200B\u2060\uFEFF]/g, "")
    .replace(/[\u00A0\u2009\u202F]/g, " ")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[ \t]*\u2014[ \t]*/g, " - ")
    .replace(/\u2013/g, "-")
    .replace(/\u2026/g, "...");
}

const MARKDOWN_LINK_RE = /\[([^\]]+)\]\((https?:\/\/(?:[^()\s]|\([^()\s]*\))+)\)/g;

/** For text that is shown without Markdown: links and emphasis become their words. */
export function plainText(text: string, keepAddresses = false): string {
  return cleanText(text)
    .replace(MARKDOWN_LINK_RE, keepAddresses ? "$1 ($2)" : "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .trim();
}

const CODE_RE = /(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]+`)/g;

/** Markdown a model wrote, made safe to publish as MDX. Code blocks are left alone. */
export function cleanMarkdown(markdown: string): string {
  return cleanText(markdown)
    .trim()
    // The page already renders the title.
    .replace(/^#\s+[^\n]*\n+/, "")
    .split(CODE_RE)
    .map((part, i) =>
      i % 2 === 1
        ? part
        : part
            // MDX reads a bare `<` as a tag and `{` as an expression, so "<100ms" would break the
            // page. Only the two tags the editor inserts are allowed through.
            .replace(/<(https?:\/\/[^>\s]+)>/g, "$1")
            .replace(/(?<!\\)(?:\{|<(?!\/?(?:YouTubeEmbed|img)\b))/g, "\\$&")
    )
    .join("");
}
