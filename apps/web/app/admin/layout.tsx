import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Admin · Falcon",
  robots: { index: false, follow: false },
};

/**
 * The admin (admin.getfalcon.co; localhost:3000/admin under `next dev`).
 * middleware.ts routes the admin host here and answers 404 for these paths
 * on every other host; the panel layout checks the session again.
 */
export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return children;
}
