import type { Metadata } from "next";
import Shell from "./Shell";

/** The pages for signing in, at /sign-in, /sign-up and so on of the app host (lib/auth/paths.ts). */
export const metadata: Metadata = {
  title: "Falcon",
  robots: { index: false, follow: false },
};

/** Made for each request: Netlify keeps a page that is not for as long as it can. */
export const dynamic = "force-dynamic";

export default Shell;
