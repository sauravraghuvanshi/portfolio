import type { Metadata } from "next";
import { X_HANDLE } from "./constants";

/** Google shows about this many characters. */
export const LONGEST_TITLE = 65;
export const LONGEST_DESCRIPTION = 160;
/** What app/layout.tsx adds to every title. */
const NAME = " | Saurav Raghuvanshi";

/** Ends with the last whole sentence that fits, or else with the last word that can end one. */
export function searchDescription(text: string): string {
  const plain = text.replace(/\s+/g, " ").trim();
  if (plain.length <= LONGEST_DESCRIPTION) return plain;
  const sentences = /^.{70,}[.!?](?= )/.exec(plain.slice(0, LONGEST_DESCRIPTION + 1))?.[0];
  if (sentences) return sentences;
  const words = plain.slice(0, LONGEST_DESCRIPTION).replace(/\s+\S*$/, "");
  return `${words.replace(/([\s,;:–—-]+(a|an|and|as|at|by|for|from|how|in|is|of|on|or|the|to|using|with))*[\s,;:–—-]*$/i, "")}…`;
}

/** Covers weigh up to 2.5 MB. At this size, WhatsApp shows them in a shared link as well. */
const sharePicture = (cover?: string | null) => {
  if (!cover) return "/og-image.png";
  return cover.startsWith("/") ? cover : `/_next/image?url=${encodeURIComponent(cover)}&w=1200&q=75`;
};

/** What search results and shared links show for an article, project, case study or event. */
export function describePage({
  path,
  title,
  description,
  cover,
  ...article
}: {
  path: string;
  title: string;
  description: string;
  cover?: string | null;
  publishedTime?: string;
  modifiedTime?: string;
  tags?: string[];
}): Metadata {
  const shared = { title, description, images: [sharePicture(cover)] };
  return {
    // The name gives way where it would push the title over the edge.
    title: title.length + NAME.length > LONGEST_TITLE ? { absolute: title } : title,
    description: searchDescription(description),
    alternates: { canonical: path },
    openGraph: { type: "article", url: path, ...shared, ...article },
    twitter: { card: "summary_large_image", creator: X_HANDLE, ...shared },
  };
}
