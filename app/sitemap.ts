import { MetadataRoute } from "next";
import {
  getAllCaseStudies,
  getAllBlogPosts,
  getProjects,
  getEvents,
} from "@/lib/content";
import { SITE_URL } from "@/lib/constants";

/** Only articles say when they changed. Google stops believing every date once one turns out wrong. */
export default function sitemap(): MetadataRoute.Sitemap {
  const baseUrl = SITE_URL;
  const caseStudies = getAllCaseStudies();
  const blogPosts = getAllBlogPosts();
  const projects = getProjects();
  const events = getEvents();

  const caseStudyUrls = caseStudies.map(({ slug }) => ({
    url: `${baseUrl}/case-studies/${slug}`,
    changeFrequency: "monthly" as const,
    priority: 0.8,
  }));

  const blogUrls = blogPosts.map((post) => ({
    url: `${baseUrl}/blog/${post.slug}`,
    lastModified: new Date(post.updated || post.date),
    changeFrequency: "monthly" as const,
    priority: 0.8,
  }));

  const projectUrls = projects.map((project) => ({
    url: `${baseUrl}/projects/${project.id}`,
    changeFrequency: "yearly" as const,
    priority: 0.7,
  }));

  const eventUrls = events.map((event) => ({
    url: `${baseUrl}/events/${event.slug}`,
    changeFrequency: "yearly" as const,
    priority: 0.6,
  }));

  return [
    {
      url: baseUrl,
      changeFrequency: "weekly",
      priority: 1,
    },
    {
      url: `${baseUrl}/case-studies`,
      changeFrequency: "monthly",
      priority: 0.9,
    },
    {
      url: `${baseUrl}/blog`,
      changeFrequency: "weekly",
      priority: 0.9,
    },
    {
      url: `${baseUrl}/projects`,
      changeFrequency: "monthly",
      priority: 0.7,
    },
    {
      url: `${baseUrl}/events`,
      changeFrequency: "monthly",
      priority: 0.7,
    },
    {
      url: `${baseUrl}/community`,
      changeFrequency: "monthly",
      priority: 0.7,
    },
    {
      url: `${baseUrl}/talks`,
      changeFrequency: "monthly",
      priority: 0.7,
    },
    {
      url: `${baseUrl}/social`,
      changeFrequency: "weekly",
      priority: 0.6,
    },
    {
      url: `${baseUrl}/resume`,
      changeFrequency: "monthly",
      priority: 0.6,
    },
    {
      url: `${baseUrl}/architecture`,
      changeFrequency: "monthly" as const,
      priority: 0.8,
    },
    {
      url: `${baseUrl}/tech-radar`,
      changeFrequency: "monthly" as const,
      priority: 0.8,
    },
    {
      url: `${baseUrl}/decisions`,
      changeFrequency: "monthly" as const,
      priority: 0.8,
    },
    {
      url: `${baseUrl}/advisor`,
      changeFrequency: "weekly" as const,
      priority: 0.9,
    },
    ...caseStudyUrls,
    ...blogUrls,
    ...projectUrls,
    ...eventUrls,
  ];
}
