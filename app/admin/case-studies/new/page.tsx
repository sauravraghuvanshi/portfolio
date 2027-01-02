import CaseStudyEditor from "@/components/admin/CaseStudyEditor";
import { requireAdmin } from "@/lib/require-admin";

export default async function NewCaseStudyPage() {
  await requireAdmin();
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold text-white">Create New Case Study</h1>
      <CaseStudyEditor mode="create" />
    </div>
  );
}
