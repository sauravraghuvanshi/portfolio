import sitemap from "@/app/sitemap";
import { auth } from "@/auth";
import { publicAddress } from "@/lib/health";
import { auditSite, saveAudit } from "@/lib/site-audit";

export const maxDuration = 300;

let running = false;

/** Opens every public page and saves what it finds, for the SEO page. */
export async function POST() {
  const session = await auth();
  if (!session?.user) return Response.json({ error: "Unauthorized" }, { status: 401 });
  if (running) return Response.json({ error: "A check is already running. It takes about 20 seconds." }, { status: 409 });

  running = true;
  try {
    const audit = await auditSite(publicAddress(), sitemap().map((page) => new URL(page.url).pathname));
    saveAudit(audit);
    return Response.json({ pages: audit.pages.length, clean: audit.clean, seconds: audit.seconds });
  } catch (err) {
    console.error("[site-audit]", err);
    return Response.json({ error: "The check stopped halfway. Try again in a minute." }, { status: 500 });
  } finally {
    running = false;
  }
}
