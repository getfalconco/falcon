import type { Metadata } from "next";
import Shell from "./Shell";

/** The pages for signing in, at /sign-in, /sign-up and so on of the app host (lib/auth/paths.ts). */
/** Also what a chat shows under a link that somebody was invited with: the site's own words are about another Falcon. */
const description = "A test version, by invitation, with virtual money.";
export const metadata: Metadata = {
  title: "Falcon",
  description,
  openGraph: { title: "Falcon", description, type: "website" },
  twitter: { card: "summary", title: "Falcon", description },
  robots: { index: false, follow: false },
};

/** Made for each request: Netlify keeps a page that is not for as long as it can. */
export const dynamic = "force-dynamic";

export default Shell;
