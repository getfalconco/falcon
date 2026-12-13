"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { useRouter, useSearchParams } from "next/navigation";
import { motion } from "framer-motion";
import { EASE } from "@meridian/ui";
import AuthSplitShell, { type AuthCelebration } from "../components/AuthSplitShell";
import LoginForm from "../components/LoginForm";
import SignupForm from "../components/SignupForm";
import { isVerified } from "@/lib/auth";
import { isSupabaseConfigured, requireSupabase } from "@/lib/supabase";
import { FUNNEL_TEST_MODE } from "@/lib/funnel-test-mode";
import { memberDestination } from "@/lib/onboarding";

// Loaded only after a sign-up (it carries every country flag).
const OnboardingSteps = dynamic(() => import("../components/OnboardingSteps"), { ssr: false });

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
  // Local preview of the post sign-up welcome: /sign-up?celebrate=Kuzey (an
  // empty value previews the no-name version). Never honoured in production.
  const previewName =
    process.env.NODE_ENV !== "production" && mode === "signup" ? searchParams.get("celebrate") : null;
  // /sign-up?onboarding=restart (Shift+R in the app): a signed-in member plays
  // the welcome and the location step again (the saved country stays until
  // Continue overwrites it). Without a session it is the normal page.
  const restart = mode === "signup" && previewName === null && searchParams.get("onboarding") === "restart";
  // A member with a saved session skips the form (sessions are not kept in funnel test mode).
  const [resuming, setResuming] = useState(
    () => isSupabaseConfigured && previewName === null && (!FUNNEL_TEST_MODE || restart),
  );
  const [celebration, setCelebration] = useState<AuthCelebration | null>(null);
  const [onboarding, setOnboarding] = useState(false);
  const [savedCountry, setSavedCountry] = useState<string | null>(null);
  const previewStarted = useRef(false);

  useEffect(() => {
    if (!resuming) return;
    let live = true;
    (async () => {
      try {
        const client = requireSupabase();
        const session = (await client.auth.getSession()).data.session;
        if (session && isVerified(session.user)) {
          if (!live) return;
          if (restart) {
            const meta = (session.user.user_metadata ?? {}) as Record<string, unknown>;
            const fullName = typeof meta.full_name === "string" ? meta.full_name : typeof meta.name === "string" ? meta.name : "";
            if (typeof meta.country === "string" && /^[A-Z]{2}$/.test(meta.country)) setSavedCountry(meta.country);
            setResuming(false);
            handleSignedUp(fullName.trim().split(/\s+/)[0] ?? "");
          } else {
            router.replace(memberDestination(nextParam));
          }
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
    // handleSignedUp only sets state and prefetches.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nextParam, resuming, restart, router]);

  function handleSignedIn() {
    // Members land in the Workspace (or the member page in `next`);
    // a client side move keeps the session in memory in funnel test mode.
    router.push(memberDestination(nextParam));
  }

  /** A new account: play the welcome (AuthSplitShell), then the onboarding steps. Sign-in never gets here. */
  function handleSignedUp(firstName: string) {
    router.prefetch(memberDestination(nextParam));
    void import("../components/OnboardingSteps");
    setCelebration({
      firstName: firstName.slice(0, 60) || null,
      onDone: () => setOnboarding(true),
    });
  }

  useEffect(() => {
    if (previewName === null || resuming || previewStarted.current) return;
    previewStarted.current = true;
    // A beat first, so the preview starts from the page as a new member sees it.
    const timer = window.setTimeout(() => handleSignedUp(previewName), 900);
    return () => {
      window.clearTimeout(timer);
      previewStarted.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewName, resuming]);

  if (resuming) return <AuthSplitShell><LoginLogo /></AuthSplitShell>;

  if (onboarding) {
    return (
      <OnboardingSteps
        preview={previewName !== null}
        initialCountry={savedCountry}
        onFinish={() => router.replace(memberDestination(nextParam))}
      />
    );
  }

  return (
    <AuthSplitShell celebration={celebration}>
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
          {mode === "signup" ? <SignupForm onSuccess={handleSignedUp} /> : <LoginForm onSuccess={handleSignedIn} />}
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
