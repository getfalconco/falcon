"use client";

import { Suspense, useEffect, useState } from "react";
import type { FormEvent } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { motion } from "framer-motion";
import { Loader2 } from "lucide-react";
import { EASE } from "@meridian/ui";
import AuthSplitShell from "../components/AuthSplitShell";
import GetStartedButton from "../components/GetStartedButton";
import LoginForm from "../components/LoginForm";
import SignupForm from "../components/SignupForm";
import WaitlistView from "../components/WaitlistView";
import {
  hasSavedName,
  isApproved,
  ownSessionFor,
  readWaitlistEmail as readStoredWaitlistEmail,
  readWaitlistFlag,
  saveWaitlistName,
  setWaitlistEmail as storeWaitlistEmail,
  setWaitlistFlag,
} from "@/lib/auth";
import { isSupabaseConfigured, requireSupabase } from "@/lib/supabase";
import { FUNNEL_TEST_MODE } from "@/lib/funnel-test-mode";
import { memberDestination, needsWelcome } from "@/lib/onboarding";

type WaitlistStep = "login" | "name" | "waitlist";

/** /sign-in signs in (LoginForm); /sign-up creates the account (SignupForm). Both share the rest. */
export type AuthMode = "login" | "signup";

const inputClass =
  "w-full rounded-lg border border-black/10 bg-transparent px-4 py-3 text-sm text-[#1d1b1b] outline-none transition placeholder:text-[#9a9a9a] focus:border-black/30";

/**
 * The name step runs only when the saved ticket (read with the member's own
 * session at sign-in, never looked up by email) has no name, and while that
 * session still exists: saving the name needs it. Without one the member goes
 * straight to the waitlist screen.
 */
async function needsNameStep(email: string): Promise<boolean> {
  if (hasSavedName(email) || !isSupabaseConfigured) return false;
  return (await ownSessionFor(requireSupabase(), email)) !== null;
}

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

/** Asked once right after account creation, before the waitlist screen. */
function NameCaptureView({ email, onDone }: { email: string; onDone: () => void }) {
  const [name, setName] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim() || loading) return;
    setLoading(true);
    setError(null);
    try {
      // Saved with the member's own session, which the sign-in kept for this
      // step; it signs them out afterwards (lib/auth saveWaitlistName).
      await saveWaitlistName(requireSupabase(), email, name.trim());
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-1 flex-col items-center justify-center px-8">
        <div className="w-full max-w-[420px]">
          <header className="text-center">
            <h1 className="font-serif text-[2rem] font-normal leading-[1.25] tracking-[0.01em] text-[#1d1b1b]">
              What should we call you?
            </h1>
            <p className="mt-3 text-sm text-[#767676]">
              We&apos;ll put it on your ticket.
            </p>
          </header>

          <form className="mt-8" onSubmit={handleSubmit}>
            <input
              autoFocus
              id="waitlist-name"
              name="name"
              autoComplete="name"
              placeholder="Enter your name"
              aria-label="Your name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className={inputClass}
            />

            {error ? <p className="mt-3 text-center text-xs text-red-600">{error}</p> : null}

            <GetStartedButton
              type="submit"
              disabled={!name.trim() || loading}
              className="mt-3 h-11 w-full pl-4 pr-3.5"
              showArrow={false}
              label={
                <>
                  {loading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
                  Continue
                </>
              }
            />
          </form>
        </div>
      </div>
    </div>
  );
}

function LoginPageContent({ mode }: { mode: AuthMode }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const nextParam = searchParams.get("next");
  const [step, setStep] = useState<WaitlistStep>("login");
  const [waitlistEmail, setWaitlistEmail] = useState<string | undefined>(undefined);
  // A member with a saved session skips the form (sessions are not kept in funnel test mode).
  const [resuming, setResuming] = useState(() => isSupabaseConfigured && !FUNNEL_TEST_MODE);

  useEffect(() => {
    if (!resuming) return;
    let live = true;
    (async () => {
      try {
        const client = requireSupabase();
        const session = (await client.auth.getSession()).data.session;
        if (session && isApproved(session.user)) {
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

  useEffect(() => {
    // A deep-link target (e.g. /app) means the visitor is trying to sign in,
    // not to check waitlist status — never let a stale flag pre-empt the form.
    if (nextParam) {
      setWaitlistFlag(false);
      setStep("login");
      return;
    }
    // Funnel test mode: every visit starts at the login form.
    if (FUNNEL_TEST_MODE || !readWaitlistFlag()) return;

    const stored = readStoredWaitlistEmail() ?? undefined;
    if (stored) setWaitlistEmail(stored);

    let stale = false;
    (async () => {
      // Ask for the name first if the account doesn't have one yet.
      const next: WaitlistStep =
        stored && (await needsNameStep(stored)) ? "name" : "waitlist";
      if (!stale) setStep(next);
    })();
    return () => {
      stale = true;
    };
  }, [nextParam]);

  function handleWaitlist(email?: string) {
    const effective =
      email ?? waitlistEmail ?? readStoredWaitlistEmail() ?? undefined;
    if (effective) {
      setWaitlistEmail(effective);
      storeWaitlistEmail(effective);
    }
    if (!effective) {
      setStep("waitlist");
      return;
    }
    void (async () => {
      setStep((await needsNameStep(effective)) ? "name" : "waitlist");
    })();
  }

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

  function backToLogin() {
    setWaitlistFlag(false);
    setStep("login");
  }

  if (resuming) return <AuthSplitShell><LoginLogo /></AuthSplitShell>;

  // The waitlist screen owns the whole viewport: it plays the choreographed
  // reveal (panel expand → headline → ticket → navbar) over the shader panel.
  if (step === "waitlist") {
    return <WaitlistView email={waitlistEmail} onBack={backToLogin} />;
  }

  return (
    <AuthSplitShell>
      {/* No AnimatePresence here: exit-gated swaps can wedge under StrictMode
          double-mounts in dev, leaving the login form stuck on screen. Enter
          fades are enough. */}
      <>
        <LoginLogo />
        {step === "name" && waitlistEmail ? (
          <motion.div
            key="name"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.35, ease: EASE }}
            className="flex h-full flex-col"
          >
            <NameCaptureView email={waitlistEmail} onDone={() => setStep("waitlist")} />
          </motion.div>
        ) : (
          <motion.div
            key="login"
            initial={false}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.35, ease: EASE }}
            className="flex h-full flex-col"
          >
            {mode === "signup" ? (
              <SignupForm onSuccess={handleSignedIn} onWaitlist={handleWaitlist} />
            ) : (
              <LoginForm onSuccess={handleSignedIn} onWaitlist={handleWaitlist} />
            )}
          </motion.div>
        )}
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
