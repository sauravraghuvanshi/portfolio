import matter from "gray-matter";

/** gray-matter runs front matter that starts with `---js`. Posts hold text from people, models and web pages, so never here. */
const options = {
  engines: {
    javascript: () => {
      throw new Error("JavaScript front matter is not allowed");
    },
  },
};

export const parseFrontmatter = (raw: string) => matter(raw, options);

/** The body goes in as an object because gray-matter parses, and so could run, a body given as a string. */
export const withFrontmatter = (data: object, content: string): string => matter.stringify({ content }, data);
