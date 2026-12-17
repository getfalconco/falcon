"use client";

import { useEffect, useState } from "react";
import type { HTMLAttributeAnchorTarget, ReactNode } from "react";
import { cn } from "@/lib/utils";

export type AnimatedBannerProps = {
  title: string;
  subtitle?: string;
  ctaLabel?: string;
  href?: string;
  /** "_blank" opens a new tab (with rel="noopener noreferrer"). */
  target?: HTMLAttributeAnchorTarget;
  /** A looping video behind the text; `background` takes its place when given. */
  videoSrc?: string;
  posterSrc?: string;
  /** Anything that fills the banner behind the text (a shader canvas, an image), instead of the video. */
  background?: ReactNode;
  /** Countdown target. Renders a DD:HH:MM:SS timer that ticks down to it. */
  deadline?: Date | number | string;
  /** Solid color faded from the text side of the banner. */
  overlayColor?: string;
  /**
   * "compact" fits a narrow column such as a sidebar: tighter padding and smaller text, height from the content.
   * "card" is a 16:9 card in the app's type scale: a small glass label (`eyebrow`) at the top left, light text
   * along the bottom with the CTA on the right, the background left clear above it.
   */
  size?: "default" | "compact" | "card";
  /** A short label at the top left ("card" only). */
  eyebrow?: string;
  className?: string;
};

type TimeParts = { days: number; hours: number; minutes: number; seconds: number };

function getTimeParts(target: number): TimeParts {
  const diff = Math.max(0, target - Date.now());
  const totalSeconds = Math.floor(diff / 1000);
  return {
    days: Math.floor(totalSeconds / 86400),
    hours: Math.floor((totalSeconds % 86400) / 3600),
    minutes: Math.floor((totalSeconds % 3600) / 60),
    seconds: totalSeconds % 60,
  };
}

function pad(value: number) {
  return value.toString().padStart(2, "0");
}

function Countdown({ target }: { target: number }) {
  const [parts, setParts] = useState<TimeParts>(() => getTimeParts(target));

  useEffect(() => {
    setParts(getTimeParts(target));
    const timer = window.setInterval(() => {
      setParts(getTimeParts(target));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [target]);

  const segments = [parts.days, parts.hours, parts.minutes, parts.seconds];

  return (
    <div
      aria-hidden="true"
      className="flex shrink-0 items-center gap-1 font-mono text-sm font-medium tabular-nums text-white/90"
    >
      {segments.map((segment, index) => (
        <span className="flex items-center gap-1" key={index}>
          <span className="rounded-md bg-white/10 px-1.5 py-1 backdrop-blur-sm">
            {pad(segment)}
          </span>
          {index < segments.length - 1 ? (
            <span className="text-white/40">:</span>
          ) : null}
        </span>
      ))}
    </div>
  );
}

/** Per-size classes; kept out of cn() so tailwind-merge never weighs a size against a text color. */
const SIZES = {
  default: {
    root: "aspect-[5/2] rounded-2xl",
    content: "gap-4 p-5",
    body: "max-w-xs",
    title: "text-lg",
    subtitle: "mt-1 text-sm",
    cta: "mt-3 text-sm",
    arrow: "size-4",
  },
  compact: {
    root: "rounded-xl",
    content: "gap-3 px-3.5 pb-2.5 pt-7",
    body: "",
    title: "text-fs-14",
    subtitle: "mt-0.5 text-fs-12",
    cta: "mt-1.5 text-fs-12.5",
    arrow: "size-3.5",
  },
} as const;

/**
 * The "card" size's overlay: clear over the top half so the background shows, deepening only behind the text along
 * the bottom.
 */
const CARD_OVERLAY =
  "linear-gradient(to top, var(--banner-overlay) 0%, color-mix(in oklab, var(--banner-overlay) 80%, transparent) 30%, color-mix(in oklab, var(--banner-overlay) 30%, transparent) 58%, transparent 80%)";

export function AnimatedBanner({
  title,
  subtitle,
  ctaLabel = "Explore",
  href = "#",
  target,
  videoSrc,
  posterSrc,
  background,
  deadline,
  overlayColor = "oklch(0.15 0 0)",
  size = "default",
  eyebrow,
  className,
}: AnimatedBannerProps) {
  const deadlineAt =
    deadline === undefined ? undefined : new Date(deadline).getTime();
  const card = size === "card";
  const s = SIZES[card ? "default" : size];

  return (
    <a
      aria-label={`${title}, ${ctaLabel}`}
      className={cn(
        "group relative block w-full overflow-hidden [--banner-overlay:var(--overlay)]",
        card ? "aspect-video rounded-xl" : s.root,
        className,
      )}
      href={href}
      rel={target === "_blank" ? "noopener noreferrer" : undefined}
      style={{ ["--overlay" as string]: overlayColor, backgroundColor: overlayColor }}
      target={target}
    >
      {background !== undefined ? (
        <div
          aria-hidden="true"
          className={card ? "absolute inset-0 transition-[filter] duration-500 ease-out group-hover:brightness-110 group-focus-visible:brightness-110" : "absolute inset-0"}
        >
          {background}
        </div>
      ) : videoSrc ? (
        <video
          aria-hidden="true"
          autoPlay
          className="absolute inset-0 h-full w-full object-cover"
          loop
          muted
          playsInline
          poster={posterSrc}
          src={videoSrc}
        />
      ) : null}

      {/* gradient overlay: solid on the text side, transparent over the image */}
      <div
        aria-hidden="true"
        className={card ? "absolute inset-0 transition-opacity duration-500 ease-out group-hover:opacity-85 group-focus-visible:opacity-85" : "absolute inset-0"}
        style={{
          backgroundImage: card
            ? CARD_OVERLAY
            : size === "compact"
              ? "linear-gradient(to top, var(--banner-overlay) 30%, color-mix(in oklab, var(--banner-overlay) 70%, transparent) 62%, transparent)"
              : "linear-gradient(to right, var(--banner-overlay), color-mix(in oklab, var(--banner-overlay) 70%, transparent), transparent)",
        }}
      />

      {card ? (
        // The card eases its overlay and brightens the background instead (above).
        <div className="relative z-10 flex h-full flex-col justify-between p-5 text-white">
          <div className="flex h-6 items-center">
            {eyebrow ? (
              <span className="rounded-full bg-black/25 px-2.5 py-[3px] text-fs-11 leading-fs-16 tracking-[0.01em] text-white/85 ring-1 ring-inset ring-white/10 backdrop-blur-md">
                {eyebrow}
              </span>
            ) : null}
          </div>
          <div className="flex items-end justify-between gap-5">
            <div className="min-w-0">
              <h3 className="text-fs-18 font-normal leading-fs-24 tracking-[-0.015em] text-white">
                {title}
              </h3>
              {subtitle ? (
                <p className="mt-1 text-pretty text-fs-13 font-normal leading-fs-19 text-white/70">
                  {subtitle}
                </p>
              ) : null}
            </div>
            <span className="inline-flex shrink-0 items-center gap-1 pb-px text-fs-12.5 font-medium leading-fs-19 text-white/80 transition-colors duration-200 group-hover:text-white">
              {ctaLabel}
              <svg
                aria-hidden="true"
                className="size-3.5 transition-transform duration-200 ease-out group-hover:translate-x-0.5 motion-reduce:transform-none"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.75"
                viewBox="0 0 24 24"
              >
                <path d="M5 12h14M13 6l6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </span>
          </div>
        </div>
      ) : (
        <>
          {/* interaction depth: strengthen the text side on hover/focus */}
          <div
            aria-hidden="true"
            className="absolute inset-0 opacity-0 transition-opacity duration-300 group-hover:opacity-40 group-focus-visible:opacity-40"
            style={{
              backgroundImage: `linear-gradient(to ${size === "compact" ? "top" : "right"}, var(--banner-overlay), transparent)`,
            }}
          />

          {/* content layer */}
          <div className={`relative z-10 flex h-full items-end justify-between text-white ${s.content}`}>
            <div className={`min-w-0 ${s.body}`}>
              <h3 className={`text-balance font-semibold leading-tight ${s.title}`}>
                {title}
              </h3>
              {subtitle ? (
                <p className={`text-pretty leading-snug text-white/80 ${s.subtitle}`}>
                  {subtitle}
                </p>
              ) : null}
              <span className={`inline-flex items-center gap-1 font-medium text-white transition-[gap] duration-200 group-hover:gap-1.5 ${s.cta}`}>
                {ctaLabel}
                <svg
                  aria-hidden="true"
                  className={s.arrow}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  viewBox="0 0 24 24"
                >
                  <path d="M5 12h14M13 6l6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </span>
            </div>
            {deadlineAt !== undefined ? <Countdown target={deadlineAt} /> : null}
          </div>
        </>
      )}
    </a>
  );
}

export default AnimatedBanner;
