"use client";

import dynamic from "next/dynamic";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { AnimatePresence, motion, useAnimationControls, useReducedMotion } from "framer-motion";
import { Loader2 } from "lucide-react";
import { EASE } from "@meridian/ui";
import { cn } from "@/lib/utils";
import { BUTTON_TEXT_STYLE } from "../components/GetStartedButton";

/** WebGL, client only. */
const Orb = dynamic(() => import("@/components/ui/orb"), { ssr: false });
import { TurkeyFlag, UkFlag } from "./flags";
import OrbTuner, { useOrbTuning } from "./OrbTuner";

/** "done": the language screen has closed and the page sits light and empty. */
type Stage = "password" | "language" | "done";
type Language = "en" | "tr";

/** Where the chosen language waits for the next steps of the presentation. */
const LANGUAGE_KEY = "falcon-presentation-language";

/** Dark to light: the background and text fade over this long. */
const THEME_MS = 1300;
const THEME_EASE = "cubic-bezier(0.4, 0, 0.2, 1)";
const themeTransition = (props: string[]) => props.map((p) => `${p} ${THEME_MS}ms ${THEME_EASE}`).join(", ");

/** The /login primary button's shape and type, on the theme tokens so it reads in dark and light. */
const PRIMARY = cn(
  "inline-flex items-center rounded-lg bg-solid text-solid-ink transition-colors hover:bg-solid-hover",
  // Disabled: a quiet tinted fill with muted text, not a dimmed slab.
  "disabled:cursor-not-allowed disabled:bg-line/[0.07] disabled:text-faint disabled:hover:bg-line/[0.07]",
  "outline-none focus-visible:ring-2 focus-visible:ring-fore/30 focus-visible:ring-offset-2 focus-visible:ring-offset-canvas",
);

/** The language screen's copy, in the language being picked (English until one is). */
const COPY: Record<Language, { heading: string; continue: string }> = {
  en: { heading: "Select your language", continue: "Continue" },
  tr: { heading: "Dilini seç", continue: "Devam Et" },
};

/** The title screen after the language is chosen. The label keeps its line breaks. */
const COVER: Record<Language, { label: string; subtitle: string; tagline: string }> = {
  en: { label: "Daily portfolio\nbriefings for\ninvestors.", subtitle: "Pitch Deck", tagline: "Your portfolio, explained every morning." },
  tr: { label: "Yatırımcılar için\nher sabah\nportföy özeti.", subtitle: "Yatırımcı Sunumu", tagline: "Portföyün her sabah, açık ve net." },
};

/** The cover waits for the language screen to leave and the page to turn light. */
const COVER_DELAY = 0.75;

/**
 * Every language's text stacked in one grid cell, the active one shown: the
 * box keeps the widest text's size, so switching crossfades without a jump.
 */
function Crossfade({ active, pick, reduce }: { active: Language; pick: (c: (typeof COPY)[Language]) => string; reduce: boolean }) {
  return (
    <span className="grid justify-items-center">
      {(Object.keys(COPY) as Language[]).map((id) => {
        const on = id === active;
        return (
          <span
            key={id}
            lang={id}
            aria-hidden={on ? undefined : true}
            className="col-start-1 row-start-1 whitespace-nowrap"
            style={{
              opacity: on ? 1 : 0,
              transform: on || reduce ? "none" : "translateY(3px)",
              transition: "opacity 260ms ease, transform 260ms cubic-bezier(0.22, 1, 0.36, 1)",
            }}
          >
            {pick(COPY[id])}
          </span>
        );
      })}
    </span>
  );
}

const LANGUAGES: { id: Language; label: string; Flag: typeof UkFlag }[] = [
  { id: "en", label: "English", Flag: UkFlag },
  { id: "tr", label: "Türkçe", Flag: TurkeyFlag },
];

export default function PresentationGate() {
  const reduce = useReducedMotion() ?? false;
  const [stage, setStage] = useState<Stage>("password");
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [language, setLanguage] = useState<Language | null>(null);
  /** The page opens dark and turns light after Continue. */
  const [light, setLight] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const shake = useAnimationControls();
  const orb = useOrbTuning();

  useEffect(() => {
    if (language) {
      try {
        sessionStorage.setItem(LANGUAGE_KEY, language);
      } catch {
        // Storage can be off (private mode); the state still holds it.
      }
    }
  }, [language]);

  /** Entrances rise a little and settle; with reduced motion they only fade. */
  const enter = (delay = 0) => ({
    initial: { opacity: 0, y: reduce ? 0 : 10, filter: reduce ? "none" : "blur(4px)" },
    animate: { opacity: 1, y: 0, filter: "blur(0px)", transition: { duration: reduce ? 0.2 : 0.7, ease: EASE, delay: reduce ? 0 : delay } },
  });

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!password || pending) return;
    setPending(true);
    setError(null);
    let ok = false;
    let message = "Wrong password";
    try {
      const res = await fetch("/api/presentation/unlock", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      if (res.status === 429) message = "Too many attempts. Try again in a minute.";
      else if (res.status === 503) message = "Not available right now.";
      else ok = res.ok && ((await res.json()) as { ok?: boolean }).ok === true;
    } catch {
      message = "Could not check. Try again.";
    }
    setPending(false);
    if (ok) {
      setStage("language");
      return;
    }
    setError(message);
    inputRef.current?.select();
    if (!reduce) {
      void shake.start({ x: [0, -9, 8, -6, 5, -2, 0], transition: { duration: 0.45, ease: "easeInOut" } });
    }
  }

  const coverLang: Language = language ?? "en";
  const cover = { lang: coverLang, copy: COVER[coverLang] };

  return (
    <main
      className={cn(
        "presentation-root relative flex min-h-[100dvh] flex-col items-center justify-center bg-canvas px-6 font-sans text-fore",
        !light && "f-dark [color-scheme:dark]",
      )}
      style={{ transition: themeTransition(["background-color", "color"]) }}
    >
      <AnimatePresence mode="wait" initial={true}>
        {stage === "password" ? (
          <motion.form
            key="password"
            onSubmit={submit}
            className="relative w-full max-w-[360px]"
            exit={{
              opacity: 0,
              y: reduce ? 0 : -12,
              scale: reduce ? 1 : 0.98,
              filter: reduce ? "none" : "blur(4px)",
              transition: { duration: reduce ? 0.15 : 0.45, ease: EASE },
            }}
          >
            <motion.div {...enter(0.08)}>
              <motion.div animate={shake}>
                <input
                  ref={inputRef}
                  type="password"
                  autoFocus
                  autoComplete="off"
                  aria-label="Password"
                  aria-invalid={error ? true : undefined}
                  aria-describedby={error ? "presentation-error" : undefined}
                  placeholder="Password"
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (error) setError(null);
                  }}
                  className={cn(
                    // The /login field (components/LoginForm.tsx inputClass), on the theme tokens.
                    "w-full rounded-lg border bg-transparent px-4 py-3 text-sm text-fore outline-none transition placeholder:text-faint",
                    error ? "border-down/40" : "border-line/10 focus:border-line/30",
                  )}
                />
              </motion.div>
            </motion.div>

            <motion.div {...enter(0.16)}>
              {/* The /login Continue button's shape and type, in theme colours. */}
              <button
                type="submit"
                disabled={!password || pending}
                className={cn(PRIMARY, "mt-3 h-11 w-full justify-center gap-2 px-4")}
                style={BUTTON_TEXT_STYLE}
              >
                {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
                Proceed
              </button>
            </motion.div>

            {/* Under the button, so an error never moves the form. */}
            <div className="absolute inset-x-0 top-full mt-3 text-center" aria-live="polite">
              <AnimatePresence>
                {error && (
                  <motion.p
                    id="presentation-error"
                    key={error}
                    className="text-xs text-down"
                    initial={{ opacity: 0, y: reduce ? 0 : -3 }}
                    animate={{ opacity: 1, y: 0, transition: { duration: 0.25, ease: EASE } }}
                    exit={{ opacity: 0, transition: { duration: 0.15 } }}
                  >
                    {error}
                  </motion.p>
                )}
              </AnimatePresence>
            </div>
          </motion.form>
        ) : stage === "language" ? (
          <motion.section
            key="language"
            className="flex flex-col items-center"
            aria-labelledby="presentation-language"
            exit={{
              opacity: 0,
              y: reduce ? 0 : -14,
              filter: reduce ? "none" : "blur(4px)",
              transition: { duration: reduce ? 0.3 : 0.7, ease: EASE },
            }}
          >
            {/* Sans, like the site and app headings: 28px medium, slightly tight. */}
            <motion.h1
              id="presentation-language"
              className="text-center text-[28px] font-medium leading-[1.2] tracking-[-0.02em]"
              {...enter(0.05)}
            >
              <Crossfade active={language ?? "en"} pick={(c) => c.heading} reduce={reduce} />
            </motion.h1>

            <div role="radiogroup" aria-labelledby="presentation-language" className="mt-10 flex items-start gap-12">
              {LANGUAGES.map(({ id, label, Flag }, i) => {
                const selected = language === id;
                const dimmed = language !== null && !selected;
                return (
                  <motion.div key={id} className="flex flex-col items-center" {...enter(0.18 + i * 0.09)}>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      aria-label={label}
                      onClick={() => setLanguage(id)}
                      className={cn(
                        "relative h-[84px] w-[84px] rounded-full outline-none ring-offset-canvas",
                        selected
                          ? "scale-[1.04] ring-[1.5px] ring-fore ring-offset-4"
                          : "ring-1 ring-line/10 ring-offset-0 hover:scale-[1.03]",
                        // Not chosen: grey and quieter, back to colour on hover.
                        dimmed && "opacity-60 grayscale hover:opacity-100 hover:grayscale-0",
                        "focus-visible:ring-[1.5px] focus-visible:ring-fore/50 focus-visible:ring-offset-4",
                        reduce && "!scale-100",
                      )}
                      style={{
                        transition: `transform 420ms cubic-bezier(0.22, 1, 0.36, 1), opacity 300ms ease, filter 300ms ease, ${themeTransition(["box-shadow"])}`,
                      }}
                    >
                      <Flag className="h-full w-full rounded-full" />
                    </button>
                    <span
                      className={cn("mt-4 text-[13px] leading-5", selected ? "text-fore" : "text-quiet")}
                      style={{ transition: themeTransition(["color"]) }}
                    >
                      {label}
                    </span>
                  </motion.div>
                );
              })}
            </div>

            <div className="mt-10 flex h-11 items-center justify-center">
              <AnimatePresence>
                {language && (
                  <motion.div
                    key="continue"
                    initial={{ opacity: 0, y: reduce ? 0 : 8 }}
                    animate={{ opacity: 1, y: 0, transition: { duration: reduce ? 0.2 : 0.5, ease: EASE } }}
                    exit={{ opacity: 0, transition: { duration: 0.3, ease: EASE } }}
                  >
                    <button
                      type="button"
                      className={cn(PRIMARY, "h-11 w-[260px] justify-center px-4")}
                      style={BUTTON_TEXT_STYLE}
                      onClick={() => {
                        setLight(true);
                        setStage("done");
                      }}
                    >
                      <Crossfade active={language ?? "en"} pick={(c) => c.continue} reduce={reduce} />
                    </button>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </motion.section>
        ) : (
          <motion.div key="cover" className="absolute inset-0 overflow-hidden">
            <motion.div
              className="absolute inset-0"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1, transition: { duration: reduce ? 0.3 : 1.6, ease: EASE, delay: reduce ? 0 : COVER_DELAY } }}
            >
              <Orb className="absolute inset-0" colors={orb.colors} still={reduce} />
            </motion.div>

            <motion.p
              lang={cover.lang}
              className="absolute left-6 top-6 whitespace-pre-line text-[11px] font-medium leading-[1.35] text-fore sm:left-10 sm:top-10"
              {...enter(COVER_DELAY + 0.5)}
            >
              {cover.copy.label}
            </motion.p>

            <div lang={cover.lang} className="absolute inset-0 flex flex-col items-center justify-center px-6 pt-[6vh] text-center">
              <motion.h1
                className="font-serif text-[clamp(72px,13vw,168px)] font-normal leading-none tracking-[-0.02em]"
                {...enter(COVER_DELAY + 0.65)}
              >
                Falcon
              </motion.h1>
              <motion.p className="mt-5 font-serif text-[clamp(15px,1.5vw,19px)] text-fore-3" {...enter(COVER_DELAY + 0.8)}>
                {cover.copy.subtitle}
              </motion.p>
            </div>

            <motion.p
              lang={cover.lang}
              className="absolute inset-x-6 bottom-[9vh] text-center font-serif text-[clamp(18px,2vw,26px)]"
              {...enter(COVER_DELAY + 0.95)}
            >
              {cover.copy.tagline}
            </motion.p>
          </motion.div>
        )}
      </AnimatePresence>

      {stage === "done" && orb.tune && orb.open ? <OrbTuner colors={orb.colors} onChange={orb.update} /> : null}
    </main>
  );
}
