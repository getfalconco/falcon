/**
 * An email from what waits for somebody: a plain HTML page and the same as text. No picture, no font and no style is
 * loaded from anywhere, so nobody learns whether it was opened. Every link leads to Falcon or to SEC.
 */
import { APP_URL } from "@/lib/app-host";
import { ALL_KINDS, KINDS, stopPath, type Kind } from "./kinds";
import type { Entry, Item, Letter } from "./tell";
import { dayWords } from "./words";

export type Mail = { subject: string; html: string; text: string; headers: Record<string, string> };
type Part = { /** None when it is the title of the mail. */ heading?: string; note?: string; entries: Entry[]; /** Not shown any more. */ more?: number };

/** So many things are in one mail, and in one part of the letter. The rest is in the app. */
const MOST = 12;

const isLetter = (item: Item): item is Letter => "did" in item;
const tidy = (text: string) => text.replace(/[\s\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ").trim();
const cut = (text: string, most: number) => (text.length <= most ? text : `${text.slice(0, most - 3).trimEnd()}...`);
const escaped = (text: string) => tidy(text).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const HEADINGS: Record<Exclude<Kind, "letter">, string> = { companies: "Companies you follow or hold", trades: "Your workflows traded", notices: "Notices of your workflows" };
const pathName = (path: string) => (path.startsWith("/company/") ? "Company in Falcon" : path.startsWith("/workflows") ? "Workflow in Falcon" : "Open Falcon");

function partsOf(waiting: { kind: Kind; item: Item }[]): { title: string; subject: string; parts: Part[] } {
  const letter = waiting.map((w) => w.item).find(isLetter);
  if (letter) {
    const days = letter.from === letter.through ? dayWords(letter.through) : `${dayWords(letter.from)} to ${dayWords(letter.through)}`;
    const parts = [
      { heading: "What your workflows did", note: `Counted from ${days}.`, entries: letter.did },
      { heading: "What comes next week", entries: letter.next },
    ];
    return { title: "Your week in Falcon", subject: "Your week in Falcon", parts: parts.flatMap((p) => (p.entries.length > 0 ? [{ ...p, entries: p.entries.slice(0, MOST), more: Math.max(0, p.entries.length - MOST) }] : [])) };
  }
  let left = MOST;
  const parts = (["companies", "trades", "notices"] as const).flatMap((kind): Part[] => {
    const all = waiting.flatMap((w) => (w.kind === kind ? [w.item as Entry] : []));
    const entries = all.slice(0, left);
    left -= entries.length;
    return all.length > 0 ? [{ heading: HEADINGS[kind], entries, more: all.length - entries.length }] : [];
  });
  const first = parts.flatMap((p) => p.entries)[0].title;
  const others = waiting.length - 1;
  const title = parts.length > 1 ? `${waiting.length} things from Falcon` : parts[0].heading!;
  if (parts.length === 1) delete parts[0].heading;
  return { title, subject: others > 0 ? `${cut(tidy(first), 90)}, and ${others} more` : cut(tidy(first), 110), parts };
}

const FONT = "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const [BLACK, GRAY, LINE] = ["#1a1a1a", "#5c5c5c", "#e4e4e0"];
const link = (href: string, words: string, color = BLACK) => `<a href="${href.replaceAll("&", "&#38;").replaceAll('"', "%22")}" style="color:${color};text-decoration:underline">${escaped(words)}</a>`;

/** `code`: the one that switches off without signing in. */
export function mailOf(waiting: { kind: Kind; item: Item }[], code: string): Mail {
  const { title, subject, parts } = partsOf(waiting);
  const kinds = ALL_KINDS.filter((k) => waiting.some((w) => w.kind === k));
  const stop = (of: Kind[]) => APP_URL + stopPath(code, of);
  const why = "You switched these emails on in Falcon. The trades are virtual, and nothing here is advice.";
  const links = (e: Entry) => [...(e.sec ? [{ href: e.sec, words: "Filing at SEC" }] : []), { href: APP_URL + e.path, words: pathName(e.path) }];
  const more = (n: number) => `And ${n.toLocaleString("en-US")} more, in Falcon.`;

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light only">
<meta name="supported-color-schemes" content="light only">
<title>${escaped(subject)}</title>
</head>
<body style="margin:0;padding:0;background:#f1f1ee;color-scheme:light only">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f1f1ee"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid ${LINE};border-radius:12px"><tr><td style="padding:28px 24px;${FONT};font-size:15px;line-height:22px;color:${BLACK};text-align:left;overflow-wrap:anywhere">
<div style="font-size:14px;font-weight:600;color:${GRAY}">Falcon</div>
<h1 style="margin:8px 0 0;font-size:21px;line-height:28px;font-weight:600;color:${BLACK}">${escaped(title)}</h1>
${parts
  .map(
    ({ heading, note, entries, more: rest }) => `${heading ? `<h2 style="margin:28px 0 0;padding:0 0 8px;border-bottom:1px solid ${LINE};font-size:13px;line-height:18px;font-weight:600;color:${GRAY}">${escaped(heading)}</h2>
` : ""}${note ? `<p style="margin:10px 0 0;font-size:13px;line-height:19px;color:${GRAY}">${escaped(note)}</p>\n` : ""}${entries
      .map(
        (e) => `<div style="margin:14px 0 0"><div style="font-weight:600">${escaped(e.title)}</div>
<div style="color:${GRAY}">${escaped(e.text)}</div>
<div style="margin:3px 0 0;font-size:13px">${links(e).map((l) => link(l.href, l.words)).join("&nbsp;&nbsp;&nbsp; ")}</div></div>`,
      )
      .join("\n")}${rest ? `\n<p style="margin:14px 0 0;color:${GRAY}">${more(rest)}</p>` : ""}`,
  )
  .join("\n")}
<div style="margin:30px 0 0;padding:16px 0 0;border-top:1px solid ${LINE};font-size:12px;line-height:19px;color:${GRAY}">
<p style="margin:0">${escaped(why)}</p>
<p style="margin:8px 0 0">${kinds.map((k) => link(stop([k]), `Stop ${KINDS[k].of}`, GRAY)).join("<br>")}<br>${link(stop(ALL_KINDS), "Stop all of these emails", GRAY)}<br>${link(`${APP_URL}/account`, "Choose what you get", GRAY)}</p>
</div>
</td></tr></table>
</td></tr></table>
</body>
</html>
`;

  const text = [
    title,
    ...parts.map(({ heading, note, entries, more: rest }) =>
      [...(heading ? [heading.toUpperCase()] : []), ...(note ? [note] : []), ...entries.map((e) => [tidy(e.title), tidy(e.text), ...links(e).map((l) => `${l.words}: ${l.href}`)].join("\n")), ...(rest ? [more(rest)] : [])].join("\n\n"),
    ),
    [why, ...kinds.map((k) => `Stop ${KINDS[k].of}: ${stop([k])}`), `Stop all of these emails: ${stop(ALL_KINDS)}`, `Choose what you get: ${APP_URL}/account`].join("\n"),
  ].join("\n\n\n");

  // RFC 8058: the mail program's own button posts to that address, and it switches off the kinds of this mail.
  return { subject, html, text: `${text}\n`, headers: { "List-Unsubscribe": `<${stop(kinds)}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } };
}
