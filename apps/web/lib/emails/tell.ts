/**
 * What there is to tell somebody, from what their workflows did (workflows/together.ts) and from new filings. Pure. Each
 * thing has a key, and the database notes a key once. The words are made here, so that a mail only has to be put together.
 */
import { dayOf } from "@/app/app/events/days";
import { titleOf } from "@/app/app/events/plain-words";
import { companyPath, secPage, type FiledEvent } from "@/app/app/events/types";
import { resultsFrom } from "@/app/app/expected";
import { companyName } from "@/app/app/names";
import { endsAt } from "@/app/app/workflows/account";
import type { Heard, Placed, Together } from "@/app/app/workflows/together";
import { filingOf, idOf, type Happening } from "@/app/app/workflows/pack";
import type { FilesPack } from "@/app/app/workflows/pack-files";
import type { Time } from "@/app/app/workflows/saved";
import type { Kind } from "./kinds";
import { addDays } from "./when";
import { SKIPPED, closedBecause, dayWords, eventWords, names } from "./words";

/** One thing in a mail. `path`: its page in the app, `sec`: the filing at SEC. */
export type Entry = { title: string; text: string; path: string; sec: string | null };
/** The letter. `through`: the last trading day it counts. */
export type Letter = { from: string; through: string; did: Entry[]; next: Entry[] };
export type Item = Entry | Letter;
export type Noted = { key: string; kind: Kind; filing?: string | null; item: Item };

/** Nothing older than this is told. Shorter than what was told is kept (falcon.delete_old_emails). */
export const OLDEST = 7 * 86_400_000;
/** More notices than this of one workflow for one day are one line. */
const MANY = 20;

/** By kind, since when it is on, as an instant. */
export type Since = Partial<Record<Kind, number>>;
/** One person's workflows, counted. `heard.from` is not later than anything that is told. */
export type Counted = { times: Time[]; pack: FilesPack; count: Together; heard: Heard; /** Titles of the Events page, by accession number. */ titles: ReadonlyMap<string, string> };

const accessionOf = (id: string) => /^\d{10}-\d\d-\d{6}/.exec(id)?.[0] ?? null;
const nameAt = (pack: FilesPack, place: number) => companyName(pack.names[place], pack.tickers[place]);
const companyAt = (pack: FilesPack, place: number) => companyPath(pack.tickers[place]);
const workflowPath = ({ workflow, deleted, hand }: Time) => (hand ? "/decisions" : deleted ? "/" : `/workflows?id=${encodeURIComponent(workflow)}`);

function wordsOf({ pack, titles }: Counted, event: Happening) {
  const id = idOf(pack, event);
  const accession = accessionOf(id);
  const title = titles.get(accession ?? "") ?? eventWords(event.type, id.endsWith("-bought") ? "bought" : id.endsWith("-sold") ? "sold" : undefined);
  return { id, accession, title, day: dayOf(new Date(event.at)), sec: secPage(filingOf(pack, event)?.url ?? "") };
}

/** The filings that are named, whose titles have to be looked up. */
export function accessionsOf({ count, heard, pack }: Omit<Counted, "titles">): string[] {
  const events = [...heard.notices.map((n) => n.event), ...count.placed.filter((p) => p.position.opened >= heard.from).map((p) => p.event)];
  return [...new Set(events.flatMap((e) => (e.type === "hand" ? [] : (accessionOf(idOf(pack, e)) ?? []))))];
}

/** What the workflows did since a kind is on. Trades by hand are no news to whoever decided them: only the letter has them. */
export function fromWorkflows(counted: Counted, since: Since, now: number): Noted[] {
  const { times, pack, count, heard } = counted;
  const after = (kind: Kind) => Math.max(since[kind] ?? Infinity, now - OLDEST);
  const noted: Noted[] = [];

  for (const { time, event, position } of count.placed) {
    if (event.type === "hand") continue;
    const t = times[time];
    const [company, cik] = [nameAt(pack, position.company), pack.cikOf(position.company)];
    const day = (d: number) => ({ iso: pack.days[d], words: dayWords(pack.days[d]) });
    const told = (d: number) => pack.closes[d] > after("trades");
    const opened = day(position.opened);
    if (told(position.opened)) {
      const { title, day: filed, sec } = wordsOf(counted, event);
      const text = `At the open on ${opened.words}, after this event of ${dayWords(filed)}: ${title}.`;
      noted.push({ key: `opened:${t.workflow}:${cik}:${opened.iso}`, kind: "trades", item: { title: `${t.name} ${position.side === 1 ? "bought" : "shorted"} ${company}`, text, path: workflowPath(t), sec } });
    }
    if (position.closed !== null && told(position.closed)) {
      const text = `At the open on ${day(position.closed).words}: ${closedBecause(position.note)}. It was opened on ${opened.words}.`;
      noted.push({ key: `closed:${t.workflow}:${cik}:${opened.iso}`, kind: "trades", item: { title: `${t.name} closed ${company}`, text, path: workflowPath(t), sec: null } });
    }
  }

  const groups = new Map<string, { t: Time; day: string; events: Happening[] }>();
  for (const { time, event } of heard.notices) {
    if (event.at <= after("notices")) continue;
    const [t, day] = [times[time], dayOf(new Date(event.at))];
    const group = groups.get(`${t.workflow}:${day}`) ?? { t, day, events: [] };
    groups.set(`${t.workflow}:${day}`, group);
    if (!group.events.includes(event)) group.events.push(event);
  }
  const single = new Map<Happening, Time[]>();
  for (const [key, { t, day, events }] of groups) {
    if (events.length > MANY) noted.push({ key: `notices:${key}`, kind: "notices", item: { title: `${t.name} has ${events.length.toLocaleString("en-US")} notices`, text: `For events of ${dayWords(day)}. They are all in the workflow.`, path: workflowPath(t), sec: null } });
    else for (const event of events) single.set(event, [...(single.get(event) ?? []), t]);
  }
  for (const [event, by] of single) {
    const { id, accession, title, day, sec } = wordsOf(counted, event);
    noted.push({ key: `notice:${id}`, kind: "notices", filing: accession, item: { title: `${nameAt(pack, event.company)}: ${title}`, text: `On ${dayWords(day)}. Noticed by ${names([...new Set(by.map((t) => t.name))])}.`, path: companyAt(pack, event.company), sec } });
  }
  return noted;
}

/** What is held now: SEC's number of each company, and the moment it was opened. */
export const heldOf = ({ pack, count }: Pick<Counted, "pack" | "count">): Record<string, string> =>
  Object.fromEntries(count.placed.filter((p) => p.position.closed === null).map((p) => [pack.cikOf(p.position.company), new Date(pack.opens[p.position.opened]).toISOString()]));

export type Strong = Pick<FiledEvent, "accession" | "ticker" | "company" | "form" | "items" | "type" | "evidence" | "url"> & { cik: string; at: number };
/** Strong events at companies that are followed or held, from after that began. `from`: by SEC's number, the moment it did. */
export function fromFilings(events: Strong[], from: { followed: ReadonlyMap<string, number>; held: ReadonlyMap<string, number> }, since: Since, now: number): Noted[] {
  const after = Math.max(since.companies ?? Infinity, now - OLDEST);
  return events.flatMap((e): Noted[] => {
    const [followed, held] = [from.followed, from.held].map((all) => e.at > (all.get(e.cik) ?? Infinity));
    if (e.at <= after || !(followed || held)) return [];
    const day = dayOf(new Date(e.at));
    const text = `Filed on ${dayWords(day)}. You ${followed && held ? "follow and hold" : followed ? "follow" : "hold"} this company.`;
    return [{ key: `event:${e.cik}:${e.type}:${day}`, kind: "companies", filing: e.accession, item: { title: `${companyName(e.company, e.ticker)}: ${titleOf(e)}`, text, path: companyPath(e.ticker), sec: secPage(e.url) } }];
  });
}

/** Of one workflow or, as one, of the trades by hand. */
function lineOf(counted: Counted, mine: (time: number) => boolean, from: number): string {
  const { pack, count, heard } = counted;
  const list = (all: { company: number }[]) => names([...new Set(all.map((p) => nameAt(pack, p.company)))]);
  const placed = count.placed.filter((p) => mine(p.time));
  const opened = (side: number) => placed.flatMap(({ position: p }) => (p.side === side && p.opened >= from ? [p] : []));
  const closed = placed.flatMap(({ position: p }) => (p.closed !== null && p.closed >= from ? [p] : []));
  const notices = heard.notices.filter((n) => mine(n.time) && n.day >= from).length;
  // By reason, the most frequent one first.
  const skipped = new Map<string, string[]>();
  for (const s of heard.skipped) if (mine(s.time) && s.day >= from) skipped.set(SKIPPED[s.code], [...(skipped.get(SKIPPED[s.code]) ?? []), nameAt(pack, s.event.company)]);
  const why = [...skipped].map(([reason, all]) => ({ reason, all: [...new Set(all)] })).sort((a, b) => b.all.length - a.all.length);
  return [
    opened(1).length > 0 && `Bought ${list(opened(1))}.`,
    opened(-1).length > 0 && `Shorted ${list(opened(-1))}.`,
    closed.length > 0 && `Closed ${list(closed)}.`,
    notices > 0 && `${notices.toLocaleString("en-US")} ${notices === 1 ? "notice" : "notices"}.`,
    why.length > 0 && `Skipped ${why.map(({ reason, all }) => `${names(all, 3)}, because ${reason}`).join("; ")}.`,
  ]
    .filter(Boolean)
    .join(" ");
}

const NOTHING = "Nothing happened.";
/** So many trading days are in a letter that follows none, and at most in one that follows a long pause. */
const [WEEK, LONGEST] = [5, 10];
/** The first trading day of a letter. */
export const firstOf = ({ days }: Pick<FilesPack, "days">, end: number, last: string | null) => (last === null ? Math.max(0, end - WEEK) : Math.max(end - LONGEST, days.filter((d) => d <= last).length));

/** The letter of this Saturday, or null when nothing happened and nothing is coming. `watched`: SEC's numbers of the companies that are followed. */
export function letterOf(counted: Counted, watched: string[], saturday: string, last: string | null): Letter | null {
  const { times, pack, count } = counted;
  const sessions = pack.sessions ?? pack.days;
  const from = Math.max(firstOf(pack, count.end, last), counted.heard.from);
  const did: Entry[] = [];
  if (from < count.end) {
    for (const id of new Set(times.flatMap((t) => (t.hand ? [] : [t.workflow])))) {
      const versions = times.filter((t) => t.workflow === id);
      const text = lineOf(counted, (time) => times[time].workflow === id, from);
      if (text || versions.some((t) => t.until === undefined)) did.push({ title: versions.at(-1)!.name, text: text || NOTHING, path: workflowPath(versions.at(-1)!), sec: null });
    }
    const byHand = lineOf(counted, (time) => Boolean(times[time].hand), from);
    if (byHand) did.push({ title: "Your own trades", text: byHand, path: "/decisions", sec: null });
  }

  const open = count.placed.filter((p) => p.position.closed === null);
  const until = addDays(saturday, 7);
  const isNext = (day: string | null | undefined): day is string => typeof day === "string" && day > saturday && day < until;
  const next: { day: string; entry: Entry }[] = [];
  const endOf = ({ position: p }: Placed) => sessions[endsAt(p, count.end)];
  for (const p of open) {
    const [t, day] = [times[p.time], endOf(p)];
    if (isNext(day)) next.push({ day, entry: { title: nameAt(pack, p.position.company), text: `Planned to close at the open on ${dayWords(day)} (${t.hand ? "your own trade" : t.name}).`, path: workflowPath(t), sec: null } });
  }
  const results = resultsFrom(pack, saturday);
  for (const place of new Set([...open.map((p) => p.position.company), ...watched.map(pack.placeOf).filter((p) => p >= 0)])) {
    const day = results(place);
    if (isNext(day)) next.push({ day, entry: { title: nameAt(pack, place), text: `Results expected around ${dayWords(day)}. This is an estimate from its earlier ones.`, path: companyAt(pack, place), sec: null } });
  }
  const quiet = (e: Entry) => Number(e.text === NOTHING);
  did.sort((a, b) => quiet(a) - quiet(b));
  next.sort((a, b) => a.day.localeCompare(b.day) || a.entry.title.localeCompare(b.entry.title));
  if (did.every(quiet) && next.length === 0) return null;
  return { from: pack.days[Math.min(from, count.end - 1)], through: pack.days[count.end - 1], did, next: next.map((n) => n.entry) };
}
