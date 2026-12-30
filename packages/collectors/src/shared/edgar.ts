/**
 * SEC EDGAR filings as text: accession numbers and times, the filing header,
 * documents as readable paragraphs, press releases, Schedule 13D, headlines,
 * and the CIK to ticker map. Used by the filings collector and by the
 * analysis that reads a filing. Pure.
 */

/** Filing row ids are FILING_ID_BASE + the accession's digits; Finnhub article ids stay far below. */
export const FILING_ID_BASE = 1_000_000_000_000_000;
const ARCHIVES = "https://www.sec.gov/Archives/edgar/data/";
const SUMMARY_CHARS = 700;


export const is13D = (form: string) => /^(SC 13D|SCHEDULE 13D)/.test(form);

/* ------------------------------------------------------------------ words */

/** 8-K items in plain words, for headlines. */
export const ITEM_WORDS: Record<string, string> = {
  "1.01": "Entry into a Material Agreement",
  "1.02": "Termination of a Material Agreement",
  "1.03": "Bankruptcy or Receivership",
  "1.04": "Mine Safety Violations",
  "1.05": "Material Cybersecurity Incident",
  "2.01": "Completion of an Acquisition or Disposition",
  "2.02": "Results of Operations",
  "2.03": "New Debt or Financial Obligation",
  "2.04": "Acceleration of a Financial Obligation",
  "2.05": "Exit or Restructuring Costs",
  "2.06": "Material Impairment",
  "3.01": "Delisting or Listing Rule Notice",
  "3.02": "Unregistered Sale of Equity Securities",
  "3.03": "Change to Shareholder Rights",
  "4.01": "Change of Auditor",
  "4.02": "Prior Financial Statements No Longer Reliable",
  "5.01": "Change in Control",
  "5.02": "Director or Officer Change",
  "5.03": "Charter or Bylaw Amendment",
  "5.04": "Benefit Plan Trading Suspension",
  "5.05": "Code of Ethics Change",
  "5.06": "Change in Shell Company Status",
  "5.07": "Shareholder Vote Results",
  "5.08": "Shareholder Director Nominations",
  "7.01": "Regulation FD Disclosure",
  "8.01": "Other Events",
  "9.01": "Financial Statements and Exhibits",
};

/** EDGAR header item titles ("ITEM INFORMATION: Unregistered Sales of Equity Securities") to item numbers. */
const ITEM_TITLES: [RegExp, string][] = [
  [/^entry into a material definitive/i, "1.01"],
  [/^termination of a material definitive/i, "1.02"],
  [/^bankruptcy or receivership/i, "1.03"],
  [/^mine safety/i, "1.04"],
  [/^material cybersecurity/i, "1.05"],
  [/^completion of acquisition/i, "2.01"],
  [/^results of operations/i, "2.02"],
  [/^creation of a direct financial/i, "2.03"],
  [/^triggering events/i, "2.04"],
  [/^costs associated with exit/i, "2.05"],
  [/^material impairments?/i, "2.06"],
  [/^notice of delisting/i, "3.01"],
  [/^unregistered sales? of equity/i, "3.02"],
  [/^material modifications? (to|of) rights/i, "3.03"],
  [/^changes? in registrant.s certifying/i, "4.01"],
  [/^non-reliance/i, "4.02"],
  [/^changes? in control/i, "5.01"],
  [/^departure of directors/i, "5.02"],
  [/^amendments? to articles/i, "5.03"],
  [/^temporary suspension of trading/i, "5.04"],
  [/^amendments? to (the )?registrant.s code of ethics/i, "5.05"],
  [/^change in shell company/i, "5.06"],
  [/^submission of matters/i, "5.07"],
  [/^shareholder (director )?nominations/i, "5.08"],
  [/^regulation fd/i, "7.01"],
  [/^other events/i, "8.01"],
  [/^financial statements and exhibits/i, "9.01"],
];

export function itemNumber(title: string): string | null {
  const t = title.trim();
  const direct = /^(?:item\s*)?(\d\.\d{2})\b/i.exec(t);
  if (direct) return direct[1]!;
  for (const [re, n] of ITEM_TITLES) if (re.test(t)) return n;
  return null;
}

/** "SCHEDULE 13D/A" -> "13D/A" for headlines; other forms as filed. */
export function shortForm(form: string): string {
  return form.replace(/^(SCHEDULE|SC) 13D/, "13D");
}

/** What a non-8-K form is, in words. */
export function formWords(form: string): string {
  const amended = form.endsWith("/A");
  const base = form.replace(/\/A$/, "");
  switch (base) {
    case "8-K":
      return amended ? "Amended Current Report" : "Current Report";
    case "6-K":
      return amended ? "Amended Report of a Foreign Issuer" : "Report of a Foreign Issuer";
    case "SCHEDULE 13D":
    case "SC 13D":
      return amended ? "Amended Stake Filing (5% or More)" : "Stake of 5% or More";
    case "S-1":
    case "F-1":
      return amended ? "Amended Registration Statement for an Offering" : "Registration Statement for an Offering";
    case "S-3":
    case "F-3":
      return amended ? "Amended Shelf Registration" : "Shelf Registration";
    case "S-3ASR":
    case "F-3ASR":
      return "Automatic Shelf Registration";
    case "424B1":
    case "424B4":
      return "Final Prospectus for an Offering";
    case "424B5":
      return "Prospectus Supplement for an Offering";
    case "424B3":
      return "Prospectus Supplement";
    case "424B7":
      return "Prospectus for a Resale by Selling Holders";
    case "425":
      return "Merger or Deal Communication";
    case "SC TO-T":
      return amended ? "Amended Tender Offer" : "Tender Offer";
    case "SC 14D9":
      return amended ? "Amended Response to a Tender Offer" : "Company Response to a Tender Offer";
    default:
      return form;
  }
}

/** Item words for a headline: 9.01 left out, and 7.01 too when other items carry the news. */
export function headlineItems(items: string[]): string[] {
  const known = [...new Set(items)].filter((i) => ITEM_WORDS[i]).sort();
  let keep = known.filter((i) => i !== "9.01");
  if (keep.some((i) => i !== "7.01" && i !== "8.01")) keep = keep.filter((i) => i !== "7.01");
  return (keep.length ? keep : known).map((i) => ITEM_WORDS[i]!);
}

/** No em or en dashes and no runs of whitespace in stored headlines and summaries. */
export function plain(s: string): string {
  return s
    .replace(/\s*[—–]\s*/g, " - ")
    .replace(/[ \s]+/g, " ")
    .trim();
}

export type HeadlineInput = {
  ticker: string;
  company: string;
  form: string;
  items: string[];
  /** The press release title (8-K, 6-K, 425). */
  title?: string | null;
  /** Schedule 13D: who reports the stake, and the largest percent of class. */
  holder?: string | null;
  percent?: number | null;
};

/**
 * "ABEO 8-K: Entry into a Material Agreement; Unregistered Sale of Equity
 * Securities. Abeona Therapeutics Acquires ..." Pure.
 */
export function buildHeadline(h: HeadlineInput): string {
  const head = `${h.ticker} ${shortForm(h.form)}`;
  let what: string;
  if (/^8-K/.test(h.form) && h.items.length) what = headlineItems(h.items).join("; ");
  else if (is13D(h.form) && h.holder) {
    const pct = h.percent !== null && h.percent !== undefined && Number.isFinite(h.percent) ? ` (${h.percent}%)` : "";
    what = h.form.endsWith("/A") ? `${h.holder} amends its stake filing${pct}` : `${h.holder} reports a stake of 5% or more${pct}`;
  } else what = formWords(h.form);
  const title = h.title ? plain(h.title).replace(/[.\s]+$/, "") : "";
  const tail = title ? `. ${title}` : h.company && !(is13D(h.form) && h.holder) ? ` (${h.company})` : "";
  const out = plain(`${head}: ${what}${tail}`);
  return out.length > 320 ? `${out.slice(0, 317).replace(/\s+\S*$/, "")}...` : out;
}

/* ------------------------------------------------------------------ accession numbers and times */

/** "0001493152-26-050606" -> 1149315226050606, or null for a malformed accession. */
export function filingId(accession: string): number | null {
  const m = /^(\d{10})-(\d{2})-(\d{6})$/.exec(accession.trim());
  if (!m) return null;
  const n = BigInt(FILING_ID_BASE) + BigInt(`${m[1]}${m[2]}${m[3]}`);
  return n <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(n) : null;
}

export function filingFolder(cik: string, accession: string): string {
  return `${ARCHIVES}${Number(cik)}/${accession.replace(/-/g, "")}/`;
}

export function filingIndexUrl(cik: string, accession: string): string {
  return `${filingFolder(cik, accession)}${accession}-index.htm`;
}

const nyParts = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

function nyOffsetMs(ms: number): number {
  const p: Record<string, number> = {};
  for (const part of nyParts.formatToParts(ms)) if (part.type !== "literal") p[part.type] = Number(part.value);
  return Date.UTC(p.year!, p.month! - 1, p.day!, p.hour! % 24, p.minute!, p.second!) - ms;
}

/** A New York wall-clock time as a UTC Date. */
export function nyTime(y: number, mo: number, d: number, h = 0, mi = 0, s = 0): Date {
  const wall = Date.UTC(y, mo - 1, d, h, mi, s);
  let t = wall - nyOffsetMs(wall);
  t = wall - nyOffsetMs(t);
  return new Date(t);
}

/** "20261109063034" (EDGAR acceptance time, New York) -> Date. */
export function parseAcceptance(s: string): Date | null {
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(s.trim());
  return m ? nyTime(+m[1]!, +m[2]!, +m[3]!, +m[4]!, +m[5]!, +m[6]!) : null;
}

/** Today's date in New York, "YYYY-MM-DD". */
export function nyToday(ms = Date.now()): string {
  return new Date(ms + nyOffsetMs(ms)).toISOString().slice(0, 10);
}

/* ------------------------------------------------------------------ text */

const ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“",
  mdash: "—", ndash: "–", hellip: "…", copy: "©", reg: "®", trade: "™", euro: "€", pound: "£", cent: "¢", deg: "°", middot: "·", bull: "•",
  thinsp: " ", ensp: " ", emsp: " ", zwnj: "", zwj: "", shy: "",
  times: "×", sect: "§", para: "¶", frac12: "½", frac14: "¼", frac34: "¾", eacute: "é", egrave: "è", uuml: "ü", ouml: "ö", auml: "ä", ccedil: "ç", ntilde: "ñ",
};

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d*);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

/** An EDGAR HTML or iXBRL document as text blocks (paragraphs, table rows, headings), in order. Pure. */
export function htmlBlocks(html: string): string[] {
  let s = html;
  // An exhibit read from a full submission starts with its SGML wrapper.
  const text = /<TEXT>/i.exec(s.slice(0, 2000));
  if (text) s = s.slice(text.index + text[0].length);
  s = s
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|head|title)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<ix:header\b[\s\S]*?<\/ix:header>/gi, " ")
    .replace(/\s+/g, " ")
    .replace(/<(br|hr)\b[^>]*>/gi, "\n")
    .replace(/<\/?(p|div|tr|li|h[1-6]|table|ul|ol|center|blockquote|section|article|pre|dt|dd)\b[^>]*>/gi, "\n")
    .replace(/<\/?(td|th)\b[^>]*>/gi, " ")
    .replace(/<[^>]+>/g, "");
  return decodeEntities(s)
    .split("\n")
    .map((l) => l.replace(/[ \s]+/g, " ").trim())
    .filter((l) => l && !/^(\d{1,3}|-\s*\d{1,3}\s*-|page \d+( of \d+)?|table of contents|\*+|_+)$/i.test(l));
}

const SENTENCE_END = /[.!?]["”’)]?$|[.!?]["”’)]?\s/;
const SKIP_LEAD = /^(forward[- ]looking|safe harbor|cautionary|about\b|the information in this|this (press release|communication|current report|report on form)|in connection with the proposed|important (additional )?information|additional information|no offer or solicitation|participants in the solicitation|investor (relations|contact)|media contact)/i;
const SKIP_TITLE = /^(exhibit\b|ex-\d|(press|news) release\b|for (immediate )?release|contacts?\b|investors?\b|media\b|source\b|\(?(nasdaq|nyse)\b|form \d|united states|securities and exchange commission|washington,? d\.?c|page \d)/i;

/** Contact blocks, 425 legends and similar lines that sit above a press release title. */
const NOT_TITLE =
  /(vice president|investor relations|public relations|@|\(\d{3}\)\s*\d{3}|\d{3}[-.]\d{3}[-.]\d{4}|^filed by\b|pursuant to rule|^subject company|commission file|^\(?registrant|^[^,]{2,60},? (inc|corp|corporation|ltd|limited|plc|llc|co|holdings|n\.v|s\.a)\.?$|\b(suite|drive|street|avenue|road|blvd|boulevard|parkway)\b.*\d|\b\d{5}(-\d{4})?$)/i;

/** Words whose period does not end a sentence ("LiveOne, Inc. (the Company)", "the U.S. Securities"). */
const ABBREVIATION = /(?:^|[\s(])(inc|corp|co|ltd|llc|plc|mr|mrs|ms|dr|st|no|nos|vs|jr|sr|approx|fig|ex|u\.s|l\.p|n\.v|s\.a|e\.g|i\.e|[a-z])\.$/i;

/**
 * The index just past the last sentence end within the first `limit`
 * characters of `text`, or -1: a . ! or ? (and any closing quote) followed by
 * whitespace and a capital, digit or opening quote, or by the end of the text,
 * and not an abbreviation's period. Pure.
 */
export function lastSentenceEnd(text: string, limit = text.length): number {
  const cut = text.slice(0, limit);
  let end = -1;
  for (const m of cut.matchAll(/[.!?]["”’)]?(?=\s+["“‘(]?[A-Z0-9$]|\s*$)/g)) {
    const at = m.index! + m[0].length;
    if (at === cut.length && limit < text.length && !/^\s/.test(text.slice(at))) continue;
    if (m[0][0] === "." && ABBREVIATION.test(cut.slice(Math.max(0, m.index! - 8), m.index! + 1))) continue;
    end = at;
  }
  return end;
}

/** Clip at a sentence end at or before `max` characters; never mid-sentence. */
export function sentenceClip(s: string, max: number): { text: string; clipped: boolean } {
  const t = s.trim();
  if (t.length <= max) return { text: t, clipped: false };
  const end = lastSentenceEnd(t, max + 1);
  if (end > 40) return { text: t.slice(0, end), clipped: true };
  return { text: `${t.slice(0, max).replace(/\s+\S*$/, "")}...`, clipped: true };
}

/** A press release's title and first meaningful paragraph. Pure. */
export function pressRelease(blocks: string[]): { title: string | null; lead: string | null } {
  const leadAt = blocks.findIndex((b, i) => i < 400 && b.length >= 140 && SENTENCE_END.test(b) && !SKIP_LEAD.test(b));
  let title: string | null = null;
  const end = Math.min(leadAt === -1 ? Math.min(blocks.length, 25) : leadAt, 40);
  const titleLike = (b: string) =>
    !SKIP_TITLE.test(b) && !NOT_TITLE.test(b) && !/^[-–—•·*]/.test(b) && !/^[A-Z][a-z]+\.? \d{1,2}, \d{4}$/.test(b) && b.replace(/[^A-Za-z]/g, "").length >= b.length * 0.5;
  for (let i = 0; i < end; i++) {
    const b = blocks[i]!;
    if (b.length < 20 || b.length > 300 || !titleLike(b)) continue;
    title = b;
    // A title broken over two or three lines: join while it dangles ("... in the Third" + "Quarter of 2026").
    for (let j = i + 1; j < end && j <= i + 2; j++) {
      const next = blocks[j]!;
      const dangling =
        /\b(the|of|and|in|for|to|with|a|an|on|at|by|its|from|as|&|first|second|third|fourth|fiscal|utilizing|using|including|following|featuring|following)$/i.test(title) ||
        /^[a-z]/.test(next) ||
        /^(quarter|year|half|of|and|for|to|in|with|at|on|by)\b/i.test(next);
      if (!dangling || /[.!?:]$/.test(title) || next.length > 200 || !titleLike(next) || title.length + next.length > 300) break;
      title = `${title} ${next}`;
    }
    break;
  }
  const lead = leadAt === -1 ? null : sentenceClip(blocks[leadAt]!, SUMMARY_CHARS).text;
  return { title, lead };
}

const ITEM_HEAD = /^item\s*(\d\.\d{2})\b/i;

/** The first paragraph under an 8-K's first item other than 9.01. Pure. */
export function itemLead(blocks: string[]): string | null {
  let inItem = false;
  for (const b of blocks) {
    const head = ITEM_HEAD.exec(b);
    if (head) {
      inItem = head[1] !== "9.01";
      // Some filers put the item heading and its text in one block.
      const rest = b.replace(/^item\s*\d\.\d{2}\.?\s*[^.]{0,140}?\.\s*/i, "");
      if (inItem && rest.length >= 120 && rest !== b) return sentenceClip(rest, SUMMARY_CHARS).text;
      continue;
    }
    if (inItem && b.length >= 80 && !SKIP_LEAD.test(b)) return sentenceClip(b, SUMMARY_CHARS).text;
  }
  return null;
}

const COVER = /^(indicate by check mark|if the only securities|if this form|if an emerging growth|the registrant hereby amends|subject to completion|as filed with the securities|approximate date of commencement|if any of the securities being registered|if this form is|the registrant hereby amends|the information in this (preliminary )?prospectus|neither the securities and exchange commission|calculation of (the )?registration fee|pursuant to rule|check the appropriate box|large accelerated filer|if an emerging growth|securities act of 1933|copies to|\(?(exact name|address|telephone|name, address))/i;
const OFFERING = /\b(we are offering|are offering|is offering|this prospectus relates|selling (stock|share|security)holders?|resale|offer(ing)? (of )?up to|shares of (our )?(common|ordinary|class)|public offering|private placement|pre-funded|warrants?|tender offer|merger|business combination|acquisition)\b/i;

/** The first paragraph that says what a registration, prospectus or other filing is about. Pure. */
export function genericLead(blocks: string[]): string | null {
  const body = blocks.slice(0, 600).filter((b) => b.length >= 140 && SENTENCE_END.test(b) && !COVER.test(b) && !SKIP_LEAD.test(b));
  const pick = body.find((b) => OFFERING.test(b)) ?? body[0];
  return pick ? sentenceClip(pick, SUMMARY_CHARS).text : null;
}

const xmlText = (s: string) => decodeEntities(s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();

function xmlAll(xml: string, tag: string): string[] {
  const out: string[] = [];
  for (const m of xml.matchAll(new RegExp(`<(?:\\w+:)?${tag}\\b[^>]*>([\\s\\S]*?)</(?:\\w+:)?${tag}>`, "g"))) out.push(xmlText(m[1]!));
  return out;
}

export type Schedule13D = { holders: string[]; percent: number | null; purpose: string | null; text: string };

/** A Schedule 13D's structured XML (EDGAR's 2024 format): reporting persons, the largest percent, Item 4 and a readable text. Pure. */
export function schedule13d(xml: string): Schedule13D {
  const holders = [...new Set(xmlAll(xml, "reportingPersonName").filter(Boolean))];
  const pcts = xmlAll(xml, "percentOfClass").map(Number).filter(Number.isFinite);
  const percent = pcts.length ? Math.max(...pcts) : null;
  const purpose = xmlAll(xml, "transactionPurpose")[0] || null;
  const section = (label: string, tags: string[]) => {
    const parts = tags.flatMap((t) => xmlAll(xml, t)).filter((p) => p.length > 0);
    return parts.length ? `${label}\n${parts.join("\n\n")}` : "";
  };
  const persons = xmlAll(xml, "reportingPersonInfo").length
    ? [...xml.matchAll(/<reportingPersonInfo\b[^>]*>([\s\S]*?)<\/reportingPersonInfo>/g)].map((m) => {
        const name = xmlAll(m[1]!, "reportingPersonName")[0] ?? "";
        const owned = xmlAll(m[1]!, "aggregateAmountOwned")[0] ?? "";
        const pct = xmlAll(m[1]!, "percentOfClass")[0] ?? "";
        return `${name}: ${owned ? `${Number(owned).toLocaleString("en-US")} shares` : "shares not given"}${pct ? `, ${pct}% of the class` : ""}`;
      })
    : [];
  const text = [
    `Issuer: ${xmlAll(xml, "issuerName")[0] ?? ""}. Class: ${xmlAll(xml, "securitiesClassTitle")[0] ?? ""}. Date of event: ${xmlAll(xml, "dateOfEvent")[0] ?? ""}.`,
    persons.length ? `Reporting persons\n${persons.join("\n")}` : "",
    section("Item 3. Source and amount of funds", ["fundsSource"]),
    section("Item 4. Purpose of transaction", ["transactionPurpose"]),
    section("Item 5. Interest in securities of the issuer", ["percentageOfClassSecurities", "numberOfShares", "transactionDesc"]),
    section("Item 6. Contracts, arrangements or understandings", ["contractDescription"]),
    section("Item 7. Exhibits", ["filedExhibits"]),
  ]
    .filter(Boolean)
    .join("\n\n");
  return { holders, percent, purpose: purpose ? sentenceClip(purpose, SUMMARY_CHARS).text : null, text };
}

/**
 * A filing document as readable text for Falcon AI: iXBRL and HTML stripped,
 * an 8-K's cover page skipped (the text starts at its first Item), a Schedule
 * 13D's XML laid out by item. Paragraphs are separated by blank lines. Pure.
 */
export function filingDocumentText(raw: string, opts: { form: string; primary: boolean }): string {
  const head = raw.slice(0, 500);
  if (!/<html\b/i.test(head) && (/^\s*<\?xml/i.test(head) || /<edgarSubmission\b/i.test(head))) {
    if (/schedule13D/i.test(head) || is13D(opts.form)) return schedule13d(raw).text;
    const leaves = [...raw.matchAll(/<(\w+)[^>]*>([^<]{40,})<\/\1>/g)].map((m) => decodeEntities(m[2]!).replace(/\s+/g, " ").trim());
    return leaves.join("\n\n");
  }
  let blocks = htmlBlocks(raw);
  if (opts.primary && /^8-K/.test(opts.form)) {
    const at = blocks.findIndex((b) => ITEM_HEAD.test(b));
    if (at > 0) blocks = blocks.slice(at);
    const sig = blocks.findIndex((b) => /^signatures?$/i.test(b));
    if (sig > 0) blocks = blocks.slice(0, sig);
  } else if (opts.primary) {
    // Registrations and prospectuses: start a few lines above the paragraph that says what is offered, past the cover's check boxes.
    const body = (b: string) => b.length >= 140 && SENTENCE_END.test(b) && !COVER.test(b) && !SKIP_LEAD.test(b);
    let at = blocks.findIndex((b, i) => i < 600 && body(b) && OFFERING.test(b));
    if (at === -1) at = blocks.findIndex(body);
    if (at > 0) blocks = blocks.slice(Math.max(0, at - 6));
  }
  return blocks.join("\n\n");
}

export type FilingDoc = { type: string; filename: string; description: string };
export type FilingHeader = {
  form: string | null;
  acceptedAt: Date | null;
  items: string[];
  parties: { role: string; name: string; cik: string }[];
  documents: FilingDoc[];
};

/** EDGAR's -index-headers.html (the SGML header and document list). Pure. */
export function parseHeader(html: string): FilingHeader {
  const text = decodeEntities(html.replace(/<!--[\s\S]*?-->/g, " ").replace(/<[^>]+>/g, ""));
  const acc = /<ACCEPTANCE-DATETIME>\s*(\d{14})/.exec(text)?.[1];
  const form = /CONFORMED SUBMISSION TYPE:\s*(.+)/.exec(text)?.[1]?.trim() ?? null;
  const items = [...text.matchAll(/ITEM INFORMATION:\s*(.+)/g)].map((m) => itemNumber(m[1]!)).filter((n): n is string => !!n);
  const parties: FilingHeader["parties"] = [];
  const sections = text.split(/\n\s*(FILER|SUBJECT COMPANY|FILED BY|REPORTING-OWNER|ISSUER):\s*\n/);
  for (let i = 1; i < sections.length; i += 2) {
    const body = sections[i + 1] ?? "";
    const name = /COMPANY CONFORMED NAME:\s*(.+)/.exec(body)?.[1]?.trim();
    const cik = /CENTRAL INDEX KEY:\s*(\d+)/.exec(body)?.[1];
    if (name && cik) parties.push({ role: sections[i]!, name, cik: String(Number(cik)) });
  }
  const documents: FilingDoc[] = [];
  for (const m of text.matchAll(/<DOCUMENT>([\s\S]*?)<\/DOCUMENT>/g)) {
    const d = m[1]!;
    const type = /<TYPE>([^\n<]+)/.exec(d)?.[1]?.trim();
    const filename = /<FILENAME>([^\n<]+)/.exec(d)?.[1]?.trim();
    if (type && filename) documents.push({ type, filename, description: /<DESCRIPTION>([^\n<]+)/.exec(d)?.[1]?.trim() ?? "" });
  }
  return { form, acceptedAt: acc ? parseAcceptance(acc) : null, items: [...new Set(items)], parties, documents };
}

/** CIKs whose tickers a filing is tagged with: a 13D's subject company only (not the investor filing it), else every party. */
export function taggedCiks(form: string, parties: { role: string; cik: string }[]): string[] {
  const pick = is13D(form) ? parties.filter((p) => /subject/i.test(p.role)) : parties;
  return [...new Set(pick.map((p) => p.cik))];
}

export type StoredDoc = { type: string; description: string; url: string };

/** The main document and up to four EX-99 exhibits (press releases, letters), as stored URLs. */
export function pickDocuments(form: string, folder: string, docs: FilingDoc[]): StoredDoc[] {
  const readable = (d: FilingDoc) => /\.(htm|html|txt|xml)$/i.test(d.filename) && !/\//.test(d.filename.replace(/^xsl[^/]+\//, ""));
  const primary = docs.find((d) => d.type === form && readable(d)) ?? docs.find(readable);
  const exhibits = docs.filter((d) => /^EX-99/i.test(d.type) && readable(d) && d !== primary).slice(0, 4);
  return [primary, ...exhibits].filter((d): d is FilingDoc => !!d).map((d) => ({ type: d.type, description: d.description, url: `${folder}${d.filename}` }));
}

/** True for a URL a stored filing may point at: an https page in EDGAR's archive. */
export function isEdgarArchiveUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && u.hostname === "www.sec.gov" && !u.port && !u.username && u.pathname.startsWith("/Archives/edgar/data/");
  } catch {
    return false;
  }
}

/** At most `max` bytes of a response body. */
export async function readCapped(res: Response, max: number): Promise<Uint8Array> {
  if (!res.body) return new Uint8Array(await res.arrayBuffer()).slice(0, max);
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    while (size < max) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      size += value.byteLength;
    }
  } finally {
    reader.cancel().catch(() => undefined);
  }
  const out = new Uint8Array(Math.min(size, max));
  let at = 0;
  for (const p of parts) {
    if (at >= out.length) break;
    const take = p.subarray(0, out.length - at);
    out.set(take, at);
    at += take.byteLength;
  }
  return out;
}

/* ------------------------------------------------------------------ CIK map */

/** cik -> [company name, tickers in the news universe]. */
export type CikMap = Record<string, [string, string[]]>;

/** SEC tickers ("BRK-B") in Finnhub's dotted form ("BRK.B"). */
const dotted = (t: string) => t.toUpperCase().replace(/-/g, ".");

/** company_tickers_exchange.json cut to `universe` (or to NYSE, Nasdaq, Cboe and Texas Stock Exchange listings when the universe is empty). Pure. */
export function buildCikMap(raw: { fields?: string[]; data?: unknown[][] }, universe: Set<string>): CikMap {
  const f = raw.fields ?? ["cik", "name", "ticker", "exchange"];
  const at = (k: string) => f.indexOf(k);
  const map: CikMap = {};
  for (const row of raw.data ?? []) {
    const cik = String(Number(row[at("cik")]));
    const ticker = dotted(String(row[at("ticker")] ?? ""));
    const exchange = String(row[at("exchange")] ?? "");
    if (!ticker || cik === "NaN") continue;
    if (universe.size ? !universe.has(ticker) : !/^(NYSE|Nasdaq|CBOE|TXSE)$/i.test(exchange)) continue;
    const entry = (map[cik] ??= [String(row[at("name")] ?? ""), []]);
    if (!entry[1].includes(ticker)) entry[1].push(ticker);
  }
  return map;
}

/** ticker -> company name from a CikMap (for tagging Finnhub articles). */
export function tickerNames(map: CikMap): Map<string, string> {
  const out = new Map<string, string>();
  for (const [name, tickers] of Object.values(map)) for (const t of tickers) if (!out.has(t)) out.set(t, name);
  return out;
}

