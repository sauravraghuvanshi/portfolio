import { compileMDX } from "next-mdx-remote/rsc";
import type { ReactElement } from "react";
import remarkGfm from "remark-gfm";
import { sharedMDXComponents } from "./mdx-components";
import { remarkOneHeadline, remarkSafeTags } from "./safe-markup";

const compiled = new Map<string, Promise<ReactElement>>();
const MOST = 100;

/**
 * An article the way its page shows it. Pages are built for every visit, and compiling takes about a second on
 * the live server, so each text is compiled once.
 */
export function renderArticle(source: string): Promise<ReactElement> {
  const known = compiled.get(source);
  if (known) return known;

  const content = compileMDX({
    source,
    options: {
      parseFrontmatter: false,
      mdxOptions: { remarkPlugins: [remarkGfm, remarkSafeTags, remarkOneHeadline] },
    },
    components: sharedMDXComponents,
  }).then((article) => article.content);
  // Every saved change is a new text.
  if (compiled.size >= MOST) compiled.clear();
  compiled.set(source, content);
  return content;
}
