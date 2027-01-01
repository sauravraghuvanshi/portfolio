/**
 * image-generator.ts
 *
 * Generates images via Azure OpenAI (gpt-image-2 / gpt-image-1 / dall-e-3) and uploads
 * them to Azure Blob Storage for AI Writer drafts.
 *
 * The image model is deployed on a SEPARATE Azure OpenAI resource from the chat model:
 *   - AZURE_OPENAI_IMAGE_ENDPOINT  → image resource endpoint
 *   - AZURE_OPENAI_IMAGE_API_KEY   → image resource API key
 *   - AZURE_OPENAI_IMAGE_DEPLOYMENT → deployment name (default: gpt-image-2-1)
 *
 * Falls back to AZURE_OPENAI_ENDPOINT / AZURE_OPENAI_API_KEY if the image-specific
 * vars are not set (backwards compat for single-resource setups).
 */

import { uploadToBlob } from "@/lib/azure-storage";

const isDev = process.env.NODE_ENV === "development";
const log = isDev ? console.log : () => {};

const IMAGE_API_VERSION = "2025-04-01-preview";

export interface GeneratedImage {
  url: string;       // Azure Blob Storage public URL
  prompt: string;    // Original DALL-E prompt
  revisedPrompt?: string;
}

/**
 * Generate a single image via Azure OpenAI and upload to Blob Storage.
 * Returns null on failure (caller decides how to handle gracefully).
 */
export async function generateAndUploadImage(
  prompt: string,
  blobPath: string
): Promise<GeneratedImage | null> {
  // Image-specific env vars take priority; fall back to the main chat resource
  const endpoint = (
    process.env.AZURE_OPENAI_IMAGE_ENDPOINT || process.env.AZURE_OPENAI_ENDPOINT
  )?.replace(/\/+$/, "");
  const apiKey =
    process.env.AZURE_OPENAI_IMAGE_API_KEY || process.env.AZURE_OPENAI_API_KEY;
  const deployment =
    process.env.AZURE_OPENAI_IMAGE_DEPLOYMENT || "gpt-image-2-1";

  if (!endpoint || !apiKey) {
    console.warn(
      "[image-generator] Missing image endpoint/key. Set AZURE_OPENAI_IMAGE_ENDPOINT + AZURE_OPENAI_IMAGE_API_KEY"
    );
    return null;
  }

  const url = `${endpoint}/openai/deployments/${deployment}/images/generations?api-version=${IMAGE_API_VERSION}`;
  log(`[image-generator] Generating: ${prompt.slice(0, 80)}...`);
  log(`[image-generator] Endpoint: ${endpoint}, Deployment: ${deployment}`);

  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "api-key": apiKey,
      },
      body: JSON.stringify({
        prompt,
        n: 1,
        size: "1792x1024",
        quality: "high",
        output_format: "png",
      }),
      signal: AbortSignal.timeout(300_000), // 5 min — gpt-image-2 is slow
    });

    if (!res.ok) {
      const err = await res.text();
      console.error("[image-generator] API error:", res.status, err);
      return null;
    }

    const data = await res.json();
    const imageData = data?.data?.[0];
    if (!imageData) {
      console.error("[image-generator] No image data in response");
      return null;
    }

    // gpt-image-2 / gpt-image-1 return base64; DALL-E 3 returns a URL
    if (imageData.b64_json) {
      log(`[image-generator] Got base64 image, uploading to blob: ${blobPath}`);
      const buffer = Buffer.from(imageData.b64_json, "base64");
      const publicUrl = await uploadToBlob(blobPath, buffer, "image/png");
      log(`[image-generator] Uploaded: ${publicUrl}`);
      return { url: publicUrl, prompt, revisedPrompt: imageData.revised_prompt };
    }

    if (imageData.url) {
      log(`[image-generator] Got URL, downloading and re-uploading to blob: ${blobPath}`);
      const imgRes = await fetch(imageData.url, { signal: AbortSignal.timeout(30_000) });
      if (!imgRes.ok) return null;
      const arrayBuffer = await imgRes.arrayBuffer();
      const buffer = Buffer.from(arrayBuffer);
      const publicUrl = await uploadToBlob(blobPath, buffer, "image/png");
      log(`[image-generator] Uploaded: ${publicUrl}`);
      return { url: publicUrl, prompt, revisedPrompt: imageData.revised_prompt };
    }

    console.error("[image-generator] Response has neither b64_json nor url");
    return null;
  } catch (err) {
    console.error("[image-generator] Failed:", err);
    return null;
  }
}
