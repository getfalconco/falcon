"use client";

import { useEffect, useId, useState } from "react";
import { Bird, MoreHorizontal } from "lucide-react";
import { BRAND_LABEL, PREVIEW_SAMPLE, expiryText, memberBilling, renewalText, type Billing, type CardBrand, type PaymentMethod } from "@/lib/account/billing";
import { useWorkspace } from "../context";
import { Dropdown } from "../shell/ui";

/**
 * Settings > Billing: the plan (icon, name, what it gives, renewal, Adjust
 * plan) and the saved payment methods, laid out after the Claude desktop
 * app's Billing page without its API credits block.
 *
 * Data comes from lib/account/billing.ts. Falcon takes no payments yet, so a
 * signed-in member sees the early access plan and no payment methods, with
 * the buttons off until paid plans open. The preview (no account) shows a
 * sample plan and two sample cards so the layout can be seen; its buttons
 * only log.
 */

/** Words the Settings search finds this section by. */
export const BILLING_TERMS = ["Billing", "Plan", "Adjust plan", "Payment", "Payment method", "Card", "Subscription"];

const FOCUS = "outline-none focus-visible:ring-2 focus-visible:ring-line/25";
const BUTTON = `h-[30px] shrink-0 rounded-[8px] border border-line/[0.12] px-3 text-fs-14 text-fore transition-colors hover:bg-line/[0.05] disabled:cursor-not-allowed disabled:text-quiet disabled:hover:bg-transparent ${FOCUS}`;

export function BillingSection({ headingId }: { headingId: string }) {
  const { getToken } = useWorkspace();
  const [state, setState] = useState<{ billing: Billing; preview: boolean } | null>(null);
  useEffect(() => {
    let live = true;
    // The preview has no account: getToken answers null there, even when a session exists in this browser.
    void getToken().then(async (t) => {
      const next = t ? { billing: await memberBilling(), preview: false } : { billing: PREVIEW_SAMPLE, preview: true };
      if (live) setState(next);
    });
    return () => {
      live = false;
    };
  }, [getToken]);

  return (
    <div>
      <h3 id={headingId} className="sr-only">
        Billing
      </h3>
      {state ? <Content billing={state.billing} preview={state.preview} /> : <p className="text-fs-14 leading-fs-22 text-quiet">Loading</p>}
    </div>
  );
}

function Content({ billing, preview }: { billing: Billing; preview: boolean }) {
  const ids = useId();
  const { plan, methods, portalUrl } = billing;
  // A real provider's page when there is one; the preview logs; otherwise the buttons are off.
  const live = Boolean(portalUrl) || preview;
  const go = (what: string) => () => {
    if (portalUrl) window.open(portalUrl, "_blank", "noopener");
    else console.log(`[preview] would open ${what}`);
  };

  return (
    <>
      {preview ? <p className="mb-4 text-fs-14 leading-fs-22 text-quiet">Preview, sample plan and cards.</p> : null}

      <section aria-labelledby={`${ids}-plan`} className="flex items-start gap-4 border-b border-line/[0.08] pb-6">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center text-fore" aria-hidden>
          <Bird width={36} height={36} strokeWidth={1.25} />
        </span>
        <div className="min-w-0 flex-1">
          <h4 id={`${ids}-plan`} className="text-fs-16 font-semibold leading-fs-24 text-fore">
            {plan.name}
          </h4>
          <p className="text-fs-14 leading-fs-22 text-fore-2">{plan.description}</p>
          {plan.renewsOn ? <p className="mt-1 text-fs-14 leading-fs-22 text-quiet">Your subscription will auto renew on {renewalText(plan.renewsOn)}.</p> : null}
          {!live ? <p className="mt-1 text-fs-14 leading-fs-22 text-quiet">Paid plans are not open yet.</p> : null}
        </div>
        <button type="button" onClick={go("plans")} disabled={!live} className={BUTTON}>
          Adjust plan
        </button>
      </section>

      <section aria-labelledby={`${ids}-payment`} className="mt-6">
        <div className="flex items-start justify-between gap-8">
          <div className="min-w-0">
            <h4 id={`${ids}-payment`} className="text-fs-16 font-semibold leading-fs-24 text-fore">
              Payment
            </h4>
            <p className="max-w-[480px] text-fs-14 leading-fs-22 text-quiet">
              {methods.length ? "Your plan is charged to your default payment method. The others are kept for later." : "Early access has no billing, so nothing is charged and no card is kept."}
            </p>
          </div>
          <button type="button" onClick={go("add payment method")} disabled={!live} className={BUTTON}>
            Add payment method
          </button>
        </div>

        <div className="mt-4 border-t border-line/[0.08]">
          {methods.length ? (
            methods.map((m) => <CardRow key={m.id} method={m} onUpdate={go(`update ${m.id}`)} onMenu={(a) => go(`${a} ${m.id}`)()} />)
          ) : (
            <p className="py-4 text-fs-14 leading-fs-22 text-quiet">No payment method yet.</p>
          )}
        </div>
      </section>
    </>
  );
}

function CardRow({ method, onUpdate, onMenu }: { method: PaymentMethod; onUpdate: () => void; onMenu: (action: string) => void }) {
  const name = `${BRAND_LABEL[method.brand]} •••• ${method.last4}`;
  return (
    <div className="flex min-h-[64px] items-center gap-3 border-b border-line/[0.08] py-3 last:border-b-0">
      <BrandMark brand={method.brand} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 text-fs-14 leading-fs-22 text-fore">
          <span className="truncate tabular-nums">{name}</span>
          {method.isDefault ? <span className="shrink-0 rounded-[6px] bg-line/[0.07] px-1.5 py-px text-fs-12 leading-fs-18 text-fore-3">Default</span> : null}
        </div>
        <div className="text-fs-14 leading-fs-22 text-quiet tabular-nums">Expires {expiryText(method)}</div>
      </div>
      {method.isDefault ? (
        <button type="button" onClick={onUpdate} className={BUTTON}>
          Update
        </button>
      ) : (
        <Dropdown
          label={`Options for ${name}`}
          kind="menu"
          align="right"
          width={180}
          groups={[{ items: [{ id: "default", label: "Make default" }, { id: "remove", label: "Remove", danger: true }] }]}
          onSelect={onMenu}
          button={({ open, props }) => (
            <button
              {...props}
              aria-label={`Options for ${name}`}
              className={`flex h-[30px] w-[30px] items-center justify-center rounded-[8px] text-fore-3 transition-colors hover:bg-line/[0.06] hover:text-fore ${FOCUS} ${open ? "bg-line/[0.06] text-fore" : ""}`}
            >
              <MoreHorizontal width={16} height={16} strokeWidth={1.5} aria-hidden />
            </button>
          )}
        />
      )}
    </div>
  );
}

/** A small card-shaped mark per brand, on a white tile in both themes like a printed card logo. */
function BrandMark({ brand }: { brand: CardBrand }) {
  return (
    <span className="flex h-[26px] w-[38px] shrink-0 items-center justify-center rounded-[5px] border border-line/[0.12] bg-white" aria-hidden>
      {brand === "mastercard" ? (
        <svg width="24" height="15" viewBox="0 0 24 15">
          <circle cx="8" cy="7.5" r="7" fill="#EB001B" />
          <circle cx="16" cy="7.5" r="7" fill="#F79E1B" />
          <path d="M12 1.76a7 7 0 0 1 0 11.48a7 7 0 0 1 0-11.48Z" fill="#FF5F00" />
        </svg>
      ) : brand === "visa" ? (
        <span className="text-[11px] font-bold italic tracking-[0.02em] text-[#1A1F71]">VISA</span>
      ) : brand === "amex" ? (
        <span className="text-[9px] font-bold tracking-[0.04em] text-[#2E77BC]">AMEX</span>
      ) : (
        <span className="h-[3px] w-[22px] rounded-full bg-black/25" />
      )}
    </span>
  );
}
