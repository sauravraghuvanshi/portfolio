import { redirect } from "next/navigation";
import { auth } from "@/auth";

/** Call first in every admin page. proxy.ts already turns strangers away; this holds if that is ever skipped. */
export async function requireAdmin(): Promise<void> {
  const session = await auth();
  if (!session?.user) redirect("/admin/login");
}
