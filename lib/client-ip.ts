/**
 * The visitor's address, for limits. App Service adds the address it really saw, with a port, after
 * whatever the caller put in X-Forwarded-For, so only the last value can be trusted.
 */
export function clientIp(headers: Headers): string {
  const last = headers.get("x-forwarded-for")?.split(",").at(-1)?.trim();
  if (!last) return "unknown";
  const v4 = last.match(/\d+\.\d+\.\d+\.\d+/);
  return v4 ? v4[0] : ipv6Network(last.replace(/^\[|\].*$/g, ""));
}

/** One IPv6 visitor usually owns a whole /64, so the address is cut to its first four groups. */
function ipv6Network(address: string): string {
  const [head, tail] = address.split("::").map((part) => part.split(":").filter(Boolean));
  const zeros = tail ? Array(Math.max(0, 8 - head.length - tail.length)).fill("0") : [];
  return [...head, ...zeros, ...(tail ?? [])].slice(0, 4).join(":").toLowerCase();
}
