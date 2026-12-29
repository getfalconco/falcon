import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { isLetIn } from "@/lib/auth/access";
import { PATH_HEADER, signInPath } from "@/lib/auth/paths";
import { isOwner } from "@/lib/auth/owner";
import { accountUser } from "@/lib/auth/server";
import NotOpen from "../account/NotOpen";
import Shell from "../account/Shell";
import Unavailable from "../account/Unavailable";
import { AccountProvider } from "./SignOut";
import Usage from "./usage/Usage";

/** Personal pages are made for each request and never kept, whatever a page below says about itself. */
export const dynamic = "force-dynamic";

/** Every page of the app needs an account that is let in (lib/auth/access.ts). The middleware asks first; this asks the sign-in service itself. */
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await accountUser();
  if (user === "unknown")
    return (
      <Shell>
        <Unavailable />
      </Shell>
    );
  if (!user) redirect(signInPath(headers().get(PATH_HEADER)));
  if (!isLetIn(user, process.env))
    return (
      <Shell>
        <NotOpen email={user.email} />
      </Shell>
    );
  return (
    <AccountProvider email={user.email} owner={isOwner(user, process.env)}>
      {children}
      <Usage />
    </AccountProvider>
  );
}
