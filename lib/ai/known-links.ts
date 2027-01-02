import sitemap from "@/app/sitemap";
import { getPortfolioDocuments } from "./rag-pipeline";

const ADDRESS = /https?:\/\/[^\s()[\]<>*|"'`]+/g;
const LINK = new RegExp(`\\[([^\\]\\n]*)\\]\\(([^()\\s]+)\\)|${ADDRESS.source}`, "g");
/** The last word so far. A Markdown link counts as one word, spaces and all. */
const UNFINISHED = /(\[[^\]\n]{0,200}(\](\([^)\s]*(\)\S*)?)?)?|\S*)$/;

const plain = (address: string) => address.replace(/^mailto:/, "").replace(/[/.,:;!?]+$/, "");

/** Every address the chatbot may give a visitor: the pages of this site, and whatever its documents mention. */
export function getKnownLinks(): Set<string> {
  const text = getPortfolioDocuments().map((doc) => doc.content).join("\n");
  const addresses = [...(text.match(ADDRESS) ?? []), ...(text.match(/[\w.]+@[\w.]+/g) ?? [])];
  return new Set([...sitemap().map((page) => page.url), ...addresses].map(plain));
}

/** Passes an answer on word by word, without the addresses a model sometimes makes up. */
export async function* keepKnownLinks(answer: AsyncIterable<string>, known: Set<string>): AsyncGenerator<string> {
  const clean = (text: string) =>
    text.replace(LINK, (link, label?: string, address?: string) => {
      if (known.has(plain(address ?? link))) return link;
      return label?.replace(ADDRESS, "") ?? "";
    });

  let held = "";
  for await (const part of answer) {
    held += part;
    const end = held.search(UNFINISHED);
    if (end > 0) yield clean(held.slice(0, end));
    held = held.slice(end);
  }
  if (held) yield clean(held);
}
