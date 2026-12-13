"use client";

import { useState } from "react";
import type { ComponentType } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { EASE } from "@meridian/ui";
import { requireSupabase } from "@/lib/supabase";
import { AuthFormError, AuthSubmitButton } from "./AuthFormParts";
import CountrySelect, { guessCountry } from "./CountrySelect";

/**
 * The onboarding shown in place after the sign-up welcome: one screen per
 * step under a thin progress bar, then `onFinish` (the caller navigates).
 * Add a step by adding it to STEPS.
 */

type StepProps = {
  /** The step is saved; move on. */
  onComplete: () => void;
  /** The dev preview (/sign-up?celebrate=Name): no session, so nothing is saved. */
  preview: boolean;
  /** The country saved before (a restart), else null. */
  initialCountry: string | null;
};

/** How far into its own share of the bar a step fills while it is open. */
const STEP_PARTIAL = 0.4;

/** The page heading, in the auth pages' "Create Account" style (wraps on narrow screens). */
function StepHeading({ children }: { children: React.ReactNode }) {
  return (
    <h1 className="text-balance text-center font-baskerville text-[2rem] font-medium leading-[1.25] tracking-[0.01em] text-[#1d1b1b]">
      {children}
    </h1>
  );
}

function LocationStep({ onComplete, preview, initialCountry }: StepProps) {
  const [country, setCountry] = useState<string | null>(() => initialCountry ?? guessCountry());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit() {
    if (!country || saving) return;
    setError(null);
    if (preview) {
      console.log(`[preview] would save user_metadata.country = ${country}`);
      onComplete();
      return;
    }
    setSaving(true);
    try {
      const { error: saveError } = await requireSupabase().auth.updateUser({ data: { country } });
      if (saveError) throw saveError;
      onComplete();
    } catch {
      setError("Could not save your country. Please try again.");
      setSaving(false);
    }
  }

  return (
    <>
      <StepHeading>Where are you located?</StepHeading>
      <form
        className="mt-8 w-full"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void handleSubmit();
        }}
      >
        <CountrySelect value={country} onChange={setCountry} />
        {error ? <AuthFormError>{error}</AuthFormError> : null}
        <AuthSubmitButton loading={saving} disabled={!country} className="mt-6">
          Continue
        </AuthSubmitButton>
      </form>
    </>
  );
}

const STEPS: { id: string; Step: ComponentType<StepProps> }[] = [{ id: "location", Step: LocationStep }];

export default function OnboardingSteps({
  preview,
  initialCountry = null,
  onFinish,
}: {
  preview: boolean;
  initialCountry?: string | null;
  onFinish: () => void;
}) {
  const reducedMotion = useReducedMotion() ?? false;
  const [index, setIndex] = useState(0);
  const [finished, setFinished] = useState(false);
  const { id, Step } = STEPS[index];
  const fill = finished ? 1 : (index + STEP_PARTIAL) / STEPS.length;

  function handleComplete() {
    if (index < STEPS.length - 1) {
      setIndex(index + 1);
      return;
    }
    setFinished(true);
    // Let the bar finish filling before leaving.
    window.setTimeout(onFinish, reducedMotion ? 0 : 650);
  }

  return (
    <div className="absolute inset-0 overflow-y-auto bg-background font-sans">
      <div
        role="progressbar"
        aria-label="Onboarding progress"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(fill * 100)}
        className="fixed inset-x-0 top-0 z-30 h-[3px] bg-line/[0.06]"
      >
        <motion.div
          className="h-full origin-left bg-[#3a3a3a]"
          initial={{ scaleX: reducedMotion ? fill : 0 }}
          animate={{ scaleX: fill }}
          transition={reducedMotion ? { duration: 0 } : { duration: 0.6, ease: EASE, delay: finished ? 0 : 0.15 }}
        />
      </div>

      <div className="flex min-h-full flex-col items-center px-8">
        <span
          role="img"
          aria-label="Falcon"
          className="mt-8 block h-8 w-8 shrink-0 sm:mt-10"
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
        <motion.div
          key={id}
          className="flex w-full max-w-[590px] flex-1 flex-col items-center justify-center pb-24 pt-12"
          initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: reducedMotion ? 0.25 : 0.6, ease: EASE }}
        >
          <Step onComplete={handleComplete} preview={preview} initialCountry={initialCountry} />
        </motion.div>
      </div>
    </div>
  );
}
