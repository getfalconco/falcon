import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { GeistSans } from "geist/font/sans";
import { Suspense } from "react";
import { isLetIn } from "@/lib/auth/access";
import { agreementOf } from "@/lib/auth/agreement";
import { PATH_HEADER, hostOf, signInPath, siteUrl } from "@/lib/auth/paths";
import { isOwner } from "@/lib/auth/owner";
import { maySeePrices } from "@/lib/auth/price-views";
import { accountUser, serverClient } from "@/lib/auth/server";
import { emailsOff } from "@/lib/emails/settings";
import Agree from "../account/Agree";
import NotOpen from "../account/NotOpen";
import Shell from "../account/Shell";
import Unavailable from "../account/Unavailable";
import Frame from "./Frame";
import Going from "./Going";
import Rail from "./Rail";
import Shapes from "./Shapes";
import { AccountProvider } from "./SignOut";
import TopBar from "./TopBar";
import Welcome from "./Welcome";
import { decisionsAreFor } from "./decisions/my-decisions";
import Usage from "./usage/Usage";

/** Personal pages are made for each request and never kept, whatever a page below says about itself. */
export const dynamic = "force-dynamic";

/** How long after its first agreement an account is new: another device then shows the first visit's screens too (Welcome.tsx). */
const NEW = 7 * 24 * 60 * 60 * 1000;

/** Around every page: the frame, the rail and the top bar, which stay while the pages change. Every page of the app needs an account that is let in (lib/auth/access.ts) and has agreed to the terms (lib/terms.ts). The middleware asks first; this asks the sign-in service itself. */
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
  const [{ agreed, since }, decisions, off] = await Promise.all([agreementOf(user.id), decisionsAreFor(user), emailsOff(serverClient(), user.id)]);
  const host = hostOf(headers());
  if (!agreed)
    return (
      <Shell>
        <Agree again={since !== null} termsHref={siteUrl(host, "/terms")} privacyHref={siteUrl(host, "/privacy")} />
      </Shell>
    );
  const owner = isOwner(user, process.env);
  // The page says so itself, but by then its shapes are on their way, and with them that all is well.
  const prices = maySeePrices(user, process.env);
  const path = headers().get(PATH_HEADER) ?? "";
  if ((!owner && /^\/data(\/|\?|$)/.test(path)) || (!prices && /^\/(decisions|projection)(\/|\?|$)/.test(path))) notFound();
  return (
    <AccountProvider email={user.email} owner={owner} prices={prices} decisions={decisions} emailsOff={off} isNew={since !== null && Date.now() - since.getTime() < NEW}>
      <Frame className={GeistSans.className}>
        <Going
          rail={<Rail />}
          topBar={
            <>
              <TopBar />
              <Welcome />
            </>
          }
        >
          {/* Not a loading.tsx: that one is new with every page, and React then holds the page back for up to half a second so that it does not flicker. */}
          <Suspense fallback={<Shapes />}>{children}</Suspense>
        </Going>
      </Frame>
      <Usage />
    </AccountProvider>
  );
}
