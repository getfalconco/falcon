import { notFound } from "next/navigation";
import { DATABASE_TABLES, isDatabaseTable } from "../../../app/_components/database/tables";
import { AdminDatabase } from "../../_components/AdminDatabase";

/** A Database table: admin.getfalcon.co/news, /vessels, ... (localhost:3000/admin/news under `next dev`). */
export default function AdminTablePage({ params }: { params: { table: string } }) {
  if (!isDatabaseTable(params.table)) notFound();
  return <AdminDatabase table={params.table} />;
}

export function generateMetadata({ params }: { params: { table: string } }) {
  const label = DATABASE_TABLES.find((t) => t.id === params.table)?.label;
  return { title: label ? `${label} · Admin · Falcon` : "Admin · Falcon" };
}
