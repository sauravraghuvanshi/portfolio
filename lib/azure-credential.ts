import {
  AzureCliCredential,
  getBearerTokenProvider,
  ManagedIdentityCredential,
  type TokenCredential,
} from "@azure/identity";

let credential: TokenCredential | undefined;
/** One per service. Each keeps its token until shortly before it expires. */
const tokens = new Map<string, () => Promise<string>>();

/**
 * Who the site is when it calls Azure: its own managed identity on App Service, and the developer's
 * Azure CLI login on a laptop. There is no key to store, leak or rotate.
 */
export function getAzureCredential(): TokenCredential {
  if (!credential) {
    // With several CLI accounts signed in, the subscription picks the one that owns the resources.
    const subscription = process.env.AZURE_SUBSCRIPTION_ID;
    credential = process.env.WEBSITE_SITE_NAME
      ? new ManagedIdentityCredential()
      : new AzureCliCredential(subscription ? { subscription } : undefined);
  }
  return credential;
}

/** An Authorization header for one Azure service, for example "https://ai.azure.com/.default". */
export async function azureAuth(scope: string): Promise<{ Authorization: string }> {
  const getToken = tokens.get(scope) ?? getBearerTokenProvider(getAzureCredential(), scope);
  tokens.set(scope, getToken);
  return { Authorization: `Bearer ${await getToken()}` };
}
