"use client";

import Image from "next/image";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { AnimatePresence, motion, useAnimationControls, useReducedMotion } from "framer-motion";
import { Loader2 } from "lucide-react";
import { EASE } from "@meridian/ui";
import { cn } from "@/lib/utils";
import GetStartedButton from "../components/GetStartedButton";
import { TurkeyFlag, UkFlag } from "./flags";

/** "done": the language screen has closed and the page sits dark and empty. */
type Stage = "password" | "language" | "done";
type Language = "en" | "tr";

/** Where the chosen language waits for the next steps of the presentation. */
const LANGUAGE_KEY = "falcon-presentation-language";

/** Light to dark: the background and text fade over this long. */
const THEME_MS = 1300;
const THEME_EASE = "cubic-bezier(0.4, 0, 0.2, 1)";
const themeTransition = (props: string[]) => props.map((p) => `${p} ${THEME_MS}ms ${THEME_EASE}`).join(", ");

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
  const [dark, setDark] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const shake = useAnimationControls();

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

  return (
    <main
      className={cn("relative flex min-h-[100dvh] flex-col items-center justify-center bg-canvas px-6 font-sans text-fore", dark && "f-dark")}
      style={{ transition: themeTransition(["background-color", "color"]) }}
    >
      <div className="absolute left-1/2 top-10 -translate-x-1/2">
        <motion.span className="relative block h-7 w-7" {...enter(0)}>
          <Image
            src="/brand/falcon-icon-on-light.png"
            alt="Falcon"
            width={28}
            height={28}
            priority
            className="absolute inset-0 h-full w-full"
            style={{ opacity: dark ? 0 : 1, transition: themeTransition(["opacity"]) }}
          />
          <Image
            src="/brand/falcon-icon-on-dark.png"
            alt=""
            width={28}
            height={28}
            priority
            className="absolute inset-0 h-full w-full"
            style={{ opacity: dark ? 1 : 0, transition: themeTransition(["opacity"]) }}
          />
        </motion.span>
      </div>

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
              {/* The /login Continue button, pixel arrow included. */}
              <GetStartedButton
                type="submit"
                disabled={!password || pending}
                className="mt-3 h-11 w-full pl-4 pr-3.5"
                label={
                  <>
                    {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
                    Proceed
                  </>
                }
              />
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
              Select your language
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
                    <GetStartedButton
                      label="Continue"
                      className="h-11 w-[260px] pl-4 pr-3.5"
                      onClick={() => {
                        setDark(true);
                        setStage("done");
                      }}
                    />
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </motion.section>
        ) : null}
      </AnimatePresence>
    </main>
  );
}
