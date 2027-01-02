import { ContainerClient } from "@azure/storage-blob";
import { getAzureCredential } from "./azure-credential";

/** The public container for pictures, for example https://account.blob.core.windows.net/blog-images */
export const CONTAINER_URL =
  process.env.NEXT_PUBLIC_AZURE_STORAGE_URL || "https://sauravportfoliomedia.blob.core.windows.net/blog-images";

let containerClient: ContainerClient | undefined;

/**
 * Upload a buffer to Azure Blob Storage.
 * @returns The direct public URL of the uploaded blob
 */
export async function uploadToBlob(
  blobPath: string,
  buffer: Buffer,
  contentType: string
): Promise<string> {
  containerClient ??= new ContainerClient(CONTAINER_URL, getAzureCredential());

  await containerClient.getBlockBlobClient(blobPath).uploadData(buffer, {
    blobHTTPHeaders: {
      blobContentType: contentType,
      blobCacheControl: "public, max-age=31536000, immutable",
    },
  });

  return `${CONTAINER_URL}/${blobPath}`;
}
