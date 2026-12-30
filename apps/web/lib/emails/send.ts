/** Hands one mail to Resend (https://resend.com/docs/api-reference/emails/send-email), or writes it into a folder. No address, no key and no answer's own words are ever in an error or a log. */
import { mkdir, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Mail } from "./mail";

export type Outgoing = Mail & { id: string; to: string };
/** "back": surely not sent, and it can be tried in a later run. "left": nobody can say, or it would be refused again. */
export type Sent = { did: "sent" | "back" | "left"; why?: string };
export type Sender = (mail: Outgoing) => Promise<Sent>;

const URL = "https://api.resend.com/emails";
const PATIENCE = 15_000;
/** Our key, our domain or a limit: the next mail would get the same answer. */
const OURS = [401, 403, 429];
/** The request never left. */
const NOWHERE = ["ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED"];

export function resend(key: string, from: string, http: typeof fetch = fetch, pause = 2_000): Sender {
  return async ({ id, to, subject, html, text, headers }) => {
    const ask = () =>
      http(URL, {
        method: "POST",
        // The same key again within a day is the same mail for them.
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "User-Agent": "Falcon", "Idempotency-Key": id },
        body: JSON.stringify({ from, to: [to], subject, html, text, headers }),
        redirect: "error",
        signal: AbortSignal.timeout(PATIENCE),
      }).then(
        (r) => r.status,
        (e: { cause?: { code?: string } }) => (NOWHERE.includes(e.cause?.code ?? "") ? -1 : 0),
      );
    let status = await ask();
    let unsure = false;
    if (status <= 0 || status >= 500) {
      unsure = status !== -1;
      await new Promise((resolve) => setTimeout(resolve, pause));
      status = await ask();
    }
    if (status >= 200 && status < 300) return { did: "sent" };
    const why = status > 0 ? `HTTP ${status}` : "no answer";
    return { did: !unsure && (status === -1 || OURS.includes(status)) ? "back" : "left", why };
  };
}

/** Writes 01-your-week-in-falcon.html and .txt instead. The text begins with the lines that a mail program would get. */
export function intoFolder(folder: string): Sender {
  return async ({ to, subject, html, text, headers }) => {
    await mkdir(folder, { recursive: true });
    const n = (await readdir(folder)).filter((file) => file.endsWith(".txt")).length + 1;
    const name = `${String(n).padStart(3, "0")}-${subject.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 60).replace(/-$/, "")}`;
    await writeFile(path.join(folder, `${name}.html`), html);
    await writeFile(path.join(folder, `${name}.txt`), `${[["To", to], ["Subject", subject], ...Object.entries(headers)].map(([k, v]) => `${k}: ${v}`).join("\n")}\n\n${text}`);
    return { did: "sent" };
  };
}
