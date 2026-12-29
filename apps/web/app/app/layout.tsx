import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { isLetIn } from "@/lib/auth/access";
import { agreementOf } from "@/lib/auth/agreement";
import { PATH_HEADER, hostOf, signInPath, siteUrl } from "@/lib/auth/paths";
import { isOwner } from "@/lib/auth/owner";
import { accountUser } from "@/lib/auth/server";
import Agree from "../account/Agree";
import NotOpen from "../account/NotOpen";
import Shell from "../account/Shell";
import Unavailable from "../account/Unavailable";
import { AccountProvider } from "./SignOut";
import Usage from "./usage/Usage";

/** Personal pages are made for each request and never kept, whatever a page below says about itself. */
export const dynamic = "force-dynamic";

/** How long after its first agreement an account is new: another device then shows the first visit's screens too (Welcome.tsx). */
const NEW = 7 * 24 * 60 * 60 * 1000;

/** Every page of the app needs an account that is let in (lib/auth/access.ts) and has agreed to the terms (lib/terms.ts). The middleware asks first; this asks the sign-in service itself. */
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
  const { agreed, since } = await agreementOf(user.id);
  const host = hostOf(headers());
  if (!agreed)
    return (
      <Shell>
        <Agree again={since !== null} termsHref={siteUrl(host, "/terms")} privacyHref={siteUrl(host, "/privacy")} />
      </Shell>
    );
  return (
    <AccountProvider email={user.email} owner={isOwner(user, process.env)} isNew={since !== null && Date.now() - since.getTime() < NEW}>
      {children}
      <Usage />
    </AccountProvider>
  );
}
