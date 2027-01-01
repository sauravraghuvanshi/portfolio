#!/usr/bin/env node
/**
 * build-resume.mjs — Print public/resume.pdf from the site's own content, so the
 * download always matches the /resume page.
 *
 * Run it after changing profile.json, projects.json or certifications.json:
 *   npm run build:resume
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (file) =>
  JSON.parse(fs.readFileSync(path.join(root, "content", file), "utf-8").replace(/^\uFEFF/, ""));
const published = (list) => list.filter((item) => item.status !== "draft");

const profile = read("profile.json");
const projects = published(read("projects.json")).filter((p) => p.featured).sort((a, b) => b.year - a.year);
const certifications = published(read("certifications.json")).sort((a, b) => b.year - a.year);
const site = fs.readFileSync(path.join(root, "lib/constants.ts"), "utf-8").match(/SITE_URL = "([^"]+)"/)[1];

const esc = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;");
const link = (url) => `<a href="${url}">${esc(url.replace(/^https?:\/\/(www\.)?|\/$/g, ""))}</a>`;
const list = (items) => `<ul>${items.map((item) => `<li>${esc(item)}</li>`).join("")}</ul>`;
const section = (title, body) => `<section><h2>${title}</h2>${body}</section>`;
const row = (left, right) => `<div class="row"><h3>${left}</h3><span>${right}</span></div>`;
const firstSentence = (text) => text.match(/^.*?[.!?](?=\s|$)/)?.[0] ?? text;

const experience = profile.experience.map((job) => {
  const stats = (job.stats ?? []).map((s) => `${s.value} ${s.label}`).join(" · ");
  return `<article>${row(esc(job.role), esc(job.period))}
    <p class="sub">${esc(job.company)}${stats ? ` — ${esc(stats)}` : ""}</p>${list(job.highlights)}</article>`;
});

const projectList = projects.map((p) => {
  const url = [p.githubUrl, p.liveUrl].find((u) => u?.startsWith("http"));
  // Long outcomes belong on the project page; the short ones are the headline numbers.
  const results = p.outcomes.filter((o) => o.length < 80).slice(0, 2).join(". ");
  return `<article>${row(esc(p.title), p.year)}
    <p>${esc(firstSentence(p.description))} ${results ? `${esc(results)}.` : ""} ${url ? link(url) : ""}</p></article>`;
});

const html = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<title>${esc(profile.name)} — ${esc(profile.title)}</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Merriweather:wght@400;700&display=block">
<style>
  @page { size: Letter; margin: 13mm 14mm; }
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body { font: 400 8.1pt/1.5 Merriweather, Georgia, serif; color: #2e3d50; }
  a { color: inherit; text-decoration: none; }
  header { text-align: center; margin-bottom: 9pt; }
  h1 { font-size: 16pt; line-height: 1.3; }
  header .role { font-size: 10pt; font-weight: 700; }
  section { margin-top: 9pt; }
  h2 { font-size: 10.5pt; text-transform: uppercase; border-bottom: 0.8pt solid #2e3d50; padding-bottom: 1.5pt; margin-bottom: 4pt; break-after: avoid; }
  h3 { font-size: 9pt; }
  article { margin-bottom: 5pt; break-inside: avoid; }
  .row { display: flex; justify-content: space-between; align-items: baseline; gap: 12pt; }
  .row span { font-weight: 700; white-space: nowrap; }
  .sub { font-weight: 700; }
  ul { list-style: none; }
  li { padding-left: 7pt; text-indent: -5pt; }
  li::before { content: "· "; font-weight: 700; }
  .columns { columns: 2; column-gap: 24pt; }
  .columns p { break-inside: avoid; }
</style></head><body>
<header>
  <h1>${esc(profile.name)}</h1>
  <p class="role">${esc(profile.title)} at ${esc(profile.company)}</p>
  <p>${esc(profile.location)} · <a href="mailto:${profile.email}">${profile.email}</a> · ${link(site)}</p>
  <p>${link(profile.social.linkedin)} · ${link(profile.social.github)}</p>
</header>
${section("Summary", `<p>${esc(profile.summary)}</p>`)}
${section("Skills", Object.entries(profile.skills).map(([name, { items }]) => `<p><b>${esc(name)}:</b> ${esc(items.join(", "))}</p>`).join(""))}
${section("Experience", experience.join(""))}
${section("Projects", projectList.join(""))}
${section("Certifications", `<div class="columns">${certifications.map((c) => `<p><b>${esc(c.name)}</b> — ${esc(c.issuer)}, ${c.year}</p>`).join("")}</div>`)}
${section("Education", profile.education.map((e) => `<article>${row(esc(e.degree), e.year)}<p>${esc(e.field)}</p><p>${esc(e.school)}, ${esc(e.location)} · ${esc(e.score)}</p></article>`).join(""))}
${section("Research", profile.research.map((r) => `<p><b>${esc(r.title)}</b> — ${esc(r.publisher)}, ${r.year}</p>`).join(""))}
${section("Community", profile.extracurricular.map((e) => `<p><b>${esc(e.role)}</b>, ${esc(e.org)} — ${esc(e.period)}</p>`).join(""))}
</body></html>`;

const browser = await chromium.launch();
const page = await browser.newPage();
await page.setContent(html, { waitUntil: "networkidle" });
await page.pdf({ path: path.join(root, "public/resume.pdf"), preferCSSPageSize: true });
await browser.close();
console.log(`[build-resume] public/resume.pdf — ${profile.title}, ${projects.length} projects, ${certifications.length} certifications`);
