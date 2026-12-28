import type { Metadata } from "next";
import Shell from "./Shell";

/** The pages for signing in, at /sign-in, /sign-up and so on of the app host (lib/auth/paths.ts). */
export const metadata: Metadata = {
  title: "Falcon",
  robots: { index: false, follow: false },
};

export default Shell;
