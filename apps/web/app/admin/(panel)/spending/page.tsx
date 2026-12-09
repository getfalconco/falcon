import { AdminSpending } from "../../_components/AdminSpending";

export const metadata = { title: "Spending · Admin · Falcon" };

/** Spending: admin.getfalcon.co/spending (localhost:3000/admin/spending under `next dev`). */
export default function AdminSpendingPage() {
  return <AdminSpending />;
}
