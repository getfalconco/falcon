import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { PATH_HEADER, signInPath } from "@/lib/auth/paths";
import { isOwner } from "@/lib/auth/owner";
import { currentUser } from "@/lib/auth/server";
import Shell from "../account/Shell";
import Unavailable from "../account/Unavailable";
import { AccountProvider } from "./SignOut";

/** Personal pages are made for each request and never kept, whatever a page below says about itself. */
export const dynamic = "force-dynamic";

/** Every page of the app needs an account. The middleware asks first; this asks the sign-in service itself. */
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await currentUser();
  if (user === "unknown")
    return (
      <Shell>
        <Unavailable />
      </Shell>
    );
  if (!user) redirect(signInPath(headers().get(PATH_HEADER)));
  return <AccountProvider email={user.email} owner={isOwner(user, process.env)}>{children}</AccountProvider>;
}
