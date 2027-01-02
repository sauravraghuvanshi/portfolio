import TalkEditor from "@/components/admin/TalkEditor";
import { requireAdmin } from "@/lib/require-admin";

export default async function NewTalkPage() {
  await requireAdmin();
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold text-white">Create New Talk</h1>
      <TalkEditor mode="create" />
    </div>
  );
}
