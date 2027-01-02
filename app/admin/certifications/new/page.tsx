import CertificationEditor from "@/components/admin/CertificationEditor";
import { requireAdmin } from "@/lib/require-admin";

export default async function NewCertificationPage() {
  await requireAdmin();
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold text-white">Add New Certification</h1>
      <CertificationEditor mode="create" />
    </div>
  );
}
