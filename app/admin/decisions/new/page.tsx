import ADREditor from "@/components/admin/ADREditor";
import { requireAdmin } from "@/lib/require-admin";

export default async function NewDecisionPage() {
  await requireAdmin();
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold text-white">New Architecture Decision</h1>
      <ADREditor mode="create" />
    </div>
  );
}
