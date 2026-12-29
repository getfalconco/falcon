/** What Falcon tells by email. The design is in packages/data-jobs/EMAILS.md. A kind here is also in the table demo_email_kinds and on the privacy page. */
/** `of` stands after "Stop". */
export const KINDS = {
  trades: { name: "Trades of your workflows", words: "When one of them bought, shorted or closed something", of: "emails about trades" },
  notices: { name: "Notices of your workflows", words: "When an event reached “Only notify me”", of: "emails with notices" },
  companies: { name: "Important events", words: "When a company you follow or hold filed something important", of: "emails about companies" },
  letter: { name: "A letter on Saturday", words: "What your workflows did in the week, and what comes in the next", of: "the Saturday letter" },
} as const;
export type Kind = keyof typeof KINDS;
export const ALL_KINDS = Object.keys(KINDS) as Kind[];
export const isKind = (value: unknown): value is Kind => typeof value === "string" && Object.hasOwn(KINDS, value);

/** The server setting FALCON_EMAILS. Until it is "on", for the job on Railway may not run yet, the app says nothing of emails. */
export const emailsAreOn = (env: Readonly<Record<string, string | undefined>>) => env.FALCON_EMAILS?.trim().toLowerCase() === "on";

/** Open without an account: the page that a link in every mail leads to. */
export const STOP_PATH = "/emails/stop";
export const stopPath = (code: string, kinds: Kind[]) => `${STOP_PATH}?t=${code}&k=${kinds.join(".")}`;

/** What such an address asks for, or null when it is none of ours. It says nothing about whether somebody has this code. */
export function readStop(query: URLSearchParams): { code: string; kinds: Kind[] } | null {
  const code = query.get("t") ?? "";
  const kinds = [...new Set((query.get("k") ?? "").split("."))].filter(isKind);
  return /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(code) && kinds.length > 0 ? { code, kinds } : null;
}

/** A time zone that this server knows, in letters that the table takes. */
export function isZone(zone: unknown): zone is string {
  if (typeof zone !== "string" || zone.length > 64 || !/^[A-Za-z][A-Za-z0-9_+-]*(\/[A-Za-z0-9_+-]+){0,2}$/.test(zone)) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}
