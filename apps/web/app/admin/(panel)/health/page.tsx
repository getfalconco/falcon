import { AdminHealth } from "../../_components/AdminHealth";

export const metadata = { title: "System Health · Admin · Falcon" };

/** System Health: admin.getfalcon.co/health (localhost:3000/admin/health under `next dev`). */
export default function AdminHealthPage() {
  return <AdminHealth />;
}
