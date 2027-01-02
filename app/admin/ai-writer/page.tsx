import AIWriter from "@/components/admin/AIWriter";
import { requireAdmin } from "@/lib/require-admin";

export default async function AIWriterPage() {
  await requireAdmin();
  return <AIWriter />;
}
