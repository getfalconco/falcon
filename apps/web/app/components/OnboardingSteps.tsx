"use client";

import { useEffect, useRef, useState } from "react";
import type { ComponentType, DragEvent } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { ChevronLeft, ImageUp, Loader2, X } from "lucide-react";
import { EASE } from "@meridian/ui";
import { requireSupabase } from "@/lib/supabase";
import { BROKERS, type Broker } from "@/lib/integrations";
import { fetchPortfolioSources, importBrokerHoldings, openBrokerWindow, readJson, saveHoldings, type PortfolioSources } from "@/lib/portfolio-client";
import { cleanImport } from "@/lib/portfolio-holdings";
import { AUTH_TEXT_LINK, AuthFormError, AuthSubmitButton } from "./AuthFormParts";
import CountrySelect, { guessCountry } from "./CountrySelect";

/**
 * The onboarding shown in place after the sign-up welcome: one screen per
 * step under a thin progress bar, then `onFinish` (the caller navigates).
 * Add a step by adding it to STEPS. Back (top left) returns to the step before.
 */

type StepProps = {
  /** The step is saved; move on. */
  onComplete: () => void;
  /** The dev preview (/sign-up?celebrate=Name): no session, so nothing is saved. */
  preview: boolean;
  /** The country saved before (a restart) or picked on this visit, else null. */
  initialCountry: string | null;
  /** The location step reports the picked country, so Back shows it again. */
  onCountry: (country: string) => void;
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

function LocationStep({ onComplete, preview, initialCountry, onCountry }: StepProps) {
  const [country, setCountry] = useState<string | null>(() => initialCountry ?? guessCountry());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit() {
    if (!country || saving) return;
    setError(null);
    if (preview) {
      console.log(`[preview] would save user_metadata.country = ${country}`);
      onCountry(country);
      onComplete();
      return;
    }
    setSaving(true);
    try {
      const { error: saveError } = await requireSupabase().auth.updateUser({ data: { country } });
      if (saveError) throw saveError;
      onCountry(country);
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

/** What the member did on the brokerage step, kept as user_metadata.onboarding_brokerage. */
type BrokerageChoice = "snaptrade" | "screenshot" | "skipped";

/** What /api/portfolio/screenshot takes (lib/portfolio-server.ts SCREENSHOT_TYPES). */
const SCREENSHOT_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];
/** The route's ceiling for an upload. */
const SCREENSHOT_MAX_BYTES = 10 * 1024 * 1024;
/** The model takes images up to 5 MB; anything larger is shrunk here first. */
const SCREENSHOT_MODEL_BYTES = 5 * 1024 * 1024;
/** Long edge of a shrunk screenshot: plenty for reading a holdings list. */
const SCREENSHOT_MAX_EDGE = 2400;

/** The brokers' app icons shown on the SnapTrade card (local files, lib/integrations.ts). */
const CARD_BROKERS = BROKERS.filter((b): b is Broker & { icon: { kind: "app" } } => b.icon.kind === "app").slice(0, 6);

const CARD =
  "w-full rounded-xl border border-line/[0.08] bg-surface text-left shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-colors";
const CARD_TITLE = "mt-3 block text-[15px] font-medium leading-5 text-fore";
const CARD_TEXT = "mt-1 block text-[13px] leading-[18px] text-quiet";

/** The screenshot as sent: as is up to 5 MB, else a JPEG no larger than SCREENSHOT_MAX_EDGE on its long side. */
async function fitScreenshot(file: File): Promise<{ blob: Blob; name: string }> {
  if (file.size <= SCREENSHOT_MODEL_BYTES) return { blob: file, name: file.name };
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, SCREENSHOT_MAX_EDGE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9));
  return blob ? { blob, name: "portfolio.jpg" } : { blob: file, name: file.name };
}

function formatSize(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/**
 * Connect your brokerage: the read-only SnapTrade import (the same one as
 * Integrations, lib/portfolio-client.ts importBrokerHoldings, opened at
 * SnapTrade's own broker list) or a screenshot of the positions (read by
 * /api/portfolio/screenshot), each saved through /api/portfolio/holdings; or
 * Skip for now. Closing the SnapTrade window keeps the member here. The choice
 * is kept as user_metadata.onboarding_brokerage (best effort: it never holds
 * the member on this step).
 */
function BrokerageStep({ onComplete, preview }: StepProps) {
  const [sources, setSources] = useState<PortfolioSources | null>(null);
  const [busy, setBusy] = useState<BrokerageChoice | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    let live = true;
    void fetchPortfolioSources().then((s) => live && setSources(s));
    return () => {
      live = false;
      abortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!file) return setPreviewUrl(null);
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  async function authHeaders(): Promise<Record<string, string> | null> {
    const token = (await requireSupabase().auth.getSession()).data.session?.access_token;
    return token ? { Authorization: `Bearer ${token}` } : null;
  }

  async function finish(choice: BrokerageChoice) {
    if (preview) {
      console.log(`[preview] would save user_metadata.onboarding_brokerage = ${choice}`);
    } else {
      await requireSupabase()
        .auth.updateUser({ data: { onboarding_brokerage: choice } })
        .catch(() => null);
    }
    onComplete();
  }

  async function connectBroker() {
    if (busy) return;
    setError(null);
    if (preview) {
      console.log("[preview] would open the SnapTrade import");
      setBusy("snaptrade");
      return void finish("snaptrade");
    }
    if (sources && !sources.broker) return setError("Broker connections aren't available yet.");
    // Opened inside the click so pop-up blockers allow it; pointed at SnapTrade once the link is back.
    const popup = openBrokerWindow();
    if (!popup) return setError("Allow pop-ups for this site to connect your broker.");
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setBusy("snaptrade");
    try {
      const headers = await authHeaders();
      if (!headers) throw new Error("Sign in again to connect a broker.");
      const result = await importBrokerHoldings(popup, headers, { signal: ctrl.signal });
      if (!result) return setBusy(null); // The window was closed before finishing.
      if (!result.holdings?.length) throw new Error("No holdings came back from your broker. Try again.");
      if (result.import) await saveHoldings(headers, result.import);
      await finish("snaptrade");
    } catch (err) {
      if (!popup.closed) popup.close();
      if (ctrl.signal.aborted) return;
      setError(err instanceof Error ? err.message : "We couldn't connect your broker.");
      setBusy(null);
    } finally {
      if (abortRef.current === ctrl) abortRef.current = null;
    }
  }

  function choose(picked: File | undefined) {
    if (!picked || busy) return;
    setError(null);
    if (!SCREENSHOT_TYPES.includes(picked.type)) return setError("Use a PNG, JPG or WEBP image.");
    if (picked.size > SCREENSHOT_MAX_BYTES) return setError("That image is over 10 MB.");
    setFile(picked);
  }

  function removeFile() {
    setFile(null);
    setError(null);
  }

  function onDrop(e: DragEvent) {
    e.preventDefault();
    setDragging(false);
    choose(e.dataTransfer.files[0]);
  }

  async function importScreenshot() {
    if (!file || busy) return;
    setError(null);
    if (preview) {
      console.log(`[preview] would read ${file.name} (${formatSize(file.size)}) and save its positions`);
      setBusy("screenshot");
      return void finish("screenshot");
    }
    if (sources && !sources.screenshot) return setError("Screenshot upload isn't available yet.");
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setBusy("screenshot");
    try {
      const headers = await authHeaders();
      if (!headers) throw new Error("Sign in again to upload a screenshot.");
      const { blob, name } = await fitScreenshot(file);
      const form = new FormData();
      form.append("image", blob, name);
      const res = await fetch("/api/portfolio/screenshot", { method: "POST", headers, body: form, signal: ctrl.signal });
      const body = await readJson(res);
      if (!res.ok) throw new Error(body.error ?? "We couldn't read that screenshot. Try again.");
      if (!body.holdings?.length) throw new Error("We couldn't find any positions in that screenshot.");
      const checked = body.import === undefined ? null : cleanImport(body.import);
      if (checked?.ok) await saveHoldings(headers, checked.value);
      await finish("screenshot");
    } catch (err) {
      if (ctrl.signal.aborted) return;
      setError(err instanceof Error ? err.message : "We couldn't read that screenshot.");
      setBusy(null);
    } finally {
      if (abortRef.current === ctrl) abortRef.current = null;
    }
  }

  const spinner = <Loader2 className="h-4 w-4 shrink-0 animate-spin text-quiet" aria-hidden />;

  return (
    <>
      <StepHeading>Connect your brokerage</StepHeading>
      <p className="mt-3 text-balance text-center text-sm leading-relaxed text-[#767676]">
        Bring in your holdings so Falcon can follow them.
      </p>

      <div className="mt-8 flex w-full flex-col gap-3">
        <button
          type="button"
          onClick={() => void connectBroker()}
          disabled={busy !== null}
          aria-busy={busy === "snaptrade" || undefined}
          className={`${CARD} p-4 outline-none hover:border-line/[0.16] focus-visible:ring-2 focus-visible:ring-line/20 disabled:cursor-not-allowed disabled:hover:border-line/[0.08] ${busy && busy !== "snaptrade" ? "opacity-60" : ""}`}
        >
          <span className="flex items-center justify-between gap-3">
            <span aria-hidden className="flex gap-1.5">
              {CARD_BROKERS.map((b) => (
                <span
                  key={b.slug}
                  className="flex h-8 w-8 items-center justify-center overflow-hidden rounded-[9px] border border-black/[0.06] bg-white"
                  style={b.icon.bg ? { background: b.icon.bg } : undefined}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element -- a small same-origin icon; next/image adds nothing here. */}
                  <img src={b.icon.src} alt="" width={32} height={32} decoding="async" className="h-full w-full object-cover" />
                </span>
              ))}
            </span>
            {busy === "snaptrade" ? spinner : null}
          </span>
          <span className={CARD_TITLE}>{busy === "snaptrade" ? "Connecting" : "Connect a brokerage"}</span>
          <span className={CARD_TEXT}>
            Robinhood, Fidelity, Schwab and more through SnapTrade. <span className="whitespace-nowrap">Read-only.</span>
          </span>
        </button>

        <div
          onDragOver={(e) => {
            e.preventDefault();
            if (!busy) setDragging(true);
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
          }}
          onDrop={onDrop}
          className={`${CARD} ${dragging ? "border-line/[0.3] bg-line/[0.03]" : file || busy ? "" : "hover:border-line/[0.16]"} ${busy && busy !== "screenshot" ? "opacity-60" : ""}`}
        >
          <input
            ref={inputRef}
            type="file"
            accept={SCREENSHOT_TYPES.join(",")}
            className="sr-only"
            tabIndex={-1}
            aria-hidden
            onChange={(e) => {
              choose(e.target.files?.[0]);
              // The file is kept in state; clearing lets the same file be picked again.
              e.target.value = "";
            }}
          />
          {file ? (
            <form
              className="p-4"
              noValidate
              onSubmit={(e) => {
                e.preventDefault();
                void importScreenshot();
              }}
            >
              <span className="flex items-center gap-3">
                {previewUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element -- a local object URL for the picked file.
                  <img src={previewUrl} alt="Your screenshot" className="h-14 w-14 shrink-0 rounded-lg border border-line/[0.08] object-cover object-top" />
                ) : null}
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-medium leading-5 text-fore">{file.name}</span>
                  <span className="mt-0.5 block text-[13px] leading-[18px] text-quiet">{formatSize(file.size)}</span>
                </span>
                <button
                  type="button"
                  onClick={removeFile}
                  disabled={busy !== null}
                  aria-label="Remove screenshot"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-quiet outline-none transition-colors hover:bg-line/[0.05] hover:text-fore focus-visible:ring-2 focus-visible:ring-line/20 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <X className="h-4 w-4" aria-hidden />
                </button>
              </span>
              <AuthSubmitButton loading={busy === "screenshot"} disabled={busy !== null}>
                {busy === "screenshot" ? "Reading your screenshot" : "Import positions"}
              </AuthSubmitButton>
            </form>
          ) : (
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              disabled={busy !== null}
              className="block w-full rounded-xl p-4 text-left outline-none focus-visible:ring-2 focus-visible:ring-line/20 disabled:cursor-not-allowed"
            >
              <span aria-hidden className="flex h-8 w-8 items-center justify-center rounded-[9px] border border-line/[0.08] bg-line/[0.03] text-fore">
                <ImageUp className="h-4 w-4" strokeWidth={2} />
              </span>
              <span className={CARD_TITLE}>Upload a screenshot</span>
              <span className={CARD_TEXT}>
                {dragging ? "Drop it here." : "A screenshot of your positions. PNG, JPG or WEBP, up to 10 MB. You can also drop it here."}
              </span>
            </button>
          )}
        </div>
      </div>

      {error ? <AuthFormError>{error}</AuthFormError> : null}

      <button
        type="button"
        onClick={() => {
          if (busy) return;
          setBusy("skipped");
          void finish("skipped");
        }}
        disabled={busy !== null}
        className={`mt-6 text-sm ${AUTH_TEXT_LINK} no-underline hover:underline disabled:cursor-not-allowed disabled:opacity-50`}
      >
        Skip for now
      </button>
    </>
  );
}

const STEPS: { id: string; Step: ComponentType<StepProps> }[] = [
  { id: "location", Step: LocationStep },
  { id: "brokerage", Step: BrokerageStep },
];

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
  const [country, setCountry] = useState<string | null>(initialCountry);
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

      <div className="relative flex min-h-full flex-col items-center px-8">
        {index > 0 && !finished ? (
          <button
            type="button"
            onClick={() => setIndex(index - 1)}
            className="absolute left-4 top-8 inline-flex h-8 items-center gap-1 rounded-md pl-1 pr-2 text-sm text-[#767676] outline-none transition-colors hover:text-[#1d1b1b] focus-visible:ring-2 focus-visible:ring-line/20 sm:left-8 sm:top-10"
          >
            <ChevronLeft className="h-4 w-4" aria-hidden />
            Back
          </button>
        ) : null}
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
          <Step onComplete={handleComplete} preview={preview} initialCountry={country} onCountry={setCountry} />
        </motion.div>
      </div>
    </div>
  );
}
