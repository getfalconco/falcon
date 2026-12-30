/**
 * One run of the emails. The job on Railway loads this file (packages/data-jobs/src/emails.ts); no page does. The image
 * there has only these files of the app and no package of it, so nothing here may import one. EMAILS.md there has the design.
 */
import os from "node:os";
import path from "node:path";
import { withDecisions } from "@/app/app/decisions/store";
import { titleOf } from "@/app/app/events/plain-words";
import { nextOpen } from "@/app/app/workflows/pack";
import { packKeeper } from "@/app/app/workflows/pack-fetch";
import { readPack, type FilesPack } from "@/app/app/workflows/pack-files";
import { timesFrom, type Time } from "@/app/app/workflows/saved";
import { together, type Heard } from "@/app/app/workflows/together";
import { list } from "../auth/owner";
import { maySeePrices } from "../auth/price-views";
import { TERMS_VERSION } from "../terms";
import type { Kind } from "./kinds";
import { mailOf } from "./mail";
import { intoFolder, resend, type Sender } from "./send";
import { OLDEST, accessionsOf, firstOf, fromFilings, fromWorkflows, heldOf, letterOf, type Counted, type Item, type Noted, type Since, type Strong } from "./tell";
import { letterDue } from "./when";

type Env = Readonly<Record<string, string | undefined>>;
type Query = (sql: string, params?: unknown[]) => Promise<Record<string, any>[]>;
export type Options = {
  query: Query;
  env: Env;
  now: number;
  log: (line: string) => void;
  /** Tests give their own. Without it the newest pack is fetched. */
  pack?: () => Promise<FilesPack>;
  sender?: Sender;
};
/** What a run did. `failed`: what the owner should hear, without a name or an address. */
export type Ran = { noted: number; sent: number; left: number; failed: string[] };

/** So long one person's workflows are counted at most, all people's together, and so long mails are sent. A run has 14 minutes, also for the filings. */
const [COUNTING, ALL_COUNTING, SENDING] = [60_000, 5 * 60_000, 3 * 60_000];
const kindOf = (e: unknown) => (e instanceof Error ? ((e as { code?: string }).code ?? e.name) : "unknown");

/** The one that the settings name, or null: then nothing is done at all. */
export function senderFrom(env: Env): Sender | null {
  if (env.MAIL_FOLDER) return intoFolder(env.MAIL_FOLDER);
  return env.RESEND_API_KEY && env.MAIL_FROM ? resend(env.RESEND_API_KEY, env.MAIL_FROM) : null;
}

type Person = { id: string; zone: string; since: Since; counted: number; held: Record<string, string>; letterOn: string | null; letterThrough: string | null; prices: boolean };

/**
 * Who is let in and has something switched on: the rules of lib/auth/owner.ts and access.ts, turned around, for here it is
 * the database that knows whose an address is. run.test.ts holds them against each other.
 */
async function peopleOf(query: Query, env: Env): Promise<Person[]> {
  // Once an id is set, no address makes an owner.
  const ids = list(env.ADMIN_USER_IDS).filter((id) => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id));
  const owners = list(env.ADMIN_USER_IDS).length > 0 ? [] : list(env.ADMIN_EMAILS?.toLowerCase());
  const testers = list(env.FALCON_TESTERS?.toLowerCase()).filter((address) => !owners.includes(address));
  const read = async (addresses: string[], of: string[]) => {
    if (addresses.length === 0 && of.length === 0) return [];
    const rows = await query("select id, zone, kinds, counted, held, letter_on::text, letter_through::text from falcon.email_people($1, $2, $3)", [addresses, of, TERMS_VERSION]);
    return rows.map((r): Person => {
      // Theirs is one of these addresses, and which one makes no difference to the rule.
      const user = { id: r.id, email: addresses[0] ?? "", verified: true };
      return {
        ...{ id: r.id, zone: r.zone, held: r.held, letterOn: r.letter_on, letterThrough: r.letter_through },
        since: Object.fromEntries(Object.entries(r.kinds as Record<string, string>).map(([kind, at]) => [kind, Date.parse(at)])),
        counted: r.counted === null ? 0 : new Date(r.counted).getTime(),
        prices: maySeePrices(user, env),
      };
    });
  };
  const first = await read(owners, ids);
  const others = await read(testers, []);
  // Whose last count is the oldest comes first, so that nobody is left out twice when a run has no time for all.
  return [...first, ...others.filter((p) => !first.some((f) => f.id === p.id))].sort((a, b) => a.counted - b.counted);
}

/** Strong events of the last days at these companies, without amendments of one that is there. Only columns that every page may show. */
async function strongAt(query: Query, ciks: string[], from: number, now: number): Promise<Strong[]> {
  if (ciks.length === 0) return [];
  const rows = await query(
    `select e.accession, e.cik::text as cik, e.ticker, e.company, e.form, e.items, e.type, e.evidence, e.url, e.accepted_at
     from falcon.events e
     where e.strength = 'strong' and e.cik = any ($1::bigint[]) and e.accepted_at > $2 and e.accepted_at <= $3
       and not (e.form like '%/A' and exists (select from falcon.events b where b.cik = e.cik and b.type = e.type and b.accepted_at < e.accepted_at and b.accepted_at > e.accepted_at - interval '120 days'))
     order by e.accepted_at, e.accession`,
    [ciks, ...[from, now].map((at) => new Date(at).toISOString())],
  );
  return rows.map(({ accepted_at, ...r }) => ({ ...(r as Omit<Strong, "at">), at: new Date(accepted_at).getTime() }));
}

function countAll(times: Time[], pack: FilesPack, from: number) {
  const heard: Heard = { from, notices: [], skipped: [] };
  const work = together(times, pack, undefined, undefined, heard);
  const began = Date.now();
  for (;;) {
    const { done, value } = work.next();
    if (done) return { count: value, heard };
    if (Date.now() - began > COUNTING) throw new Error("The count took too long");
  }
}

/** One for a run: the files of a pack are some hundred megabytes. */
function newestPack(query: Query): () => Promise<FilesPack> {
  let read: Promise<FilesPack> | undefined;
  const fetchIt = async () => {
    let last: { folder: string; pack: FilesPack } | undefined;
    const check = async (folder: string) => (last = { folder, pack: await readPack(folder) });
    const newest = async () => (await query(`select to_char(built at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as built, files from falcon.packs order by packs.built desc limit 1`))[0] as never;
    await packKeeper({ root: path.join(os.tmpdir(), "falcon-emails"), newest, check, patience: 10 * 60_000 })();
    // Reading it a second time is saved. Nothing new was fetched: it is one from an earlier run in this folder.
    if (!last) throw new Error("There is no price data");
    return last.pack;
  };
  return () => (read ??= fetchIt());
}

/** Counts and notes for one person. Returns how many things are new. */
async function noteFor(person: Person, { query, now }: Options, events: Strong[], follows: Follow[], due: { saturday: string | null; pack: FilesPack | null }, rows: Record<string, any>): Promise<number> {
  const { since } = person;
  const note = async (noted: Noted[], more: { counted?: string; held?: Record<string, string>; letterOn?: string; letterThrough?: string } = {}) =>
    noted.length === 0 && Object.keys(more).length === 0 ? 0 : (await query("select falcon.note_emails($1, $2, $3, $4, $5, $6, $7) as n", [person.id, JSON.stringify(noted), new Date(now).toISOString(), more.counted ?? null, more.held ? JSON.stringify(more.held) : null, more.letterOn ?? null, more.letterThrough ?? null]))[0].n as number;
  const instants = (all: [string, string][]) => new Map(all.map(([cik, at]) => [cik, Date.parse(at)]));
  const followed = instants(follows.map((f) => [f.cik, f.since]));
  // First what was filed: it is news at once, and a notice of the same filing then says nothing new.
  let n = await note(fromFilings(events, { followed, held: instants(Object.entries(person.held)) }, since, now));
  const { pack, saturday } = due;
  if (!pack) return n;

  const all = withDecisions(
    timesFrom(rows.times, rows.workflows),
    // Trades by hand are inside of the switch for prices (lib/auth/price-views.ts).
    person.prices ? rows.decisions.map((d: Record<string, any>) => ({ id: d.id, cik: String(d.cik), side: d.side, size: Number(d.size), days: d.days, reason: "", decidedAt: iso(d.decided_at), takenBackAt: d.taken_back_at && iso(d.taken_back_at), closedAt: d.closed_at && iso(d.closed_at) })) : [],
    pack.placeOf,
  );
  const from = Math.max(0, Math.min(nextOpen(pack, now - OLDEST) - 1, saturday ? firstOf(pack, pack.days.length, person.letterThrough) - SLACK : Infinity));
  const counted = { times: all, pack, ...countAll(all, pack, from) };
  const accessions = accessionsOf(counted);
  const named = accessions.length > 0 ? await query("select e.accession, e.type, e.form, e.items, e.evidence from falcon.events e where e.accession = any ($1::text[])", [accessions]) : [];
  const told: Counted = { ...counted, titles: new Map(named.map((r) => [r.accession as string, titleOf(r as Parameters<typeof titleOf>[0])])) };
  n += await note(fromWorkflows(told, since, now), { counted: pack.built, held: heldOf(told) });
  if (saturday) {
    const letter = letterOf(told, [...followed.keys()], saturday, person.letterThrough);
    // Also when there is none, so that nobody looks again until the next Saturday.
    n += await note(letter ? [{ key: `letter:${saturday}`, kind: "letter", item: letter }] : [], { letterOn: saturday, letterThrough: pack.days[told.count.end - 1] ?? pack.days[0] });
  }
  return n;
}
/** Some kinds of events may be known for fewer days than the prices, and the count then ends earlier. */
const SLACK = 5;
type Follow = { cik: string; since: string };
const iso = (moment: string) => new Date(moment).toISOString();

/** Sends what waits, as far as the limits let it. The person who waits longest is first, so that a full day at Resend is not always the same one's. */
async function sendAll({ query, now, log }: Options, sender: Sender, people: Person[], ran: Ran): Promise<void> {
  const waiting = await query("select user_id, key, kind, item from falcon.waiting_emails($1)", [people.map((p) => p.id)]);
  const mine = new Map<string, { key: string; kind: Kind; item: Item }[]>();
  for (const { user_id, ...w } of waiting) mine.set(user_id, [...(mine.get(user_id) ?? []), w as { key: string; kind: Kind; item: Item }]);
  const began = Date.now();
  const at = new Date(now).toISOString();
  for (const [id, all] of mine) {
    if (Date.now() - began > SENDING) return log("emails: the rest waits for the next run");
    // The letter is a mail of its own, and what else there is comes in the next one.
    const letter = all.find((w) => w.kind === "letter");
    const batch = letter ? [letter] : all;
    const [mail] = await query("select id, address, stop from falcon.reserve_email($1, $2, $3)", [id, batch.map((w) => w.key), at]);
    if (!mail) continue;
    // From here on it is never sent again, whatever happens, unless Resend surely has nothing of it.
    const { did, why } = await sender({ id: mail.id, to: mail.address, ...mailOf(batch, mail.stop) });
    if (did === "left") {
      ran.left++;
      ran.failed.push(`a mail may not have arrived (${why})`);
      continue;
    }
    await query("select falcon.close_email($1, $2, $3)", [mail.id, did === "sent", at]);
    if (did === "sent") ran.sent++;
    else {
      ran.failed.push(`Resend takes no mail now (${why}); they wait for the next run`);
      return;
    }
  }
}

/** Null: nothing is set up, or the tables are not there. It throws only when the database does not answer. */
export async function runEmails(options: Options): Promise<Ran | null> {
  const { query, env, now, log } = options;
  const sender = options.sender ?? senderFrom(env);
  if (!sender) return null;
  if (!(await query("select to_regprocedure('falcon.email_people(text[],uuid[],date)') is not null as there"))[0].there) return null;
  const ran: Ran = { noted: 0, sent: 0, left: 0, failed: [] };
  const people = await peopleOf(query, env);
  if (people.length === 0) return ran;

  const [newest] = await query("select built from falcon.packs order by built desc limit 1");
  const built = newest ? new Date(newest.built).getTime() : 0;
  const rows = new Map<string, Record<string, any>>();
  for (const p of people) rows.set(p.id, (await query("select falcon.email_rows($1) as r", [p.id]))[0].r ?? { times: [], workflows: [], decisions: [], follows: [] });
  const all = people.flatMap((p) => (p.since.companies === undefined ? [] : [...Object.keys(p.held), ...rows.get(p.id)!.follows.map((f: Follow) => f.cik)]));
  const events = await strongAt(query, [...new Set(all)], now - OLDEST, now);
  const getPack = options.pack ?? newestPack(query);

  const began = Date.now();
  for (const person of people) {
    if (Date.now() - began > ALL_COUNTING) {
      log("emails: the rest is counted in the next run");
      break;
    }
    try {
      const saturday = person.since.letter === undefined ? null : letterDue(person.zone, now, person.letterOn);
      const { follows } = rows.get(person.id)!;
      const pack = built > 0 && (built > person.counted || saturday) ? await getPack() : null;
      ran.noted += await noteFor(person, options, events, follows, { saturday, pack }, rows.get(person.id)!);
    } catch (e) {
      // One person's trouble is nobody else's. The next run tries again.
      ran.failed.push(`what there is to tell somebody could not be found out (${kindOf(e)})`);
      log(`emails: one person could not be counted: ${kindOf(e)}`);
    }
  }
  await sendAll(options, sender, people, ran);
  return ran;
}
