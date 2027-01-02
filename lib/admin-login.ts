import { clientIp } from "./client-ip";
import { checkRateLimit, clearRateLimit } from "./rate-limit";
import { recordSignIn } from "./sign-in-log";

const hash = async (text: string) =>
  Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))).toString("hex");

/**
 * Check a sign-in. Five tries per address every 15 minutes, counted per address and not per user name,
 * so a stranger's wrong guesses can't lock the owner out.
 */
export async function checkLogin(
  credentials: Partial<Record<"username" | "password", unknown>>,
  headers: Headers
): Promise<"ok" | "wrong" | "locked"> {
  const { ADMIN_USERNAME, ADMIN_PASSWORD } = process.env;
  const { username, password } = credentials;
  // Without this, a missing setting would match a missing field and let anyone in.
  if (!ADMIN_USERNAME || !ADMIN_PASSWORD) {
    console.error("[auth] ADMIN_USERNAME or ADMIN_PASSWORD is not set, so nobody can sign in");
    return "wrong";
  }

  const address = clientIp(headers);
  if (!checkRateLimit(`login:${address}`, { limit: 5, windowSeconds: 900 }).allowed) return "locked";

  // Comparing hashes takes the same time however much of the guess is right.
  const [givenName, givenPassword, name, secret] = await Promise.all(
    [String(username), String(password), ADMIN_USERNAME, ADMIN_PASSWORD].map(hash)
  );
  if (givenName !== name || givenPassword !== secret) {
    console.warn(`[auth] Wrong user name or password from ${address}`);
    recordSignIn(false, address);
    return "wrong";
  }
  clearRateLimit(`login:${address}`);
  console.info(`[auth] Signed in from ${address}`);
  recordSignIn(true, address);
  return "ok";
}

/** Stored in each session and compared on every request, so changing the password ends every session. */
export const sessionKey = (): Promise<string> =>
  hash(`${process.env.AUTH_SECRET}:${process.env.ADMIN_USERNAME}:${process.env.ADMIN_PASSWORD}`);
