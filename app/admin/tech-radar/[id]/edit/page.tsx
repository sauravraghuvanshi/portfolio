import { notFound } from "next/navigation";
import { getTechRadar } from "@/lib/content";
import RadarEntryEditor from "@/components/admin/RadarEntryEditor";
import { requireAdmin } from "@/lib/require-admin";

interface PageProps {
  params: Promise<{ id: string }>;
}

export default async function EditRadarEntryPage({ params }: PageProps) {
  await requireAdmin();
  const { id } = await params;
  const entry = getTechRadar(true)?.entries.find((e) => e.id === id);
  if (!entry) notFound();

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold text-white">Edit: {entry.name}</h1>
      <RadarEntryEditor mode="edit" initialData={entry} />
    </div>
  );
}
