/**
 * Plays past days of the emails for two invented people, with an empty database in memory, and sends nothing:
 *
 *   node --import tsx scripts/replay-emails.ts <folder> [--pack <folder of price data>] [--days 10]
 *
 * It writes each mail into <folder> as .html and .txt, then plays the same days once more: that writes none. Without
 * --pack the companies and prices are invented too. With it the mails name real companies: keep them out of git.
 * test/emails.test.ts plays the invented ones.
 */

import path from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { emailsJob } from "../src/emails.ts";
import { A, B, TERMS, emailDatabase } from "../test/emails-db.ts";

const web = (file: string) => import(new URL(`../../../apps/web/${file}`, import.meta.url).href);
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const iso = (at: number) => new Date(at).toISOString();

/** Companies, prices and events of 2026 that are all invented, as the app reads a pack from its files. */
export async function inventedPack(): Promise<any> {
  const { packOf, sampleData } = await web("app/app/workflows/fixtures/invented.ts");
  const pack = packOf(sampleData());
  // As SEC's filings are numbered.
  const filing = (n: number) => ({ ...pack.filing(n), id: `0009${String(pack.recorded[n].company).padStart(6, "0")}-26-${String(n).padStart(6, "0")}-${pack.recorded[n].type}`, url: `https://www.sec.gov/Archives/edgar/data/${9000 + pack.recorded[n].company}/${n}` });
  return { ...pack, filing, cikOf: (place: number) => String(9000 + place), placeOf: (cik: string) => (pack.tickers[Number(cik) - 9000] === undefined ? -1 : Number(cik) - 9000) };
}

/** Which of the pack's events the rules of falcon.events call strong, with their names and forms there. */
const STRONG: Record<string, { type: string; form: string; items: string[] }> = {
  impairment: { type: "impairment", form: "8-K", items: ["2.06"] },
  restate: { type: "restatement", form: "8-K", items: ["4.02"] },
  late: { type: "late filing", form: "NT 10-Q", items: [] },
  delist: { type: "listing notice", form: "8-K", items: ["3.01"] },
  debt: { type: "debt accelerated", form: "8-K", items: ["2.04"] },
};

const flow = (boxes: Record<string, object>, ...lines: string[]) => ({ boxes: Object.entries(boxes).map(([id, body]) => ({ id, ...body })), lines: lines.map((l) => ({ from: l[0], to: l[1] })) });
const trade = (what: "buy" | "short", days: number) => ({ kind: "action", do: what, size: 5, days, lossLimit: 5, profitTarget: 5 });
const event = (kind: string) => ({ kind: "event", event: kind });
const notify = { kind: "action", do: "notify" };
export const WORKFLOWS = {
  late: { name: "Short after late filings", flow: flow({ e: event("late"), a: trade("short", 4), n: notify }, "ea", "en") },
  trouble: { name: "Trouble in the books", flow: flow({ e: event("impairment"), f: event("restate"), n: notify }, "en", "fn") },
  results: { name: "Buy after results", flow: flow({ e: event("earnings"), a: trade("buy", 5) }, "ea") },
  month: { name: "Every month", flow: flow({ e: event("month"), n: notify }, "en") },
};

/** The database at the first moment: Ann is the owner and has everything on, Ben is a tester with three kinds in a zone of odd minutes. */
export async function setUp(pack: any, from: number) {
  const db = await emailDatabase();
  const places = pack.tickers.map((_: string, i: number) => i).filter((i: number) => i !== pack.benchmark);
  await db.owner("insert into falcon.companies (cik, name, ticker, symbols) select c.cik, c.name, c.ticker, array[c.ticker] from jsonb_to_recordset($1::jsonb) as c (cik bigint, name text, ticker text)", [JSON.stringify(places.map((i: number) => ({ cik: pack.cikOf(i), name: pack.names[i], ticker: pack.tickers[i] })))]);
  const strong = pack.recorded.flatMap((e: any, n: number) => (STRONG[e.type] && e.at > from - 20 * DAY ? [{ ...STRONG[e.type], accession: pack.filing(n).id.slice(0, 20), cik: pack.cikOf(e.company), ticker: pack.tickers[e.company], company: pack.names[e.company], url: pack.filing(n).url, at: iso(e.at) }] : []));
  await db.owner(
    `insert into falcon.events (accession, cik, ticker, company, form, items, type, strength, rule, reason, evidence, url, accepted_at, origin)
     select e.accession, e.cik, e.ticker, e.company, e.form, e.items, e.type, 'strong', 'replay', 'replay', '', e.url, e.at, 'backfill'
     from jsonb_to_recordset($1::jsonb) as e (accession text, cik bigint, ticker text, company text, form text, items text[], type text, url text, at timestamptz) on conflict do nothing`,
    [JSON.stringify(strong)],
  );
  const person = async (who: string, workflows: Partial<typeof WORKFLOWS>, kinds: string[], zone: string, follows: string[]) => {
    await db.as(who, "insert into account_terms (version, adult) values ($1, true)", [TERMS]);
    for (const [id, { name, flow }] of Object.entries(workflows)) await db.as(who, "insert into demo_workflows (id, data) values ($1, $2)", [id, JSON.stringify({ schema: 5, id, name, on: true, version: 1, ran: {}, flow, history: [], tested: [] })]);
    for (const cik of follows) await db.as(who, "insert into demo_follows (cik) values ($1)", [cik]);
    await db.as(who, "select set_demo_emails($1, $2)", [kinds, zone]);
  };
  // Some of the companies that something will happen to, so that there is something to tell.
  const soon = [...new Set(strong.filter((e: any) => Date.parse(e.at) > from).map((e: any) => e.cik as string))] as string[];
  await person(A, WORKFLOWS, ["trades", "notices", "companies", "letter"], "Europe/Istanbul", soon.slice(0, 4));
  await person(B, { results: WORKFLOWS.results }, ["trades", "companies", "letter"], "Asia/Kathmandu", soon.slice(2, 5));
  // The database's clock is today's, and all of this was in the past.
  await db.owner("update demo_workflow_times set since = $1", [iso(from - 14 * DAY)]);
  await db.owner("update demo_email_kinds set since = $1", [iso(from)]);
  await db.owner("update demo_follows set followed_at = $1", [iso(from)]);
  return db;
}

export const ENV = { ADMIN_EMAILS: "ann@example.com", FALCON_TESTERS: "ben@example.com" };
type Database = Awaited<ReturnType<typeof setUp>>;

/** Runs from one moment to another as Railway does. A day's prices are there at 6:10 UTC of the next one. */
export async function play(db: Database, whole: any, from: number, to: number, o: { env?: Record<string, string>; sender?: unknown; everyMinutes?: number; again?: boolean }): Promise<string[]> {
  const { packAfter } = await web("app/app/workflows/fixtures/cut.ts");
  const said: string[] = [];
  const say = (at: number) => (line: string) => void said.push(`${iso(at)} ${line}`);
  let made: { day: number; pack: any } | undefined;
  for (let now = from; now <= to; now += (o.everyMinutes ?? 15) * MINUTE) {
    const ready = Math.floor((now - 370 * MINUTE) / DAY) * DAY + 370 * MINUTE;
    const day = whole.closes.findLastIndex((close: number) => close < ready);
    const built = iso(ready);
    if (made?.day !== day) {
      made = { day, pack: { ...packAfter(whole, day, ready), built } };
      if (!o.again) await db.owner("insert into falcon.packs (built, last_day, through, folder, files) values ($1, $2, '{}', 'replay', '[]')", [built, whole.days[day]]);
    }
    await emailsJob({ db: db.db, send: async (text) => say(now)(`DISCORD ${text}`), log: say(now), nowMs: now, env: { ...ENV, ...o.env }, pack: async () => made!.pack, sender: o.sender });
  }
  return said;
}

async function main() {
  const { positionals, values } = parseArgs({ allowPositionals: true, options: { pack: { type: "string" }, days: { type: "string", default: "10" } } });
  if (!positionals[0]) throw new Error("Which folder?");
  const folder = path.resolve(positionals[0]);
  const pack = values.pack ? await (await web("app/app/workflows/pack-files.ts")).readPack(path.resolve(values.pack)) : await inventedPack();
  const to = pack.closes.at(-1) + 14 * 60 * MINUTE;
  const from = Math.floor((to - Number(values.days) * DAY) / DAY) * DAY;
  const db = await setUp(pack, from);
  for (const [name, again] of [["first", false], ["second", true]] as const) {
    const said = await play(db, pack, from, to, { env: { MAIL_FOLDER: path.join(folder, name) }, everyMinutes: 30, again });
    console.log(`${name} time, ${iso(from)} to ${iso(to)}:\n${said.join("\n") || "nothing was noted, sent or wrong"}\n`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().then(() => process.exit(0));
