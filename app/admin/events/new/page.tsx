import EventEditor from "@/components/admin/EventEditor";
import { requireAdmin } from "@/lib/require-admin";

export default async function NewEventPage() {
  await requireAdmin();
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold text-white">Create New Event</h1>
      <EventEditor mode="create" />
    </div>
  );
}
