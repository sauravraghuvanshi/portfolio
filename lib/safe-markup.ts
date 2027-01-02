import type { AllowElement } from "react-markdown";

/**
 * Tags an article may use. Drafts can contain text a model copied from the web, so anything that
 * runs code, loads another page or asks for input is left off.
 */
const TAGS = new Set(
  (
    "a abbr b blockquote br caption code dd del details div dl dt em figcaption figure h1 h2 h3 h4 h5 h6 hr i img " +
    "ins kbd li mark ol p pre q s section small span strong sub summary sup table tbody td tfoot th thead tr u ul " +
    "youtubeembed"
  ).split(" ")
);
const ATTRIBUTES = /^(alt|class|className|colSpan|height|href|id|open|rowSpan|src|title|videoId|width)$/i;

interface MdxNode {
  type: string;
  depth?: number;
  name?: string | null;
  attributes?: { type: string; name?: string }[];
  children?: MdxNode[];
}

/** Remark plugin for published articles: removes tags and attributes that are not listed above. */
export function remarkSafeTags() {
  return function clean(node: MdxNode): void {
    if (!node.children) return;
    node.children = node.children.filter(
      (child) => !child.type.startsWith("mdxJsx") || TAGS.has(String(child.name).toLowerCase())
    );
    for (const child of node.children) {
      if (child.type.startsWith("mdxJsx")) {
        child.attributes = child.attributes?.filter(
          ({ type, name }) => type === "mdxJsxAttribute" && ATTRIBUTES.test(name ?? "")
        );
      }
      clean(child);
    }
  };
}

/** Remark plugin: the page shows the title as its one main headline, so an article neither repeats it nor adds another. */
export function remarkOneHeadline() {
  return ({ children = [] }: MdxNode): void => {
    const isMain = (node?: MdxNode) => node?.type === "heading" && node.depth === 1;
    if (isMain(children[0])) children.shift();
    for (const node of children.filter(isMain)) node.depth = 2;
  };
}

/** The same list for the editor's preview, plus the icons and checkboxes the preview draws itself. */
export const isSafeElement: AllowElement = ({ tagName, properties }) =>
  TAGS.has(tagName) ||
  tagName === "svg" ||
  tagName === "path" ||
  (tagName === "input" && properties.type === "checkbox");
