/**
 * The whole way of an email, on invented companies, people and days: from the database and the web app's own count to a
 * sender of our own. No mail service and no network is asked anywhere here.
 */

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { before, test } from "node:test";
import { deleteOldEmails, emailsJob } from "../src/emails.ts";
import { WORKFLOWS, inventedPack, play, setUp } from "../scripts/replay-emails.ts";
import { A, B, BEFORE, NAME, TERMS, emailDatabase } from "./emails-db.ts";
import { MIGRATIONS } from "./helpers.ts";

const [HOUR, DAY] = [3_600_000, 24 * 3_600_000];
const at = (moment: string) => Date.parse(`${moment}Z`);
// Ten days, with one Saturday in them.
const [FROM, TO] = [at("2026-12-15T00:00"), at("2026-12-25T08:00")];

type Mail = { id: string; to: string; subject: string; text: string; html: string; headers: Record<string, string> };
/** Keeps what it gets. `fail` says what happens instead. */
function box(fail?: (n: number) => { did: string; why?: string } | undefined) {
  const mails: Mail[] = [];
  let n = 0;
  const sender = async (mail: Mail) => {
    const answer = fail?.(++n);
    if (!answer) mails.push(mail);
    return answer ?? { did: "sent" };
  };
  return { mails, sender };
}
let pack: any;
before(async () => (pack = await inventedPack()));

test("ten past days: the right mails to the right people, with no number of a price, and a second time none", async () => {
  const db = await setUp(pack, FROM);
  const folder = mkdtempSync(path.join(os.tmpdir(), "mails-"));
  const said = await play(db, pack, FROM, TO, { env: { MAIL_FOLDER: folder }, everyMinutes: 60 });
  const files = readdirSync(folder).filter((f) => f.endsWith(".txt"));
  const mails = files.map((f) => readFileSync(path.join(folder, f), "utf8"));
  assert.ok(!said.some((line) => /DISCORD|wrong/.test(line)), said.join("\n"));
  const to = (address: string) => mails.filter((m) => m.startsWith(`To: ${address}\n`)).join("\n");
  const [ann, ben] = [to("Ann@Example.com"), to("ben@example.com")];
  assert.ok(ann && ben);

  // Each kind is there, for whom it is on.
  assert.match(ann, /Short after late filings shorted .+\nAt the open on \w+, December \d+, after this event of \w+, December \d+: .+\.\nFiling at SEC: https:\/\/www\.sec\.gov\/.+\nWorkflow in Falcon: https:\/\/app\.getfalcon\.co\/workflows\?id=late/);
  assert.match(ann, /Short after late filings closed .+\nAt the open on .+\. It was opened on /);
  assert.match(ann, /Noticed by (Short after late filings|Trouble in the books)|Filed on .+ You follow this company\./);
  assert.match(ann, /Subject: Your week in Falcon/);
  assert.ok(!ben.includes("Short after late filings") && !ben.includes("Noticed by"), "nothing of somebody else, and no kind that is off");

  // Everybody gets the letter on the morning of Saturday the 19th by their own clock, once.
  const letters = await db.owner("select user_id, noted_at from demo_email_items where kind = 'letter' order by noted_at");
  const annsLetter = letters.find((l) => l.user_id === A);
  assert.equal(annsLetter.noted_at.toISOString(), "2026-12-19T05:00:00.000Z", "8:00 in Istanbul");
  for (const l of letters) if (l.user_id === B) assert.ok(l.noted_at >= new Date("2026-12-19T02:15Z") && l.noted_at < new Date("2026-12-19T03:15Z"), "8:00 in Kathmandu");

  // No price, percent, amount or result for anybody, and nothing that a page may not show.
  for (const mail of mails) assert.doesNotMatch(mail.replace(/https?:\S+/g, ""), /[$%]|\d\.\d|profit|loss|shares at|replay/i);
  // Not too many.
  for (const who of [A, B]) {
    const sent = (await db.owner("select distinct email, reserved_at from demo_email_items where user_id = $1 and email is not null order by reserved_at", [who])).map((r) => r.reserved_at.getTime());
    sent.forEach((t, i) => {
      assert.ok(i === 0 || t - sent[i - 1] >= 2 * HOUR);
      assert.ok(sent.filter((s) => s > t - DAY && s <= t).length <= 5);
    });
  }
  // What was said is gone, the key stays.
  assert.deepEqual(await db.owner("select count(*)::int as n from demo_email_items where sent_at is not null and item is not null"), [{ n: 0 }]);

  assert.deepEqual(await play(db, pack, FROM, TO, { env: { MAIL_FOLDER: folder }, everyMinutes: 60, again: true }), []);
  assert.equal(readdirSync(folder).filter((f) => f.endsWith(".txt")).length, files.length);
});

/** A moment with much to tell: some days are played with a sender that takes nothing. */
async function waiting(o: { until?: number } = {}) {
  const db = await setUp(pack, FROM);
  const until = o.until ?? at("2026-12-18T21:00");
  await play(db, pack, FROM, until, { sender: async () => ({ did: "back", why: "HTTP 429" }), everyMinutes: 180 });
  const run = (now: number, sender: unknown, log: string[] = []) => emailsJob({ db: db.db, send: async (t) => void log.push(t), log: (l) => log.push(l), nowMs: now, env: { ADMIN_EMAILS: "ann@example.com", FALCON_TESTERS: "ben@example.com" }, pack: async () => assert.fail("there are no new prices"), sender });
  return { db, until, run };
}

test("two runs at the same time send each thing once", async () => {
  const { until, run } = await waiting();
  const { mails, sender } = box();
  await Promise.all([run(until + HOUR, sender), run(until + HOUR, sender), run(until + HOUR, sender)]);
  assert.deepEqual(mails.map((m) => m.to).sort(), [...new Set(mails.map((m) => m.to))].sort(), "one mail for each person");
  assert.ok(mails.length > 0);
  // The rest came together in it, and there is nothing left for the next one.
  assert.match(mails.map((m) => m.subject).join("\n"), /, and \d+ more/);
});

test("Resend takes nothing: all of it waits and comes later. Nobody can say: it is not sent again", async () => {
  const { db, until, run } = await waiting();
  const log: string[] = [];
  const open = async () => (await db.owner("select count(*)::int as n from demo_email_items where email is null"))[0].n;
  const all = await open();
  await run(until + HOUR, box(() => ({ did: "back", why: "HTTP 401" })).sender, log);
  assert.ok(all > 0 && (await open()) >= all, "with what came in that hour");
  assert.match(log.join("\n"), /Resend takes no mail now \(HTTP 401\)/);
  await run(until + 2 * HOUR, box(() => ({ did: "left", why: "no answer" })).sender, log);
  assert.equal(await open(), 0);
  const { mails, sender } = box();
  await run(until + 5 * HOUR, sender, log);
  assert.equal(mails.length, 0);
  assert.doesNotMatch(log.join("\n"), /@|1111-|2222-/, "nobody is named in the log");
});

test("a run that breaks off after reserving sends that mail never, and a sender that throws holds nobody else up", async () => {
  const { until, run } = await waiting();
  const log: string[] = [];
  await run(until + HOUR, async () => { throw new Error("broke for ann@example.com"); }, log);
  assert.match(log.join("\n"), /<address>/);
  assert.doesNotMatch(log.join("\n"), /ann@/);
  const { mails, sender } = box();
  await run(until + 4 * HOUR, sender);
  assert.ok(mails.length <= 1, "only whoever was not reserved yet");
});

test("switched off, no longer invited, or not agreed to today's terms: nothing comes, also not what waits", async () => {
  const { db, until, run } = await waiting();
  await db.as(A, "select set_demo_emails('{}', 'UTC')");
  const { mails, sender } = box();
  const job = (env: Record<string, string>) => emailsJob({ db: db.db, send: async () => undefined, log: () => undefined, nowMs: until + HOUR, env, pack: async () => assert.fail("there are no new prices"), sender });
  await job({ ADMIN_EMAILS: "ann@example.com" });
  assert.equal(mails.length, 0, "Ben is not on a list any more, and Ann switched it off");
  await db.owner("delete from account_terms where user_id = $1", [B]);
  await run(until + HOUR, sender);
  assert.equal(mails.length, 0);
  await db.as(B, "insert into account_terms (version, adult) values ($1, true)", [TERMS]);
  await run(until + HOUR, sender);
  assert.deepEqual(mails.map((m) => m.to), ["ben@example.com"]);
});

test("a corrected filing is not told again, and what is older than a week never", async () => {
  const { db, until, run } = await waiting({ until: FROM });
  const cik = (await db.owner("select cik from demo_follows where user_id = $1 order by cik limit 1", [A]))[0].cik;
  const add = (accession: string, form: string, accepted: number) =>
    db.owner("insert into falcon.events (accession, cik, ticker, company, form, items, type, strength, rule, reason, url, accepted_at, origin) values ($1, $2, 'ZZZ', 'Zeta', $3, '{4.02}', 'restatement', 'strong', 'secret rule', 'secret reason', 'https://www.sec.gov/Archives/x', $4, 'backfill')", [accession, cik, form, new Date(accepted).toISOString()]);
  await db.owner("update demo_follows set followed_at = $1", [new Date(FROM - 30 * DAY).toISOString()]);
  await db.owner("update demo_email_kinds set since = $1", [new Date(FROM - 30 * DAY).toISOString()]);
  await add("0000000009-26-000001", "8-K", until - 8 * DAY);
  await add("0000000009-26-000002", "8-K", until - HOUR);
  const { mails, sender } = box();
  const told = () => mails.flatMap((m) => m.text.match(/^Zeta: .+$/gm) ?? []);
  await run(until, sender);
  assert.equal(new Set(told()).size, 1);
  const n = told().length;
  await add("0000000009-26-000003", "8-K/A", until + HOUR);
  await run(until + 3 * HOUR, sender);
  assert.equal(told().length, n);
  assert.doesNotMatch(mails.map((m) => m.html).join(""), /secret/);
});

test("without the tables, without settings and without people nothing happens, and nothing goes wrong", async () => {
  const log: string[] = [];
  const d = (db: any, env: Record<string, string>, sender?: unknown) => ({ db, send: async (t: string) => void log.push(t), log: (l: string) => void log.push(l), nowMs: FROM, env, sender, pack: async () => assert.fail("no prices are needed") });
  const old = await emailDatabase([...MIGRATIONS, ...BEFORE]);
  await emailsJob(d(old.db, { ADMIN_EMAILS: "ann@example.com" }, box().sender));
  await deleteOldEmails(d(old.db, {}));
  await emailsJob(d({ query: () => assert.fail("nothing is read") }, { ADMIN_EMAILS: "ann@example.com", RESEND_API_KEY: "x" }));
  const db = await emailDatabase([...MIGRATIONS, ...BEFORE, NAME]);
  await emailsJob(d(db.db, {}, box().sender));
  await deleteOldEmails(d(db.db, {}));
  assert.equal(log.length, 0);
  // A database that does not answer is told in the first run after nine in New York, once a day and not every quarter hour.
  const broken = { query: async () => { throw new Error("gone for ann@example.com"); } };
  for (const now of ["2026-12-15T13:59", "2026-12-15T14:00", "2026-12-15T14:15"]) await emailsJob({ ...d(broken, {}, box().sender), nowMs: at(now) });
  assert.equal(log.filter((l) => l.startsWith("Falcon emails:")).length, 1);
  assert.doesNotMatch(log.join("\n"), /ann@/);
});

test("the invented workflows are ones that the app could have saved", async () => {
  const { readQuestion } = await import(new URL("../../../apps/web/app/app/workflows/run/answer.ts", import.meta.url).href);
  for (const { flow, name } of Object.values(WORKFLOWS)) assert.ok(readQuestion(JSON.stringify({ flow })), name);
});
