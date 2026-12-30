import { accountUser } from "@/lib/auth/server";
import NotOpen from "../NotOpen";

/** Shown by the middleware (lib/auth/session.ts), under the address that was asked for. */
export default async function NotOpenPage() {
  const user = await accountUser();
  return <NotOpen email={user && user !== "unknown" ? user.email : null} />;
}
