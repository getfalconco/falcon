"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { motion } from "framer-motion";
import { EASE } from "@meridian/ui";
import AuthSplitShell from "../components/AuthSplitShell";
import LoginForm from "../components/LoginForm";
import SignupForm from "../components/SignupForm";
import { isVerified } from "@/lib/auth";
import { isSupabaseConfigured, requireSupabase } from "@/lib/supabase";
import { FUNNEL_TEST_MODE } from "@/lib/funnel-test-mode";
import { memberDestination, needsWelcome } from "@/lib/onboarding";

/** /sign-in signs in (LoginForm); /sign-up creates the account (SignupForm). Both share the rest. */
export type AuthMode = "login" | "signup";

/**
 * The site header's mark, in the form column's top left corner. Absolutely
 * placed (same spot as the header logo) so it never moves the centred form.
 */
function LoginLogo() {
  return (
    <Link
      href="/"
      aria-label="Falcon home"
      className="absolute left-5 top-2 z-10 rounded sm:left-8 sm:top-3"
    >
      <span
        aria-hidden
        className="block h-8 w-8"
        style={{
          backgroundColor: "rgb(29, 27, 27)",
          WebkitMaskImage: "url(/brand/falcon-icon-on-light.png)",
          maskImage: "url(/brand/falcon-icon-on-light.png)",
          WebkitMaskSize: "contain",
          maskSize: "contain",
          WebkitMaskRepeat: "no-repeat",
          maskRepeat: "no-repeat",
          WebkitMaskPosition: "center",
          maskPosition: "center",
        }}
      />
    </Link>
  );
}

function LoginPageContent({ mode }: { mode: AuthMode }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const nextParam = searchParams.get("next");
  // A member with a saved session skips the form (sessions are not kept in funnel test mode).
  const [resuming, setResuming] = useState(() => isSupabaseConfigured && !FUNNEL_TEST_MODE);

  useEffect(() => {
    if (!resuming) return;
    let live = true;
    (async () => {
      try {
        const client = requireSupabase();
        const session = (await client.auth.getSession()).data.session;
        if (session && isVerified(session.user)) {
          const target = memberDestination(nextParam);
          const welcome = await needsWelcome(client);
          if (live) router.replace(welcome ? `/welcome?next=${encodeURIComponent(target)}` : target);
          return;
        }
      } catch {
        // No session to resume: show the form.
      }
      if (live) setResuming(false);
    })();
    return () => {
      live = false;
    };
  }, [nextParam, resuming, router]);

  async function handleSignedIn() {
    // Members land in the Workspace (or the member page in `next`);
    // a client side move keeps the session in memory in funnel test mode.
    const target = memberDestination(nextParam);
    // First sign-in: the welcome flow runs first and then goes on to `target`.
    if (await needsWelcome(isSupabaseConfigured ? requireSupabase() : null)) {
      router.push(`/welcome?next=${encodeURIComponent(target)}`);
      return;
    }
    router.push(target);
  }

  if (resuming) return <AuthSplitShell><LoginLogo /></AuthSplitShell>;

  return (
    <AuthSplitShell>
      {/* No AnimatePresence here: exit-gated swaps can wedge under StrictMode
          double-mounts in dev, leaving the login form stuck on screen. Enter
          fades are enough. */}
      <>
        <LoginLogo />
        <motion.div
          key="login"
          initial={false}
          animate={{ opacity: 1, x: 0 }}
          transition={{ duration: 0.35, ease: EASE }}
          className="flex h-full flex-col"
        >
          {mode === "signup" ? <SignupForm onSuccess={handleSignedIn} /> : <LoginForm onSuccess={handleSignedIn} />}
        </motion.div>
      </>
    </AuthSplitShell>
  );
}

export default function LoginPageClient({ mode = "login" }: { mode?: AuthMode }) {
  return (
    <Suspense fallback={<AuthSplitShell><LoginLogo /></AuthSplitShell>}>
      <LoginPageContent mode={mode} />
    </Suspense>
  );
}
