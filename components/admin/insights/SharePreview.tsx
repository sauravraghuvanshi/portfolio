"use client";

import { useState } from "react";
import { SITE_URL } from "@/lib/constants";

export interface SharedPage {
  path: string;
  name: string;
  title: string;
  description: string;
  picture: string;
}

/** What people see before they click: the search result and the card in a post. Same width and letters as in Google, so the text is cut at the same place. */
export function SharePreview({ pages }: { pages: SharedPage[] }) {
  const [path, setPath] = useState(pages[0]?.path);
  const page = pages.find((p) => p.path === path) ?? pages[0];
  if (!page) return null;
  const { hostname } = new URL(SITE_URL);
  // On another machine, the public address of a picture is not allowed to load.
  const picture = page.picture.replace(SITE_URL, "");

  return (
    <div className="space-y-4">
      <label className="block text-xs text-slate-400">
        Page
        <select
          value={page.path}
          onChange={(event) => setPath(event.target.value)}
          className="mt-1.5 block w-full rounded-lg border border-slate-700 bg-surface-dark px-3 py-2 text-sm text-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
        >
          {pages.map((p) => (
            <option key={p.path} value={p.path}>
              {p.name}
            </option>
          ))}
        </select>
      </label>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,632px)_minmax(0,1fr)]">
        <figure className="overflow-x-auto">
          <figcaption className="mb-2 text-xs text-slate-400">In Google</figcaption>
          <div data-testid="google-preview" className="w-[632px] rounded-xl bg-white p-4 font-[Arial,sans-serif]">
            <p className="text-sm text-[#202124]">Saurav Raghuvanshi</p>
            <p className="truncate text-xs text-[#4d5156]">
              {SITE_URL}
              {page.path === "/" ? "" : page.path.replaceAll("/", " › ")}
            </p>
            <p className="mt-1 truncate text-xl leading-[1.3] text-[#1a0dab]">{page.title}</p>
            <p className="mt-1 line-clamp-2 text-sm leading-[1.58] text-[#4d5156]">{page.description}</p>
          </div>
        </figure>
        <figure>
          <figcaption className="mb-2 text-xs text-slate-400">In a LinkedIn or Teams post</figcaption>
          <div data-testid="post-preview" className="overflow-hidden rounded-xl bg-white">
            {picture ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={picture} alt="" className="aspect-[1.91] w-full bg-slate-200 object-cover" />
            ) : (
              <p className="grid aspect-[1.91] place-items-center bg-slate-200 text-sm text-slate-500">No picture</p>
            )}
            <div className="p-3">
              <p className="line-clamp-2 text-sm font-semibold text-[#191919]">{page.title}</p>
              <p className="mt-1 text-xs text-[#666]">{hostname}</p>
            </div>
          </div>
        </figure>
      </div>
    </div>
  );
}
