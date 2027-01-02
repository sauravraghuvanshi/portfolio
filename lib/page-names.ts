import { getAllBlogPosts, getAllCaseStudies, getEvents, getProjects } from "./content";

export interface PageName {
  title: string;
  kind: string;
}

/** What people call a public page, instead of its address. */
export function getPageNames(): (path: string) => PageName {
  const names = new Map<string, PageName>();
  for (const { slug, title } of getAllBlogPosts(true)) names.set(`/blog/${slug}`, { title, kind: "Article" });
  for (const { slug, title } of getAllCaseStudies(true)) names.set(`/case-studies/${slug}`, { title, kind: "Case study" });
  for (const { id, title } of getProjects(true)) names.set(`/projects/${id}`, { title, kind: "Project" });
  for (const { slug, title } of getEvents(true)) names.set(`/events/${slug}`, { title, kind: "Event" });

  names.set("/", { title: "Home page", kind: "Page" });

  return (path) => {
    const [, first, rest] = /^\/([a-z])([a-z-]*)$/.exec(path) ?? [];
    return names.get(path) ?? { title: first ? first.toUpperCase() + rest.replaceAll("-", " ") : path, kind: "Page" };
  };
}
