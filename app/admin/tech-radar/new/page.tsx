import RadarEntryEditor from "@/components/admin/RadarEntryEditor";
import { requireAdmin } from "@/lib/require-admin";

export default async function NewRadarEntryPage() {
  await requireAdmin();
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold text-white">New Radar Entry</h1>
      <RadarEntryEditor mode="create" />
    </div>
  );
}
