"use client";

import { Fragment, useEffect, useId, useRef } from "react";
import type { ComponentType, SVGProps } from "react";
import { Check, ChevronLeft, Info, Package, Store, Truck, Users } from "lucide-react";
import type { Broker } from "@/lib/integrations";

/**
 * The page Connect opens for one integration, in place of the Integrations
 * grid: a stepper header (with Back) on top, then a narrow centered column
 * with the store URL field, what Falcon will access, a read-only note and the
 * primary Connect button. Escape and Back return to the grid. The copy is a
 * placeholder to be rewritten later.
 */

type Props = {
  broker: Broker;
  busy: boolean;
  note: { tone: "ok" | "error"; text: string } | null;
  onBack: () => void;
  onConnect: () => void;
};

type Lucide = ComponentType<SVGProps<SVGSVGElement> & { size?: number | string; strokeWidth?: number | string }>;

const FOCUS = "outline-none focus-visible:ring-2 focus-visible:ring-line/20";

const ACCESS: { icon: Lucide; title: string; text: string }[] = [
  { icon: Package, title: "Orders & fulfilment", text: "Order details, items, statuses, and fulfilment events" },
  { icon: Truck, title: "Shipping & tracking", text: "Carrier and delivery information" },
  { icon: Users, title: "Customer & product data", text: "To help identify patterns and performance trends" },
];

export function ConnectPage({ broker, busy, note, onBack, onConnect }: Props) {
  const name = broker.name;
  const titleRef = useRef<HTMLHeadingElement>(null);
  const inputId = useId();

  useEffect(() => {
    titleRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.preventDefault();
      onBack();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onBack]);

  return (
    <>
      <div data-pane-header className="flex h-[54px] shrink-0 items-center gap-3 border-b border-line/[0.08] pl-2 pr-4">
        <button
          type="button"
          onClick={onBack}
          className={`inline-flex h-8 shrink-0 items-center gap-1 rounded-lg pl-1.5 pr-2.5 text-fs-13.5 text-fore-4 transition-colors hover:bg-line/[0.05] hover:text-fore ${FOCUS}`}
        >
          <ChevronLeft width={16} height={16} strokeWidth={1.75} aria-hidden />
          Back
        </button>
        <Stepper steps={["Business details", `Connect ${name}`, "Import & insights"]} current={1} />
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="today-in mx-auto w-full max-w-[460px] px-6 pb-14 pt-12">
          <h2 ref={titleRef} tabIndex={-1} className="text-fs-24 font-semibold leading-fs-32 tracking-[-0.015em] text-fore outline-none">
            Connect your {name} store
          </h2>
          <p className="mt-2 text-fs-14 leading-fs-21 text-fore-3">
            Bring your orders into Falcon to start tracking fulfilment, delivery performance, and customer experience in one place.
          </p>

          <label htmlFor={inputId} className="mt-8 block text-fs-13 font-medium leading-fs-18 text-fore">
            {name} store URL
          </label>
          <input
            id={inputId}
            type="text"
            placeholder="acme.myshopify.com"
            autoComplete="off"
            spellCheck={false}
            className="mt-2 h-10 w-full rounded-lg border border-line/[0.1] bg-surface px-3 text-fs-13.5 text-fore outline-none transition-colors placeholder:text-faint-2 focus:border-line/[0.22] dark:bg-raised"
          />

          <section aria-labelledby={`${inputId}-access`} className="mt-6 rounded-xl border border-line/[0.08] bg-surface p-4 dark:bg-raised">
            <h3 id={`${inputId}-access`} className="text-fs-13 font-semibold leading-fs-18 text-fore">
              What Falcon will access
            </h3>
            <ul className="mt-3.5 flex flex-col gap-3.5">
              {ACCESS.map(({ icon: I, title, text }) => (
                <li key={title} className="flex items-start gap-3">
                  <span aria-hidden className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-line/[0.08] bg-line/[0.04] text-fore-2">
                    <I width={15} height={15} strokeWidth={1.75} />
                  </span>
                  <span className="min-w-0 pt-px">
                    <span className="block text-fs-13 font-medium leading-fs-18 text-fore">{title}</span>
                    <span className="block text-fs-12.5 leading-fs-18 text-quiet">{text}</span>
                  </span>
                </li>
              ))}
            </ul>
          </section>

          <div className="relative mt-4 flex gap-2.5 overflow-hidden rounded-lg bg-line/[0.04] py-3 pl-4 pr-3.5">
            <span aria-hidden className="absolute inset-y-0 left-0 w-[3px] bg-fore/[0.28]" />
            <Info width={15} height={15} strokeWidth={1.75} aria-hidden className="mt-px shrink-0 text-fore-2" />
            <p className="text-fs-12.5 leading-fs-18 text-fore-3">
              <span className="block font-semibold text-fore">Read-only by design</span>
              Falcon securely reads your {name} data to generate insights. We won&apos;t modify orders, inventory, or fulfillment settings.
            </p>
          </div>

          <button
            type="button"
            onClick={onConnect}
            disabled={busy}
            aria-busy={busy || undefined}
            className="mt-6 inline-flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-solid px-4 text-fs-13.5 font-medium text-solid-ink outline-none transition-colors hover:bg-solid-hover focus-visible:ring-2 focus-visible:ring-line/30 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {busy ? (
              <span aria-hidden className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-solid-ink/30 border-t-solid-ink motion-reduce:animate-none" />
            ) : (
              <Store width={15} height={15} strokeWidth={1.75} aria-hidden />
            )}
            {busy ? "Connecting" : `Connect ${name}`}
          </button>
          <p className="mt-3 text-center text-fs-12 leading-fs-17 text-quiet">You&apos;ll be redirected to {name} to review and approve access.</p>

          {note ? (
            <p role={note.tone === "error" ? "alert" : "status"} className={`mt-4 rounded-lg bg-line/[0.05] px-3 py-2 text-fs-13 leading-fs-18 ${note.tone === "error" ? "text-fore-2" : "text-fore"}`}>
              {note.text}
            </p>
          ) : null}
        </div>
      </div>
    </>
  );
}

/** Done steps show a check in the success tone, the current one its number on a tinted circle, later ones a muted circle; short lines join them. */
function Stepper({ steps, current }: { steps: string[]; current: number }) {
  return (
    <ol aria-label="Steps" className="ml-auto flex min-w-0 items-center gap-2.5 overflow-hidden">
      {steps.map((label, i) => {
        const done = i < current;
        const on = i === current;
        return (
          <Fragment key={label}>
            {i > 0 ? <li aria-hidden className="h-px w-6 shrink-0 bg-line/[0.14]" /> : null}
            <li aria-current={on ? "step" : undefined} className="flex shrink-0 items-center gap-2">
              <span
                aria-hidden
                className={`flex h-[22px] w-[22px] items-center justify-center rounded-full text-fs-11.5 font-semibold tabular-nums ${
                  done ? "bg-up/[0.14] text-up" : on ? "bg-fore/[0.09] text-fore ring-1 ring-inset ring-fore/[0.16]" : "bg-line/[0.05] text-faint"
                }`}
              >
                {done ? <Check width={13} height={13} strokeWidth={2.5} /> : i + 1}
              </span>
              <span className={`whitespace-nowrap text-fs-13 leading-fs-18 ${done ? "text-fore-3" : on ? "font-medium text-fore" : "text-quiet"}`}>
                {label}
                {done ? <span className="sr-only"> (done)</span> : null}
              </span>
            </li>
          </Fragment>
        );
      })}
    </ol>
  );
}
