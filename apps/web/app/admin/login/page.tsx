import type { Metadata } from "next";
import { adminPaths } from "@/lib/admin/server";
import AuthSplitShell from "../../components/AuthSplitShell";
import { AdminLoginForm } from "../_components/AdminLoginForm";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Admin sign in · Falcon",
  robots: { index: false, follow: false },
};

export default function AdminLoginPage() {
  return (
    <AuthSplitShell>
      <AdminLoginForm home={adminPaths().home} />
    </AuthSplitShell>
  );
}
