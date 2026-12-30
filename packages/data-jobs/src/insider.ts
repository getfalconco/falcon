/**
 * What directors, officers and holders of over 10% bought and sold, from SEC's quarterly files of Form 4.
 *
 * The files have the day of a filing, not its time. SEC takes these forms until 22:00 New York and dates them that
 * day, so 22:00 is when a row counts as known. The quarter that is still running is not there: its filings are read
 * one by one into the same tables, and the same rules go over both. `through` says where the data ends, and a day
 * after it is unknown, not quiet.
 */

import fs from "node:fs";
import zlib from "node:zlib";
import { addDays, isFilingDay, nyInstant } from "./calendar.ts";
import { Stop, dayIndex, get, getBytes, why } from "./sec-list.ts";

export const ROLES = ["CEO", "CFO", "Officer", "Director", "10% owner"] as const;
export type Role = (typeof ROLES)[number];
export type Insider = { cik: number; day: string; side: 0 | 1; value: number; role: Role; planned: boolean; accession: string; /** Who it is about, by SEC's number: the same one for all filings of a person. */ person: string };
type Row = Record<string, string>;
export type Tables = { submissions: readonly Row[]; owners: readonly Row[]; trades: readonly Row[] };

const FIRST_QUARTER = "2024q3";
const FOLDERS = ["structureddata", "datastandardsinnovation"];
/** A report later than this tells an old story; the rules ask for two days. */
const LATE_DAYS = 30;
/** Against the share's close on the day of the trade: outside of this it is another share, another currency or a typing error. */
const PRICE_OFF = 3;
/** Against the dollars usually traded in a day: more is a private deal, or shares counted at the price of an ADS. */
const TOO_MUCH = 200;
/** From this many dollars on, the same shares at the same price on the same day are one trade, whoever reports it. */
const ONE_TRADE = 100_000;

/** The files inside a zip. Only what SEC's need: no encryption, no zip64. */
export function unzip(zip: Buffer, wanted: ReadonlySet<string>): Map<string, Buffer> {
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
  if (end < 0) throw new Error("not a whole zip file");
  const out = new Map<string, Buffer>();
  let at = zip.readUInt32LE(end + 16);
  for (let n = zip.readUInt16LE(end + 10); n > 0; n--) {
    const [method, size, name, extra, comment, start] = [zip.readUInt16LE(at + 10), zip.readUInt32LE(at + 20), zip.readUInt16LE(at + 28), zip.readUInt16LE(at + 30), zip.readUInt16LE(at + 32), zip.readUInt32LE(at + 42)];
    const file = zip.toString("utf8", at + 46, at + 46 + name);
    if (wanted.has(file)) {
      const from = start + 30 + zip.readUInt16LE(start + 26) + zip.readUInt16LE(start + 28);
      const body = zip.subarray(from, from + size);
      out.set(file, method === 0 ? body : zlib.inflateRawSync(body));
    }
    at += 46 + name + extra + comment;
  }
  return out;
}

/** Tab-separated, the names in the first line. Pure. */
export function table(text: string): Row[] {
  const [head, ...lines] = text.split(/\r?\n/);
  const names = head!.split("\t");
  return lines.filter(Boolean).map((l) => Object.fromEntries(l.split("\t").map((v, i) => [names[i]!, v])));
}

const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
/** 31-JUL-2026 as 2026-07-31. */
const iso = (s: string) => `${s.slice(7)}-${String(MONTHS.indexOf(s.slice(3, 6)) + 1).padStart(2, "0")}-${s.slice(0, 2)}`;

/** Words beside "CEO" that leave it the whole company's: "President & CEO", but not "CEO EMEA" or "CEO, Data". */
const BESIDE = /\b(?:co|and|the|of|a|president|pres|chair(?:man|woman|person)?|board|bd|bod|cob|director|dir|founder|cofounder|interim|acting|executive|exec|vice|deputy|secretary|sec|treasurer|chief|officer|off|principal|global|group|company|corporate|evp|svp|vp|senior|sr|financial|finance|accounting|operating|administrative|ceo|cfo|coo|cao)\b/gi;
const alone = (title: string) => title.replace(BESIDE, "").replace(/[^a-z]/gi, "") === "";
export function roleOf(relationship: string, title: string): Role | null {
  const officer = /Officer/.test(relationship);
  if (officer && alone(title) && /\bCEO\b|chief exec|principal exec/i.test(title)) return "CEO";
  if (officer && alone(title) && /\bCFO\b|chief fin|principal fin/i.test(title)) return "CFO";
  if (officer) return "Officer";
  if (/Director/.test(relationship)) return "Director";
  return /TenPercentOwner/.test(relationship) ? "10% owner" : null;
}

/**
 * One row per filing and side. Left out, and counted: corrections (4/A, what the public first read stays), yearly
 * Form 5, reports over 30 days late, other papers than the share, and a price that is missing or far from the market.
 * `close` is the share's printed close on a day, `usual` the dollars usually traded a day, null when not known.
 * `since` is the day of a company's first filing of any kind: before it nobody knows if its people report at all. Pure.
 */
export function insidersIn(tables: Iterable<Tables>, ciks: ReadonlySet<number>, close: (cik: number, day: string) => number | null, usual: (cik: number, day: string) => number | null = () => null): { rows: Insider[]; out: Record<string, number>; since: Map<number, string> } {
  const out: Record<string, number> = {};
  const skip = (why: string) => void (out[why] = (out[why] ?? 0) + 1);
  const sums = new Map<string, Insider>();
  /** Holders that act together often file the same trade each. For a small trade only the same shares left over give it away: directors do buy equal lots. */
  const told = new Map<string, string>();
  const since = new Map<number, string>();
  for (const { submissions, owners, trades } of tables) {
    const filing = new Map(submissions.map((s) => [s.ACCESSION_NUMBER!, s]));
    for (const s of submissions) {
      const [cik, day] = [Number(s.ISSUERCIK), iso(s.FILING_DATE!)];
      if (ciks.has(cik) && !(since.get(cik)! <= day)) since.set(cik, day);
    }
    const roles = new Map<string, Role>();
    const people = new Map<string, string>();
    for (const o of owners) {
      const role = roleOf(o.RPTOWNER_RELATIONSHIP ?? "", o.RPTOWNER_TITLE ?? "");
      const known = roles.get(o.ACCESSION_NUMBER!);
      if (!role || (known && ROLES.indexOf(role) >= ROLES.indexOf(known))) continue;
      roles.set(o.ACCESSION_NUMBER!, role);
      people.set(o.ACCESSION_NUMBER!, o.RPTOWNERCIK ? String(Number(o.RPTOWNERCIK)) : o.ACCESSION_NUMBER!);
    }
    const own = trades.flatMap((t) => {
      const f = filing.get(t.ACCESSION_NUMBER!);
      return f && ciks.has(Number(f.ISSUERCIK)) && (t.TRANS_CODE === "P" || t.TRANS_CODE === "S") ? [{ t, f, day: iso(f.FILING_DATE!) }] : [];
    });
    own.sort((a, b) => a.day.localeCompare(b.day) || a.t.ACCESSION_NUMBER!.localeCompare(b.t.ACCESSION_NUMBER!));
    for (const { t, f, day } of own) {
      const cik = Number(f.ISSUERCIK);
      const accession = t.ACCESSION_NUMBER!;
      const side = t.TRANS_CODE === "P" ? 0 : 1;
      const [shares, price, traded] = [Number(t.TRANS_SHARES), Number(t.TRANS_PRICEPERSHARE), iso(t.TRANS_DATE!)];
      const role = roles.get(accession);
      const market = close(cik, traded);
      if (f.DOCUMENT_TYPE !== "4") skip(f.DOCUMENT_TYPE === "5" ? "yearly Form 5" : "corrections");
      else if (t.TRANS_ACQUIRED_DISP_CD !== (side ? "D" : "A") || /^(?:1|true)$/i.test(t.EQUITY_SWAP_INVOLVED ?? "")) skip("not a plain trade");
      else if (/preferred|\bpref\b|preference|notes?\b|warrant|bond|debenture|\bRSUs?\b|option/i.test(t.SECURITY_TITLE ?? "")) skip("another paper than the share");
      else if (traded > day || traded < addDays(day, -LATE_DAYS)) skip("reported over 30 days late");
      else if (!(shares > 0 && price > 0)) skip("no price");
      else if (market && (price > market * PRICE_OFF || price < market / PRICE_OFF)) skip("price far from the market");
      else if (!role) skip("another role");
      else {
        const trade = [cik, traded, side, shares, price, shares * price < ONE_TRADE ? t.SHRS_OWND_FOLWNG_TRANS : ""].join(" ");
        if (told.has(trade) && told.get(trade) !== accession) {
          skip("told twice");
          continue;
        }
        told.set(trade, accession);
        const key = `${accession} ${side}`;
        const sum = sums.get(key);
        if (sum) sum.value += shares * price;
        else sums.set(key, { cik, day, side, value: shares * price, role, planned: /^(?:1|true)$/i.test(f.AFF10B5ONE ?? ""), accession, person: people.get(accession)! });
      }
    }
  }
  /** Or they file it in other pieces: then the sum is the same. */
  const summed = new Map<string, string>();
  const rows = [...sums.values()].filter((r) => {
    if (r.value >= ONE_TRADE) {
      const key = [r.cik, r.side, Math.round(r.value)].join(" ");
      const before = summed.get(key);
      summed.set(key, r.day);
      if (before && r.day <= addDays(before, 4)) {
        skip("told twice");
        return false;
      }
    }
    const day = usual(r.cik, r.day);
    if (day === null || r.value <= day * TOO_MUCH) return true;
    skip("filings far above what is traded");
    return false;
  });
  return { rows, out, since };
}

export const knownAt = (day: string) => nyInstant(day, 22 * 60) / 1000;

const next = (q: string) => (q.endsWith("4") ? `${Number(q.slice(0, 4)) + 1}q1` : `${q.slice(0, 5)}${Number(q[5]) + 1}`);
const lastDay = (q: string) => addDays(q.endsWith("4") ? `${Number(q.slice(0, 4)) + 1}-01-01` : `${q.slice(0, 4)}-${String(Number(q[5]) * 3 + 1).padStart(2, "0")}-01`, -1);

/** Reads the quarters SEC has published, each once, and stops at the first that is not there. */
export async function readQuarters(dir: string, today: string, log: (line: string) => void): Promise<{ quarters: string[]; through: string }> {
  fs.mkdirSync(dir, { recursive: true });
  const quarters: string[] = [];
  for (let q = FIRST_QUARTER; lastDay(q) < today; q = next(q)) {
    const file = `${dir}/${q}.zip`;
    if (!fs.existsSync(file)) {
      let body: Buffer | null = null;
      // Without a quarter's file its days are read one by one, as before it was there.
      for (const f of FOLDERS) body ??= await getBytes(`https://www.sec.gov/files/${f}/data/insider-transactions-data-sets/${q}_form345.zip`).catch((err) => (log(`insider: ${why(err)}`), null));
      if (!body) break;
      unzip(body, new Set());
      fs.writeFileSync(file, body);
      log(`insider: ${q} read from SEC`);
    }
    quarters.push(q);
  }
  if (!quarters.length) throw new Error("SEC has no insider files");
  return { quarters, through: lastDay(quarters.at(-1)!) };
}

export function* quarterTables(dir: string, quarters: readonly string[]): Generator<Tables> {
  const names = ["SUBMISSION.tsv", "REPORTINGOWNER.tsv", "NONDERIV_TRANS.tsv"];
  for (const q of quarters) {
    const files = unzip(fs.readFileSync(`${dir}/${q}.zip`), new Set(names));
    const [submissions, owners, trades] = names.map((n) => {
      if (!files.has(n)) throw new Error(`${q} has no ${n}`);
      return table(files.get(n)!.toString("utf8"));
    });
    yield { submissions: submissions!, owners: owners!, trades: trades! };
  }
}

/* ------------------------------------------------------------------ the running quarter, one by one */

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const words = (s: string) => s.replace(/&#(\d{1,6});/g, (_, d: string) => String.fromCodePoint(Number(d))).replace(/&(\w+);/g, (m, n: string) => ENTITIES[n] ?? m).replace(/\s+/g, " ").trim();
/** What a tag holds, with or without a <value> inside; "" when it is not there. */
const inside = (xml: string, tag: string): string => {
  const body = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(xml)?.[1] ?? "";
  return words(/<value>([\s\S]*?)<\/value>/.exec(body)?.[1] ?? (body.includes("<") ? "" : body));
};
const bulkDate = (day: string) => `${day.slice(8, 10)}-${MONTHS[Number(day.slice(5, 7)) - 1]}-${day.slice(0, 4)}`;
const all = (xml: string, tag: string) => [...xml.matchAll(new RegExp(`<${tag}>[\\s\\S]*?</${tag}>`, "g"))].map((m) => m[0]);
const RELATIONS = [["isDirector", "Director"], ["isOfficer", "Officer"], ["isTenPercentOwner", "TenPercentOwner"], ["isOther", "Other"]] as const;

/** Many filings as one set of tables, as a quarter's file is: the rules go over them by day. Pure. */
export const joined = (parts: readonly Tables[]): Tables => ({ submissions: parts.flatMap((p) => p.submissions), owners: parts.flatMap((p) => p.owners), trades: parts.flatMap((p) => p.trades) });

/** One filing as rows of the bulk tables, with the purchases and sales only. Null when it holds no ownership form. Pure. */
export function filingTables(text: string, accession: string, day: string): Tables | null {
  const xml = /<ownershipDocument>[\s\S]*?<\/ownershipDocument>/.exec(text)?.[0];
  if (!xml) return null;
  const id = { ACCESSION_NUMBER: accession };
  return {
    submissions: [{ ...id, FILING_DATE: bulkDate(day), DOCUMENT_TYPE: inside(xml, "documentType"), ISSUERCIK: inside(xml, "issuerCik"), AFF10B5ONE: inside(xml, "aff10b5One") }],
    owners: all(xml, "reportingOwner").map((o) => ({ ...id, RPTOWNERCIK: inside(o, "rptOwnerCik"), RPTOWNER_RELATIONSHIP: RELATIONS.filter(([tag]) => /^(?:1|true)$/i.test(inside(o, tag))).map(([, name]) => name).join(","), RPTOWNER_TITLE: inside(o, "officerTitle") })),
    trades: all(xml, "nonDerivativeTransaction").flatMap((t) => {
      const code = inside(t, "transactionCode");
      if (code !== "P" && code !== "S") return [];
      return [{ ...id, SECURITY_TITLE: inside(t, "securityTitle"), TRANS_DATE: bulkDate(inside(t, "transactionDate")), TRANS_CODE: code, EQUITY_SWAP_INVOLVED: inside(t, "equitySwapInvolved"), TRANS_SHARES: inside(t, "transactionShares"), TRANS_PRICEPERSHARE: inside(t, "transactionPricePerShare"), TRANS_ACQUIRED_DISP_CD: inside(t, "transactionAcquiredDisposedCode"), SHRS_OWND_FOLWNG_TRANS: inside(t, "sharesOwnedFollowingTransaction") }];
    }),
  };
}

/**
 * Forms read before the owner's number was kept have it in the day's list, which names the company and its people. Of
 * the few with several people nobody knows which one has which role: they count as the first of them. Pure.
 */
export function withOwners(t: Tables, listed: readonly number[]): Tables {
  if (t.owners.every((o) => o.RPTOWNERCIK)) return t;
  const [person] = listed.filter((c) => c !== Number(t.submissions[0]?.ISSUERCIK));
  return { ...t, owners: t.owners.map((o) => (o.RPTOWNERCIK || person === undefined ? o : { ...o, RPTOWNERCIK: String(person) })) };
}

/** The Form 4 filings of a day's index: accession, and the numbers of the company and the people it is listed under. Pure. */
export function formsIn(index: string): Record<string, number[]> {
  const out: Record<string, number[]> = {};
  for (const line of index.split("\n")) {
    const m = line.slice(0, 17).trim() === "4" ? /\s(\d+)\s+\d{8}\s+edgar\/data\/\d+\/([\d-]+)\.txt/.exec(line) : null;
    if (m) (out[m[2]!] ??= []).push(Number(m[1]));
  }
  return out;
}

type Single = { accession: string; day: string; tables: Tables | null };
/** Most forms are far smaller; attached pictures come after the form. */
const ENOUGH = 150_000;

/** Null when SEC no longer has it. */
export async function readForm(cik: number, accession: string): Promise<string | null> {
  const url = `https://www.sec.gov/Archives/edgar/data/${cik}/${accession}.txt`;
  const start = await get(url, ENOUGH);
  return start === null || start.includes("</ownershipDocument>") || start.length < ENOUGH ? start : get(url);
}

/**
 * Reads the filings after the bulk files up to `to`, one request each. Every answer is kept at once, so a stopped
 * read goes on where it was. `through` is the last day of which every filing is here; when that is before `to`,
 * `problem` says why.
 */
export async function readSingles(dir: string, after: string, to: string, ciks: ReadonlySet<number>, log: (line: string) => void): Promise<{ tables: Tables[]; through: string; problem: string | null }> {
  const [file, listFile] = [`${dir}/singles.ndjson`, `${dir}/form4-days.json`];
  const known = new Map<string, Single>();
  for (const l of fs.existsSync(file) ? fs.readFileSync(file, "utf8").split("\n") : []) {
    // A stopped read can leave a line cut off: that filing is read again.
    try {
      const s = JSON.parse(l) as Single;
      known.set(s.accession, s);
    } catch {
      continue;
    }
  }
  // Every company's, so that one which joins later has its past too.
  const lists: Record<string, Record<string, number[]>> = fs.existsSync(listFile) ? (JSON.parse(fs.readFileSync(listFile, "utf8")) as Record<string, Record<string, number[]>>) : {};
  // What a quarter's file has by now goes.
  if (Object.keys(lists).some((day) => day <= after)) {
    for (const day of Object.keys(lists)) if (day <= after) delete lists[day];
    for (const [a, s] of known) if (s.day <= after) known.delete(a);
    fs.writeFileSync(file, [...known.values()].map((s) => JSON.stringify(s)).join("\n"));
    fs.writeFileSync(listFile, JSON.stringify(lists));
  }
  const days: string[] = [];
  let problem: string | null = null;
  let through = after;
  for (let day = addDays(after, 1); day <= to; day = addDays(day, 1)) {
    if (isFilingDay(day)) {
      if (!lists[day]) {
        const index = await dayIndex(day).catch((err) => ((problem = why(err)), null));
        if (index === null) {
          problem ??= `SEC has no list for ${day} yet`;
          break;
        }
        lists[day] = formsIn(index);
        fs.writeFileSync(listFile, JSON.stringify(lists));
      }
      days.push(day);
    }
    through = day;
  }
  const forms = (day: string) => Object.entries(lists[day]!).flatMap(([accession, all]) => (all.some((c) => ciks.has(c)) ? [{ accession, cik: all.find((c) => ciks.has(c))!, day }] : []));
  const due = days.flatMap((day) => forms(day).filter((f) => !known.has(f.accession)));
  log(`insider: ${due.length} single filings to read, ${known.size} here`);
  fs.appendFileSync(file, "\n");
  let done = 0;
  const worker = async () => {
    for (let d = due.shift(); d; d = due.shift()) {
      try {
        const text = await readForm(d.cik, d.accession);
        // SEC takes some filings back later. One of the last days may only be late.
        if (text === null && d.day > addDays(to, -7)) throw new Error("not there yet");
        if (text === null) log(`${d.accession} of ${d.day}: SEC no longer has it`);
        const single = { accession: d.accession, day: d.day, tables: text === null ? null : filingTables(text, d.accession, d.day) };
        known.set(d.accession, single);
        fs.appendFileSync(file, `${JSON.stringify(single)}\n`);
      } catch (err) {
        if (err instanceof Stop) {
          due.length = 0;
          problem = why(err);
        } else log(`${d.accession}: ${why(err)}`);
      }
      if (++done % 1000 === 0) log(`insider: ${done} read, ${due.length} left`);
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  // The first day with a filing that is not here ends what is complete.
  const open = days.find((day) => forms(day).some((f) => !known.has(f.accession)));
  if (open) {
    problem ??= `not every filing of ${open} could be read`;
    through = addDays(open, -1);
  }
  const wanted = days.filter((day) => day <= through).flatMap((day) => forms(day).map((f) => known.get(f.accession)!));
  const empty = wanted.filter((s) => !s.tables).length;
  if (empty) log(`insider: ${empty} filings hold no form that can be read`);
  return { tables: wanted.flatMap((s) => (s.tables ? [withOwners(s.tables, lists[s.day]?.[s.accession] ?? [])] : [])), through, problem };
}
