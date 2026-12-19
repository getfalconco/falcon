/**
 * What Settings > Billing shows: the member's plan and saved payment methods.
 *
 * Falcon takes no payments today (early access, see the Terms' "Fees and
 * plans"): there is no payment provider, no plan table and no card on file,
 * so every member gets EARLY_ACCESS. When a provider arrives, memberBilling()
 * is the one place to change: ask a server route for the member's plan,
 * renewal date and cards (read from the provider, never stored card numbers),
 * and the provider's own page for changes as portalUrl.
 *
 * PREVIEW_SAMPLE fills the page in the preview (/app?preview=1, no account)
 * so the layout can be seen. It is never shown to a signed-in member.
 */

export type CardBrand = "mastercard" | "visa" | "amex" | "other";

export type PaymentMethod = {
  id: string;
  brand: CardBrand;
  last4: string;
  expMonth: number;
  expYear: number;
  isDefault: boolean;
};

export type Billing = {
  plan: {
    name: string;
    /** One line on what the plan gives. */
    description: string;
    /** "YYYY-MM-DD" of the next renewal; null when nothing renews. */
    renewsOn: string | null;
  };
  methods: PaymentMethod[];
  /** The provider's own page for changing the plan and cards; null while there is no billing. */
  portalUrl: string | null;
};

export const EARLY_ACCESS: Billing = {
  plan: { name: "Early access", description: "All of Falcon, free while Falcon is in early access.", renewsOn: null },
  methods: [],
  portalUrl: null,
};

export const PREVIEW_SAMPLE: Billing = {
  plan: { name: "Pro plan", description: "Higher Falcon AI limits and new features first.", renewsOn: "2027-01-08" },
  methods: [
    { id: "sample-1", brand: "mastercard", last4: "0019", expMonth: 1, expYear: 2029, isDefault: true },
    { id: "sample-2", brand: "visa", last4: "4242", expMonth: 8, expYear: 2027, isDefault: false },
  ],
  portalUrl: null,
};

/** The signed-in member's billing. Early access for everyone until a provider is connected. */
export async function memberBilling(): Promise<Billing> {
  return EARLY_ACCESS;
}

export const BRAND_LABEL: Record<CardBrand, string> = { mastercard: "Mastercard", visa: "Visa", amex: "American Express", other: "Card" };

/** "2027-01-08" as "Jan 8, 2027", read as a calendar date (no time zone shift). */
export function renewalText(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  return Number.isFinite(d.getTime()) ? d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : day;
}

/** "01/2029". */
export function expiryText(m: PaymentMethod): string {
  return `${String(m.expMonth).padStart(2, "0")}/${m.expYear}`;
}
