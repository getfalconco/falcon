/**
 * Reads the real data from the server's disk: end-of-day prices of US companies and what they filed with the SEC. How
 * the files are laid out is in PACK.md beside them. Only for the server: the price licence forbids passing them on, so
 * nothing but counts, results and the trades of a workflow may leave it.
 *
 * The files are read once and kept as long as the server runs. When a newer set is there (pack-fetch.ts), the next
 * request reads that.
 */
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { dateOf, money } from "./known";
import type { DataState, Periods } from "./data";
import { OLD_AFTER } from "./limits";
import { EVENTS, ROLES, type EventType, type Offer, type Role } from "./model";
import type { Ended, Filing, Pack, Report } from "./pack";
import { isNumbers, NUMBERS, type NumbersFile } from "../numbers/file";
import { kindOf } from "@/lib/alerts";
import { tell } from "@/lib/report";
import { packFolder } from "./pack-fetch";

export const PACK_FOLDER = process.env.FALCON_WORKFLOW_DATA || path.join(process.cwd(), ".data", "workflows");

type Manifest = {
  format: number;
  built: string;
  days: string[];
  opens: number[];
  closes: number[];
  cells: number;
  sectors: string[];
  companies: { cik: number[]; ticker: string[]; name: string[]; sector: number[]; first: number[]; length: number[]; start: number[]; splits: [number, number][][]; breaks: number[][]; ended?: (Ended | null)[] };
  benchmark: number;
  boxes: Record<string, { status: "real" | "coarse" | "missing"; why: string }>;
  /** The next session, and when its data is expected, in seconds. */
  next?: { day: string; by: number };
};
type Filings = { built: string; from: string; through: string; types: string[]; company: number[]; type: number[]; at: number[]; form: number[]; forms: string[]; accession: string[] };

/** A kind of event with a file of its own. `from`, `through`: everything in between is there. */
type Own = { built: string; from: string; through: string; company: number[]; at: number[] };
type Extras = {
  /** What insiders bought and sold, one row for each filing and side. Its `at` is only the end of the day. */
  insider: (Own & { side: number[]; value: number[]; role: number[]; roles: string[]; planned: number[]; accession: string[]; /** Both not in older packs. */ person?: number[]; since?: (number | null)[] }) | null;
  /** New (0) and increased (1) programs. `amount`: null when the size is not known. */
  buyback: (Own & { kind: number[]; amount: (number | null)[]; form: number[]; forms: string[]; accession: string[] }) | null;
  /** For each release the day the next one was expected on, a place in `sessions`, or -1. */
  upcoming: (Own & { day: number[]; sessions: string[] }) | null;
  /** Each report's debt and cash, null when not known. `end`: the day of its balance sheet, `until`: the last day to use it. */
  balance: (Own & { end: string[]; until: string[]; debt: (number | null)[]; cash: (number | null)[]; currency: number[]; currencies: string[]; accession?: string[] }) | null;
};
const EVENT_FILES = ["insider", "buyback", "upcoming"] as const;
/** What each file is for. */
const OWN = { insider: "event:insider", buyback: "event:buyback", upcoming: "event:upcoming", balance: "rule:debt" } as const;

/** Something about the files is not as described: better no numbers than wrong ones. */
const must = (ok: boolean, what: string) => {
  if (!ok) throw new Error(`${what} not as described`);
};

const LEFT: Ended["why"][] = ["cash", "stock", "bankrupt", "delisted", "other"];

async function readManifest(folder: string): Promise<Manifest> {
  const m = JSON.parse(await readFile(path.join(folder, "pack.json"), "utf8")) as Manifest;
  must(m.format === 1, "format");
  const { days, companies: c } = m;
  must(days.length > 1 && m.opens.length === days.length && m.closes.length === days.length, "days");
  must(days.every((d, i) => (i === 0 || (d > days[i - 1] && m.opens[i] > m.closes[i - 1])) && m.closes[i] > m.opens[i]), "order of days");
  must([c.cik, c.name, c.sector, c.first, c.length, c.start, c.splits, c.breaks].every((column) => column.length === c.ticker.length), "columns");
  must(c.ticker.every((_, i) => c.first[i] >= 0 && c.first[i] + c.length[i] <= days.length && c.start[i] >= 0 && c.start[i] + c.length[i] <= m.cells), "rows");
  must(!c.ended || (c.ended.length === c.ticker.length && c.ended.every((e, i) => e === null || (LEFT.includes(e.why) && e.day >= c.first[i] && e.day < days.length && (e.value === null || e.value >= 0)))), "companies that left");
  must(m.benchmark >= 0 && m.benchmark < c.ticker.length && c.length[m.benchmark] === days.length, "benchmark");
  return m;
}

/** Null when the filings are not there, or belong to another set: the numbers of the companies may differ between two. */
async function readFilings(folder: string, m: Manifest): Promise<Filings | null> {
  const text = await readFile(path.join(folder, "events.json"), "utf8").catch((e: NodeJS.ErrnoException) => {
    if (e.code === "ENOENT") return null;
    throw e;
  });
  const f = text === null ? null : (JSON.parse(text) as Filings);
  if (!f || f.built !== m.built) return null;
  must([f.type, f.at, f.form, f.accession].every((column) => column.length === f.company.length), "filings");
  must(f.at.every((at, i) => i === 0 || at >= f.at[i - 1]) && f.company.every((c) => c >= 0 && c < m.companies.ticker.length), "order of filings");
  must(isDate(f.from) && isDate(f.through) && f.from <= f.through, "period of the filings");
  return f;
}

const isDate = (d: unknown) => typeof d === "string" && /^\d{4}-\d\d-\d\d$/.test(d);

/** Null when there is none, when it belongs to another set or is not as described: its box is off then, and all others work. */
async function readOwn<K extends keyof Extras>(folder: string, m: Manifest, kind: K): Promise<Extras[K]> {
  const text = await readFile(path.join(folder, `${kind}.json`), "utf8").catch(() => null);
  if (text === null || (m.boxes[OWN[kind]]?.status ?? "missing") === "missing") return null;
  try {
    const f = JSON.parse(text) as Own & Record<string, unknown>;
    if (f.built !== m.built) return null;
    const columns: Record<K, string[]> = { insider: ["side", "value", "role", "planned", "accession"], buyback: ["kind", "amount", "form", "accession"], upcoming: ["day"], balance: ["end", "until", "debt", "cash", "currency"] } as never;
    must(["at", ...columns[kind]].every((c) => Array.isArray(f[c]) && (f[c] as unknown[]).length === f.company.length), "columns");
    must(f.at.every((at, i) => i === 0 || at >= f.at[i - 1]) && f.company.every((c) => c >= 0 && c < m.companies.ticker.length), "order");
    must(isDate(f.from) && isDate(f.through) && f.from <= f.through, "period");
    if (kind === "insider") {
      const { roles, role, side, value, person, since } = f as unknown as NonNullable<Extras["insider"]>;
      must(role.every((r) => (ROLES as readonly string[]).includes(roles[r])) && side.every((s) => s === 0 || s === 1) && value.every((v) => v > 0), "trades");
      must((!person || person.length === role.length) && (!since || since.length === m.companies.ticker.length), "people");
    }
    if (kind === "balance") {
      const { end, until, debt, cash, currency, currencies } = f as unknown as NonNullable<Extras["balance"]>;
      must(end.every((e, i) => isDate(e) && isDate(until[i]) && e <= until[i]) && currency.every((c) => typeof currencies[c] === "string"), "balance sheets");
      must([...debt, ...cash].every((n) => n === null || (Number.isFinite(n) && n >= 0)), "debt and cash");
    }
    if (kind === "upcoming") {
      const { sessions, day } = f as unknown as NonNullable<Extras["upcoming"]>;
      must(m.days.every((d, i) => sessions[i] === d) && day.every((d) => d >= -1 && d < sessions.length), "sessions");
    }
    return f as unknown as Extras[K];
  } catch (e) {
    console.error(`Workflows cannot use ${kind}.json:`, e instanceof Error ? e.message : e);
    await tell({ where: `Workflows, ${kind}.json cannot be used`, kind: kindOf(e) });
    return null;
  }
}
async function readExtras(folder: string, m: Manifest): Promise<Extras> {
  const [insider, buyback, upcoming, balance] = await Promise.all([readOwn(folder, m, "insider"), readOwn(folder, m, "buyback"), readOwn(folder, m, "upcoming"), readOwn(folder, m, "balance")]);
  return { insider, buyback, upcoming, balance };
}
/** Null when there is none, when it belongs to another set or is not as described: then the page is without them. */
async function readCounted(folder: string, m: Manifest): Promise<NumbersFile | null> {
  const text = await readFile(path.join(folder, NUMBERS), "utf8").catch(() => null);
  if (text === null) return null;
  try {
    const f = JSON.parse(text) as NumbersFile;
    if (f.built !== m.built) return null;
    must(isNumbers(f, m.companies.ticker.length), "numbers");
    return f;
  } catch (e) {
    console.error(`${NUMBERS} cannot be used:`, e instanceof Error ? e.message : e);
    await tell({ where: `Workflows, ${NUMBERS} cannot be used`, kind: kindOf(e) });
    return null;
  }
}
function periodsOf({ days }: Manifest, filings: Filings | null, extras: Extras): Periods {
  const all = [...(filings?.types ?? []).filter((t) => Object.hasOwn(EVENTS, t)).map((t) => [t, filings!] as const), ...EVENT_FILES.map((kind) => [kind, extras[kind]] as const)];
  return Object.fromEntries(all.flatMap(([kind, own]) => (own && (own.from > days[0] || own.through < days[days.length - 1]) ? [[kind, { from: own.from, through: own.through }]] : [])));
}

const DERIVED = ["event:jump", "event:volume", "event:month"];
function offerOf(m: Manifest, filings: Filings | null, extras: Extras): Offer {
  const there = (key: string) => {
    const kind = (Object.keys(OWN) as (keyof Extras)[]).find((k) => key === OWN[k]);
    return kind ? extras[kind] !== null : !key.startsWith("event:") || DERIVED.includes(key) || filings !== null;
  };
  const boxes = Object.fromEntries(Object.entries(m.boxes).map(([key, { status }]) => [key, there(key) ? status : ("missing" as const)]));
  return { boxes, sectors: m.sectors.filter((s) => s !== "Unknown"), details: false };
}

/** Said of each filing: what its form or item number means, no more. Nobody has read the filing itself. */
const MEANS: Partial<Record<EventType, string>> = {
  contract: "item 1.02: a major contract ended",
  earnings: "item 2.02: results of a quarter or a year",
  debt: "item 2.04: a debt became due early or grew",
  impairment: "item 2.06: a material write-down",
  delist: "item 3.01: a delisting notice, or a listing that moved",
  restate: "item 4.02: past financial statements should no longer be relied on",
  officer: "item 5.02: a director or officer left, came or got a new pay plan",
};
function wordsOf(type: EventType, form: string) {
  if (type === "late") return `It told the SEC that a report will be late (form ${form}).`;
  if (type === "offering") return `It filed a prospectus for new shares or notes (form ${form}).`;
  return MEANS[type] ? `It filed an ${form} with ${MEANS[type]}.` : `It filed a form ${form}.`;
}

function reportsOf(f: NonNullable<Extras["balance"]>, days: string[]) {
  // Midnight in New York is at 4:00 or 5:00, and nothing reaches a box in the hour between.
  const endOf = (day: string) => Date.parse(day) + 29 * 3_600_000 - 1;
  // Where the file ends before the prices, a newer report could be out that is not in it.
  const last = f.through < days[days.length - 1] ? endOf(f.through) : Infinity;
  const reports: Record<number, Report[]> = {};
  f.company.forEach((company, i) => (reports[company] ??= []).push({ at: f.at[i] * 1000, debt: f.debt[i], cash: f.cash[i], currency: f.currencies[f.currency[i]], until: Math.min(endOf(f.until[i]), last) }));
  return reports;
}

const INSIDER = { CEO: "The CEO", CFO: "The CFO", Officer: "An officer", Director: "A director", "10% owner": "An owner of 10% or more" } as const;
/**
 * What the files have of one company, newest first, for its page. `through`: the last day a file is complete for, null
 * when it is not there. `cik` is SEC's number. All of it is from filings: no price is in it.
 */
export type CompanyRecords = {
  insider: { at: number; side: "bought" | "sold"; value: number; role: Role; planned: boolean; url: string }[];
  /** `amount`: null when the size in dollars is not known. */
  buybacks: { at: number; kind: "new" | "increased"; amount: number | null; url: string }[];
  /** The newest report. Debt and cash are null when not known. `end`: the day of the balance sheet, `until`: the last day to use it. */
  sheet: { at: number; end: string; until: string; debt: number | null; cash: number | null; currency: string; url: string | null } | null;
  through: { insider: string | null; buybacks: string | null; sheet: string | null };
};
export type RealPack = Pack & { built: string };
export type FilesPack = RealPack & {
  /** What "The numbers" of a company's page are read from (../numbers), or null: they are counted after the rest of a pack is there. */
  numbers?: NumbersFile | null;
  /** A company's place in the lists by its SEC number, or -1. */
  placeOf: (cik: string) => number;
  cikOf: (place: number) => string;
  recordsOf: (place: number) => CompanyRecords;
};

/** All of a set, or an error when it is not there or not as described. */
export async function readPack(folder = PACK_FOLDER): Promise<FilesPack> {
  const m = await readManifest(folder);
  const [bytes, filings, extras, numbers] = await Promise.all([readFile(path.join(folder, "prices.bin")), readFilings(folder, m), readExtras(folder, m), readCounted(folder, m)]);
  must(bytes.byteLength === m.cells * 16, "size of the prices");
  // A large file has a buffer of its own; a small one may share one and begin anywhere in it.
  const { buffer, byteOffset } = bytes.byteOffset % 4 === 0 ? bytes : new Uint8Array(bytes);
  const [open, close, volume, typical] = [0, 1, 2, 3].map((i) => new Float32Array(buffer, byteOffset + i * m.cells * 4, m.cells));
  const { companies: c, benchmark } = m;
  const types = (filings?.types ?? []).map((t) => (Object.hasOwn(EVENTS, t) ? (t as EventType) : null));
  const recorded: Pack["recorded"] = [];
  /** Where each of them is among the filings: a type this page does not know is left out. */
  const places: number[] = [];
  filings?.company.forEach((company, i) => {
    const type = types[filings.type[i]];
    if (!type) return;
    recorded.push({ type, company, at: filings.at[i] * 1000 });
    places.push(i);
  });
  const { insider, buyback, upcoming, balance } = extras;
  // Filings first, for they decide who comes first of several at one company at the same moment.
  insider?.company.forEach((company, i) => {
    recorded.push({ type: "insider", company, at: insider.at[i] * 1000, about: { side: insider.side[i] === 0 ? "bought" : "sold", value: insider.value[i], role: ROLES.find((r) => r === insider.roles[insider.role[i]]), planned: insider.planned[i] === 1, ...(insider.person && { person: insider.person[i] }) } });
    places.push(i);
  });
  buyback?.company.forEach((company, i) => {
    recorded.push({ type: "buyback", company, at: buyback.at[i] * 1000 });
    places.push(i);
  });
  const page = (company: number, accession: string) => `https://www.sec.gov/Archives/edgar/data/${c.cik[company]}/${accession.replaceAll("-", "")}/${accession}-index.htm`;
  const rowsOf = (own: Own | null, company: number) => (own?.company.flatMap((c, i) => (c === company ? [i] : [])) ?? []).reverse();
  const recordsOf = (company: number): CompanyRecords => {
    const [last] = rowsOf(balance, company);
    return {
      insider: rowsOf(insider, company).map((i) => ({ at: insider!.at[i] * 1000, side: insider!.side[i] === 0 ? "bought" : "sold", value: insider!.value[i], role: insider!.roles[insider!.role[i]] as Role, planned: insider!.planned[i] === 1, url: page(company, insider!.accession[i]) })),
      buybacks: rowsOf(buyback, company).map((i) => ({ at: buyback!.at[i] * 1000, kind: buyback!.kind[i] === 0 ? "new" : "increased", amount: buyback!.amount[i], url: page(company, buyback!.accession[i]) })),
      sheet: last === undefined ? null : { at: balance!.at[last] * 1000, end: balance!.end[last], until: balance!.until[last], debt: balance!.debt[last], cash: balance!.cash[last], currency: balance!.currencies[balance!.currency[last]], url: balance!.accession ? page(company, balance!.accession[last]) : null },
      through: { insider: insider?.through ?? null, buybacks: buyback?.through ?? null, sheet: balance?.through ?? null },
    };
  };
  const filing = (n: number): Filing => {
    const { type, company, at, about } = recorded[n];
    const i = places[n];
    const { accession: all } = type === "insider" ? insider! : type === "buyback" ? buyback! : filings!;
    const accession = all[i];
    return {
      id: `${accession}-${type}${about ? `-${about.side}` : ""}`,
      text:
        type === "insider"
          ? `${INSIDER[about!.role!]} ${about!.side} shares for ${money(about!.value!)}${about!.planned ? ", planned before" : ""}. Reported on ${dateOf(at)}.`
          : type === "buyback"
            ? `It announced ${buyback!.kind[i] === 0 ? "a new buyback" : "more money for its buyback"}${buyback!.amount[i] === null ? ". Its size in dollars is not known" : ` of ${money(buyback!.amount[i]!)}`}.`
            : wordsOf(type, filings!.forms[filings!.form[i]]),
      url: page(company, accession),
      ...(type === "insider" && { dayOnly: true as const }),
    };
  };
  return {
    built: m.built,
    placeOf: (cik) => c.cik.indexOf(Number(cik)),
    cikOf: (place) => String(c.cik[place]),
    recordsOf,
    days: m.days,
    opens: m.opens.map((s) => s * 1000),
    closes: m.closes.map((s) => s * 1000),
    tickers: c.ticker,
    names: c.name,
    sectors: c.sector.map((s) => m.sectors[s]),
    first: Int32Array.from(c.first),
    length: Int32Array.from(c.length),
    start: Int32Array.from(c.start),
    ...{ open, close, volume, typical },
    splits: c.splits,
    breaks: c.breaks,
    index: close.subarray(c.start[benchmark], c.start[benchmark] + c.length[benchmark]),
    benchmark,
    recorded,
    filing,
    ...(balance && { reports: reportsOf(balance, m.days) }),
    ...(upcoming && { announced: upcoming.company.map((company, i) => ({ company, day: upcoming.day[i], at: upcoming.at[i] * 1000 })), sessions: upcoming.sessions }),
    periods: periodsOf(m, filings, extras),
    ...(balance && balance.through < m.days[m.days.length - 1] && { reportsThrough: balance.through }),
    ...(c.ended && { ended: c.ended }),
    ...(insider?.since && { reportedSince: insider.since.map((s) => (s === null ? null : s * 1000)) }),
    numbers,
    offer: offerOf(m, filings, extras),
    lot: (company, day) => lot(c.cik[company], day),
  };
}

/** Mixes a company's SEC number with the day: no order anybody chose, and the same one every time. */
export function lot(cik: number, day: number) {
  let h = Math.imul(cik ^ Math.imul(day + 1, 0x9e3779b1), 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/** What the page has to know before anything is counted. Leaves the prices alone. */
export async function readState(folder = PACK_FOLDER, now = Date.now()): Promise<DataState> {
  const m = await readManifest(folder);
  const [filings, extras] = await Promise.all([readFilings(folder, m), readExtras(folder, m)]);
  const last = m.days[m.days.length - 1];
  return {
    built: m.built,
    first: m.days[0],
    last,
    old: now - Date.parse(last) > OLD_AFTER * 86_400_000,
    companies: m.companies.ticker.length - 1,
    offer: offerOf(m, filings, extras),
    periods: periodsOf(m, filings, extras),
    next: m.next ? { day: m.next.day, by: m.next.by * 1000 } : null,
    left: m.companies.ended?.filter((e) => e !== null).length ?? 0,
    why: Object.fromEntries(Object.entries(m.boxes).map(([key, { why }]) => [key, why])),
  };
}

/** Changes when a file does, or the folder. Throws when one of the first two files is not there. */
const stampOf = async (folder: string) => {
  const at = (file: string) => stat(path.join(folder, file));
  return folder + (await Promise.all([at("pack.json"), at("prices.bin"), ...[...["events", ...Object.keys(OWN)].map((f) => `${f}.json`), NUMBERS].map((f) => at(f).catch(() => null))])).map((s) => `${s?.mtimeMs} ${s?.size}`).join();
};

/** The folder with the newest set, for a reader of another file in it (lib/falcon/financials.ts). */
export const folderNow = () => packFolder(PACK_FOLDER, (folder) => readPack(folder));

/** One reading at a time, and the same answer until a file changes. Null when there is nothing that can be used. */
function keeper<T>(read: (folder: string) => Promise<T>) {
  let kept: { stamp: string; value: Promise<T | null> } | undefined;
  return async () => {
    const folder = await folderNow();
    const stamp = await stampOf(folder).catch(() => null);
    if (stamp === null) return null;
    if (kept?.stamp !== stamp) {
      // What is wrong is told in the server's own log, not on the page.
      const value = read(folder).catch(async (e) => {
        console.error("Workflows cannot use its data:", e instanceof Error ? e.message : e);
        await tell({ where: "Workflows, its data cannot be used", kind: kindOf(e) });
        return null;
      });
      kept = { stamp, value };
    }
    return kept.value;
  };
}

// The company page and the Workflows route both ask for the pack and are built apart, so it is kept for the whole process:
// the prices are in memory once. In development it is kept in this module: changed code then reads the files itself, and
// what the code before it had read goes away with it.
const kept = (process.env.NODE_ENV === "production" ? globalThis : {}) as { falconPack?: () => Promise<FilesPack | null> };
export const packNow = (kept.falconPack ??= keeper((folder) => readPack(folder)));
export const stateNow = keeper((folder) => readState(folder));
