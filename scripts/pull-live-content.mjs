/**
 * pull-live-content.mjs
 *
 * Automatically downloads admin-created content from the live Azure App Service
 * persistent storage (/home/data/content) into local content/:
 *   - blog/ + case-studies/ MDX files
 *   - admin-managed JSON (talks, events, projects, certifications, radar, ADRs)
 *
 * The admin panel writes to persistent storage only, so anything added through
 * /admin exists ONLY on live until this script pulls it down. Without the JSON
 * half, admin-created talks and events are invisible on localhost.
 *
 * Runs automatically via `predev` before `npm run dev`.
 * Also available as `npm run pull:live` on demand.
 *
 * - Skips if you are not signed in to Azure (never blocks dev startup).
 * - MDX: live wins (admin is the source of truth for prose).
 * - JSON: ADDITIVE MERGE ONLY — new records are appended, existing local records
 *   are never overwritten or deleted. See MERGE_SPEC for why.
 * - Drafts are not pulled. This folder is committed to a public repo, so an
 *   unpublished post would become public on GitHub. Edit drafts in the live admin.
 * - Exits 0 on all errors (warnings only, never a hard failure).
 *
 * Access comes from your own Azure sign-in (`az login`); there is no password to store. With several
 * accounts signed in, set AZURE_SUBSCRIPTION_ID in .env.local to the one that owns the site.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { AzureCliCredential } from "@azure/identity";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, "..");

// Load .env.local (simple key=value parser, no extra dependency needed)
const envLocalPath = path.join(root, ".env.local");
if (fs.existsSync(envLocalPath)) {
  for (const line of fs.readFileSync(envLocalPath, "utf-8").split("\n")) {
    const m = line.match(/^([A-Z_][A-Z0-9_]*)=(.*)$/);
    if (m && !process.env[m[1]]) {
      process.env[m[1]] = m[2].replace(/^["']|["']$/g, "").trim();
    }
  }
}

const subscription = process.env.AZURE_SUBSCRIPTION_ID;
const token = await new AzureCliCredential(subscription ? { subscription } : undefined)
  .getToken("https://management.azure.com/.default")
  .catch(() => null);

// Never block dev startup
if (!token) {
  console.log("[pull-live] Not signed in to Azure — skipping. Run `az login` to auto-sync admin content.");
  process.exit(0);
}

const KUDU_BASE = "https://saurav-portfolio.scm.azurewebsites.net/api/vfs/data/content";
const CONTENT_DIRS = ["blog", "case-studies"];

/**
 * Admin-managed JSON to pull down, and how to identify a record inside each file.
 *   nest — property holding the record array, or null when the file IS the array
 *   key  — unique record identifier, or null when the file is a plain map
 *
 * The merge is ADDITIVE ONLY: records present on live but missing locally are
 * appended; existing local records are never overwritten or deleted.
 *
 * That asymmetry is deliberate. Live is ahead of the repo for admin-authored files
 * (talks, events) because the admin panel only ever writes to persistent storage.
 * But the repo is ahead of live for code-authored files (projects.json,
 * tech-radar.json) because sync-content.mjs never overwrites JSON that already
 * exists on Azure. A blanket "live wins" copy would fix the first case by silently
 * regressing the second.
 *
 * Deliberately excluded:
 *   - profile.json — code-managed; the bundle always overwrites it on Azure
 *     (see sync-content.mjs ALWAYS_OVERWRITE).
 *   - subscribers.json — newsletter PII, must never land in the repo.
 *   - cloud-icons.json, newsletters/, playground-templates/ — live-only runtime
 *     data, not tracked in the repo's content model.
 */
const MERGE_SPEC = {
  "talks.json":            { nest: null,      key: "id" },
  "events.json":           { nest: null,      key: "slug" },
  "events-overrides.json": { nest: null,      key: null },
  "projects.json":         { nest: null,      key: "id" },
  "certifications.json":   { nest: null,      key: "code" },
  "tech-radar.json":       { nest: "entries", key: "id" },
  "decisions.json":        { nest: "entries", key: "id" },
};

/** Strip a UTF-8 BOM — Kudu and Windows editors both emit them. */
const parseJson = (text) => JSON.parse(text.replace(/^\uFEFF/, ""));

const isDraftMdx = (mdx) =>
  /^status:\s*['"]?draft\b/m.test(mdx.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1] ?? "");

async function get(url) {
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token.token}` },
    signal: AbortSignal.timeout(20_000),
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res;
}

console.log("[pull-live] Checking live content...");
let downloaded = 0;
let deleted = 0;

// Fetch deletion manifest from live — admin-deleted files to remove locally
let liveDeleted = new Set();
try {
  const res = await get(`${KUDU_BASE}/deleted.json`);
  if (res) {
    const manifest = await res.json();
    if (Array.isArray(manifest)) liveDeleted = new Set(manifest);
  }
} catch {
  // No manifest or parse error — treat as empty
}

for (const dir of CONTENT_DIRS) {
  // Delete local files that admin deleted on live
  const localDir = path.join(root, "content", dir);
  if (fs.existsSync(localDir)) {
    for (const file of fs.readdirSync(localDir)) {
      if (!file.endsWith(".mdx")) continue;
      if (liveDeleted.has(`${dir}/${file}`)) {
        fs.unlinkSync(path.join(localDir, file));
        console.log(`[pull-live] ✕ deleted ${dir}/${file} (admin-deleted on live)`);
        deleted++;
      }
    }
  }

  // Fetch live listing
  let listing;
  try {
    const res = await get(`${KUDU_BASE}/${dir}/`);
    if (!res) continue;
    listing = await res.json();
  } catch (e) {
    console.warn(`[pull-live] ⚠ Could not list ${dir}/: ${e.message}`);
    continue;
  }

  const liveMdxNames = new Set(
    listing.map((f) => f.name).filter((name) => /^[\w-]+\.mdx$/.test(name))
  );

  // Download new / update changed files (skip admin-deleted ones)
  for (const name of liveMdxNames) {
    if (liveDeleted.has(`${dir}/${name}`)) continue;
    const localPath = path.join(root, "content", dir, name);

    try {
      const res = await get(`${KUDU_BASE}/${dir}/${name}`);
      if (!res) continue;
      const liveContent = await res.text();
      const localContent = fs.existsSync(localPath) ? fs.readFileSync(localPath, "utf-8") : null;
      if (localContent === liveContent) continue; // already in sync
      if (isDraftMdx(liveContent)) continue;
      fs.mkdirSync(path.dirname(localPath), { recursive: true });
      fs.writeFileSync(localPath, liveContent, "utf-8");
      const action = localContent ? "↺ updated" : "↓ new";
      console.log(`[pull-live] ${action} ${dir}/${name}`);
      downloaded++;
    } catch (e) {
      console.warn(`[pull-live] ⚠ Failed to download ${dir}/${name}: ${e.message}`);
    }
  }
}

// ---------------------------------------------------------------------------
// Admin-managed JSON — talks, events, projects, certifications, radar, ADRs.
// These are the files the admin panel writes to; without this pass, anything
// added via /admin stays invisible on localhost. Additive merge only — see
// MERGE_SPEC for why a straight overwrite would be wrong.
// ---------------------------------------------------------------------------
let jsonSynced = 0;

for (const [name, spec] of Object.entries(MERGE_SPEC)) {
  const localPath = path.join(root, "content", name);
  if (!fs.existsSync(localPath)) continue; // not tracked in the repo — nothing to merge into

  let live;
  try {
    const res = await get(`${KUDU_BASE}/${name}`);
    if (!res) continue; // 404 on live — nothing to pull
    live = parseJson(await res.text());
  } catch (e) {
    console.warn(`[pull-live] ⚠ Skipping ${name}: ${e.message}`);
    continue;
  }

  const rawLocal = fs.readFileSync(localPath, "utf-8");
  let local;
  try {
    local = parseJson(rawLocal);
  } catch (e) {
    console.warn(`[pull-live] ⚠ Local ${name} is not valid JSON (${e.message}) — skipping.`);
    continue;
  }

  const added = [];

  if (spec.key === null) {
    // Plain map keyed by slug (events-overrides.json)
    if (!live || typeof live !== "object" || Array.isArray(live)) {
      console.warn(`[pull-live] ⚠ Unexpected shape in ${name} — skipping.`);
      continue;
    }
    for (const [k, v] of Object.entries(live)) {
      if (Object.hasOwn(local, k) || v?.status === "draft") continue;
      local[k] = v;
      added.push(k);
    }
  } else {
    const liveList = spec.nest ? live?.[spec.nest] : live;
    const localList = spec.nest ? local?.[spec.nest] : local;
    if (!Array.isArray(liveList) || !Array.isArray(localList)) {
      console.warn(`[pull-live] ⚠ Unexpected shape in ${name} — skipping.`);
      continue;
    }
    const known = new Set(localList.map((r) => r?.[spec.key]));
    for (const rec of liveList) {
      if (!rec || known.has(rec[spec.key])) continue;
      if ([rec.status, rec.publishStatus].includes("draft")) continue;
      // Append: the loaders sort newest-first by reverse file order (lib/content.ts),
      // so a record added at the end surfaces at the top of the page.
      localList.push(rec);
      known.add(rec[spec.key]);
      added.push(rec.title || rec.name || rec[spec.key]);
    }
  }

  if (added.length === 0) continue;

  fs.writeFileSync(
    localPath,
    JSON.stringify(local, null, 2) + (rawLocal.endsWith("\n") ? "\n" : ""),
    "utf-8"
  );
  console.log(`[pull-live] + ${name} — added ${added.length}: ${added.join(", ")}`);
  jsonSynced += added.length;
}

const changes = downloaded + deleted + jsonSynced;
if (changes > 0) {
  console.log(`[pull-live] Synced ${changes} change(s) (${downloaded} downloaded, ${deleted} deleted, ${jsonSynced} record(s) added). Consider: git add content/ && git commit -m "chore: sync admin content"`);
} else {
  console.log("[pull-live] Already up to date.");
}
