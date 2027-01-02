import { statfsSync } from "node:fs";
import { ContainerClient } from "@azure/storage-blob";
import { getFoundryHeaders } from "./ai/foundry-agent";
import { getPortfolioDocuments } from "./ai/rag-pipeline";
import { WRITER_MODEL } from "./ai/writer";
import { ago } from "./admin-format";
import { azureAuth, getAzureCredential } from "./azure-credential";
import { askInsights, measure } from "./azure-monitor";
import { CONTAINER_URL } from "./azure-storage";
import { contentDir } from "./content-dir";
import { readData, writeData } from "./data-file";

/** Tries every part of the site the way the site uses it. None of these checks costs anything. */

export interface Check {
  name: string;
  /** What visitors or the owner notice when it fails. */
  matters: string;
  ok: boolean;
  detail: string;
  ms: number;
  /** What can be pressed to repair it. */
  repair?: "index";
}

/** The address visitors use. On a laptop, this same server. */
export const publicAddress = (): string =>
  process.env.WEBSITE_HOSTNAME ? `https://${process.env.WEBSITE_HOSTNAME}` : `http://localhost:${process.env.PORT ?? 3000}`;

class Repairable extends Error {
  repair = "index" as const;
}

async function ask(url: string, init: RequestInit = {}): Promise<Response> {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(20_000) });
  } catch (err) {
    throw new Error(err instanceof Error && err.name === "TimeoutError" ? "No answer within 20 seconds" : "Can't be reached");
  }
}

const project = () => process.env.AZURE_FOUNDRY_PROJECT_ENDPOINT?.replace(/\/$/, "");

async function foundry<T>(path: string, version: string): Promise<T> {
  if (!project()) throw new Error("AZURE_FOUNDRY_PROJECT_ENDPOINT is not set");
  const res = await ask(`${project()}/${path}?api-version=${version}`, { headers: await getFoundryHeaders() });
  if (!res.ok) throw new Error(`Azure AI Foundry answered with an error (${res.status})`);
  return res.json();
}

interface Agent {
  versions: { latest: { definition: { model: string; tools: { type: string; vector_store_ids?: string[] }[] } } };
}

/** The deployment the chatbot and the advisor use. It is set in Azure, not in the code. */
export const getChatbotAgent = () =>
  measure("agent", 1, async () => {
    const { definition } = (await foundry<Agent>(`agents/${process.env.AZURE_FOUNDRY_AGENT_NAME}`, "2025-11-15-preview")).versions.latest;
    return { model: definition.model, index: definition.tools.find((t) => t.type === "file_search")?.vector_store_ids?.[0] };
  });

const CHECKS: { name: string; matters: string; run: () => Promise<string> }[] = [
  {
    name: "Website",
    matters: "Nobody can open the site.",
    async run() {
      const res = await ask(publicAddress(), { headers: { "User-Agent": "portfolio-health" } });
      if (res.status !== 200) throw new Error(`The home page answers ${res.status}`);
      return "Opens for visitors";
    },
  },
  {
    name: "Chatbot",
    matters: "Visitors who ask something get an error, or old facts.",
    async run() {
      const { value: agent, error } = await getChatbotAgent();
      if (!agent) throw new Error(error);
      if (!agent.index) throw new Repairable("It has no documents to look things up in");
      const index = await foundry<{ status: string; created_at: number; file_counts: { completed: number } }>(
        `openai/vector_stores/${agent.index}`,
        "2025-05-15-preview"
      );
      const expected = getPortfolioDocuments().length;
      const known = index.file_counts.completed;
      if (index.status !== "completed" || known !== expected) throw new Repairable(`It knows ${known} of ${expected} documents`);
      return `${agent.model} knows all ${known} documents, updated ${ago(index.created_at * 1000)}`;
    },
  },
  {
    name: "AI Writer",
    matters: "You can't write or improve articles with it.",
    async run() {
      const { value } = await foundry<{ value: { name: string }[] }>("deployments", "v1");
      if (!value.some((d) => d.name === WRITER_MODEL)) throw new Error(`${WRITER_MODEL} is not set up in Azure`);
      return `${WRITER_MODEL} is ready`;
    },
  },
  {
    name: "Picture generator",
    matters: "New articles get no cover picture.",
    async run() {
      const endpoint = process.env.AZURE_OPENAI_IMAGE_ENDPOINT?.replace(/\/+$/, "");
      const model = process.env.AZURE_OPENAI_IMAGE_DEPLOYMENT || "gpt-image-2-1";
      if (!endpoint) throw new Error("AZURE_OPENAI_IMAGE_ENDPOINT is not set");
      const res = await ask(`${endpoint}/openai/deployments/${model}/images/generations?api-version=2025-04-01-preview`, {
        method: "POST",
        headers: { ...(await azureAuth("https://cognitiveservices.azure.com/.default")), "Content-Type": "application/json" },
        // Without a text there is nothing to draw and nothing to pay. Complaining about that proves it is there.
        body: "{}",
      });
      if (res.status === 429) return `${model} is there, but busy`;
      if (res.status !== 400 || !(await res.text()).includes("prompt")) throw new Error(`${model} answers ${res.status}`);
      return `${model} is ready`;
    },
  },
  {
    name: "Picture storage",
    matters: "Pictures in articles can't be added.",
    async run() {
      let count = 0;
      let bytes = 0;
      for await (const blob of new ContainerClient(CONTAINER_URL, getAzureCredential()).listBlobsFlat()) {
        count += 1;
        bytes += blob.properties.contentLength ?? 0;
      }
      return `${count} pictures, ${Math.round(bytes / 1_000_000)} MB`;
    },
  },
  {
    name: "Saved content",
    matters: "Changes in the admin panel are lost.",
    async run() {
      const at = new Date().toISOString();
      writeData("health", { at });
      if (readData("health", { at: "" }).at !== at) throw new Error("What is written can't be read again");
      const { bavail, bsize } = statfsSync(contentDir);
      return `Can be read and written, ${Math.round((bavail * bsize) / 1_000_000_000)} GB free`;
    },
  },
  {
    name: "Visitor statistics",
    matters: "Places, load times and browser errors are missing.",
    async run() {
      const [{ lastSeen }] = await askInsights<{ lastSeen: string | null }>("pageViews | summarize lastSeen = max(timestamp)", 30);
      if (!lastSeen) throw new Error("No visit reported in 30 days");
      return `Last visit reported ${ago(lastSeen)}`;
    },
  },
];

/** Kept for a few seconds only, so that looking again really checks again. */
export const getHealth = () =>
  measure("health", 0.2, () =>
    Promise.all(
      CHECKS.map(async ({ name, matters, run }): Promise<Check> => {
        const started = Date.now();
        const result = await run().then(
          (detail) => ({ ok: true, detail }),
          (err: unknown) => ({
            ok: false,
            detail: err instanceof Error ? err.message : String(err),
            repair: err instanceof Repairable ? err.repair : undefined,
          })
        );
        return { name, matters, ...result, ms: Date.now() - started };
      })
    )
  );
