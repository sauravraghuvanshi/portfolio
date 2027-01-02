const things = ((globalThis as { sharedThings?: Map<string, unknown> }).sharedThings ??= new Map<string, unknown>());

/**
 * One copy of something for the whole server. Next.js loads pages and API routes separately, each with its own
 * copy of every module, so a page never sees what a route keeps in a plain variable.
 */
export function shared<T>(name: string, create: () => T): T {
  if (!things.has(name)) things.set(name, create());
  return things.get(name) as T;
}
