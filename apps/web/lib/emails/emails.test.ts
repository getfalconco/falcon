// Run: pnpm --filter web test
// What the emails say, when, to whom and how they are handed over. packages/data-jobs/test/emails.test.ts plays whole days with a database.
import assert from "node:assert/strict";
import { test } from "node:test";
import { endsAt } from "@/app/app/workflows/account";
import { HOUR, at, flow, small } from "@/app/app/workflows/fixtures/small";
import type { Workflow } from "@/app/app/workflows/model";
import type { FilesPack } from "@/app/app/workflows/pack-files";
import type { Time } from "@/app/app/workflows/saved";
import { together, type Heard } from "@/app/app/workflows/together";
import { isLetIn } from "../auth/access";
import { isOwner } from "../auth/owner";
import { ALL_KINDS, isZone, readStop, stopPath, type Kind } from "./kinds";
import { mailOf } from "./mail";
import { runEmails, senderFrom } from "./run";
import { resend } from "./send";
import { firstOf, fromFilings, fromWorkflows, heldOf, letterOf, type Counted, type Entry, type Strong } from "./tell";
import { letterDue } from "./when";
import { SKIPPED, closedBecause, names } from "./words";

const CODE = "0a1b2c3d-1111-4111-8111-0123456789ab";
const utc = (moment: string) => Date.parse(`${moment}Z`);

test("the letter: 8 in the morning on Saturday by the clock there, in summer and winter, and once", () => {
  for (const [zone, first] of [
    ["America/New_York", "2026-03-07T13:00"], // The day before the clocks change, and a week later.
    ["America/New_York", "2026-03-14T12:00"],
    ["Europe/Berlin", "2026-10-24T06:00"],
    ["Europe/Berlin", "2026-10-31T07:00"],
    ["Asia/Kathmandu", "2026-12-19T02:15"],
    ["Australia/Lord_Howe", "2026-12-18T21:00"],
    ["Pacific/Kiritimati", "2026-12-18T18:00"],
    ["Pacific/Pago_Pago", "2026-12-19T19:00"],
    ["UTC", "2026-12-19T08:00"],
  ]) {
    const [now, saturday] = [utc(first), new Date(utc(first) + 14 * HOUR).toISOString().slice(0, 10)];
    assert.equal(letterDue(zone, now - 60_000, null), null, `${zone}, a minute before`);
    const due = letterDue(zone, now, null)!;
    assert.equal(new Date(due).getUTCDay(), 6, zone);
    assert.ok(Math.abs(Date.parse(due) - Date.parse(saturday)) <= 24 * HOUR);
    assert.equal(letterDue(zone, now + 11 * HOUR, null), due, `${zone}, still when the job was away`);
    assert.equal(letterDue(zone, now + 12 * HOUR, null), null, `${zone}, not in the evening`);
    assert.equal(letterDue(zone, now + HOUR, due), null, `${zone}, not twice`);
  }
  // Somebody who moves west has the same Saturday once more, but not its letter.
  assert.equal(letterDue("America/Los_Angeles", utc("2026-12-19T17:00"), "2026-12-19"), null);
  assert.equal(letterDue("Not/AZone", utc("2026-12-19T09:00"), null), "2026-12-19");
});

test("time zones and links from outside: only known ones", () => {
  for (const zone of ["Europe/Istanbul", "UTC", "America/Argentina/Buenos_Aires", "Asia/Katmandu"]) assert.ok(isZone(zone), zone);
  for (const zone of ["", "Mars/Base", "+03:00", "Europe/Istanbul\n", null, 3, "a".repeat(80)]) assert.ok(!isZone(zone), String(zone));
  const read = (path: string) => readStop(new URL(path, "https://x.test").searchParams);
  assert.deepEqual(read(stopPath(CODE, ["trades", "letter"])), { code: CODE, kinds: ["trades", "letter"] });
  assert.deepEqual(read(`/?t=${CODE}&k=trades.trades.other.__proto__`), { code: CODE, kinds: ["trades"] });
  for (const path of ["/", `/?t=${CODE}`, `/?t=${CODE}&k=other`, "/?t=1&k=trades", `/?t=${CODE}x&k=trades`, `/?t='or''='&k=trades`]) assert.equal(read(path), null, path);
});

/** Two workflows on the small market: one trades after an impairment, the other only notices. */
function count(events: Parameters<typeof small>[0], more: Parameters<typeof small>[1] = {}, days = 3): Counted {
  const base = small(events, more);
  const pack = { ...base, cikOf: (p: number) => String(900 + p), placeOf: (cik: string) => (base.tickers[Number(cik) - 900] ? Number(cik) - 900 : -1), built: "2026-06-13T06:10:00.000Z", filing: (n: number) => ({ ...base.filing(n), id: `0000000900-26-00000${n}-impairment` }) } as unknown as FilesPack;
  const time = (workflow: string, name: string, boxes: Parameters<typeof flow>[0], ...lines: string[]): Time => ({ workflow, name, version: 1, flow: flow(boxes, ...lines) as Workflow["flow"], since: new Date(at(0, -1)).toISOString() }) as Time;
  const times = [
    time("buys", "Buys falls", { e: { kind: "event", event: "impairment" }, a: { kind: "action", do: "buy", size: 5, days, lossLimit: null } }, "ea"),
    time("sees", "Sees <all>", { e: { kind: "event", event: "impairment" }, n: { kind: "action", do: "notify" } }, "en"),
  ];
  const heard: Heard = { from: 0, notices: [], skipped: [] };
  const work = together(times, pack, undefined, undefined, heard);
  let step = work.next();
  while (!step.done) step = work.next();
  return { times, pack, count: step.value, heard, titles: new Map([["0000000900-26-000000", "Reported a write-down in the value of assets"]]) };
}
const ALL = Object.fromEntries(ALL_KINDS.map((k) => [k, 0]));
const entry = (n: { item: unknown }) => n.item as Entry;

test("what workflows did: trades and notices with their reason and links, only since the kind is on, and never a number of a price", () => {
  const counted = count([["AAA", at(1, 2)], ["BBB", at(6, 2)]]);
  const now = at(9, 12);
  const told = fromWorkflows(counted, ALL, now);
  // The first event and its buy are more than a week ago, the end of that buy is not.
  assert.deepEqual(told.map((n) => n.key).sort(), ["closed:buys:900:2026-06-03", "notice:0000000900-26-000001-impairment", "opened:buys:901:2026-06-10"]);
  const opened = told.find((n) => n.key.startsWith("opened:buys:901"))!;
  assert.equal(entry(opened).title, "Buys falls bought BBB");
  assert.equal(entry(opened).text, "At the open on Wednesday, June 10, after this event of Tuesday, June 9: Impairment.");
  assert.equal(entry(opened).path, "/workflows?id=buys");
  const notice = told.find((n) => n.kind === "notices")!;
  assert.match(entry(notice).text, /Noticed by Sees <all>\./);
  assert.match(entry(notice).sec!, /^https:\/\/www\.sec\.gov\//);
  assert.equal(notice.filing, "0000000900-26-000001");
  for (const n of told) assert.doesNotMatch(JSON.stringify(n.item), /[$%]|\d\.\d/);

  // Only what came after a kind was switched on, and nothing of one that is off.
  assert.deepEqual(fromWorkflows(counted, { trades: at(6, 0) }, now).map((n) => n.key), ["opened:buys:901:2026-06-10"]);
  assert.deepEqual(fromWorkflows(counted, {}, now), []);
  // Nothing older than a week.
  assert.deepEqual(fromWorkflows(counted, ALL, at(9, 0) + 30 * 24 * HOUR), []);
});

test("events: only at companies that are followed or held, from after that began", () => {
  const event = (accession: string, cik: string, moment: number): Strong => ({ accession, cik, ticker: "FNL", company: "FENLARK APPAREL INC", form: "8-K", items: ["2.06"], type: "impairment", evidence: null, url: "https://www.sec.gov/Archives/x", at: moment });
  const now = at(9, 12);
  const events = [event("a", "1", at(8, 0)), event("b", "1", at(9, 0)), event("c", "2", at(9, 0)), event("d", "3", at(9, 0))];
  const told = fromFilings(events, { followed: new Map([["1", at(8, 3)]]), held: new Map([["1", at(8, 3)], ["2", at(9, 3)]]) }, ALL, now);
  assert.deepEqual(told.map((n) => n.filing), ["b"]);
  assert.match(entry(told[0]).text, /^Filed on Friday, June 12\. You follow and hold this company\.$/);
  assert.deepEqual(fromFilings(events, { followed: new Map([["1", 0]]), held: new Map() }, {}, now), []);
});

test("the letter says per workflow what it did, what it skipped and why, and what comes; a quiet week has none", () => {
  // CCC costs too little for Falcon, so the wish for it is skipped.
  const counted = count([["AAA", at(6, 2)], ["CCC", at(7, 2)]], { prices: { CCC: Array(10).fill([0.5, 0.5]) } }, 6);
  const letter = letterOf(counted, [], "2026-06-13", null)!;
  assert.equal(letter.through, "2026-06-12");
  assert.equal(letter.from, counted.pack.days[firstOf(counted.pack, counted.count.end, null)]);
  assert.deepEqual(letter.did.map((e) => e.title), ["Buys falls", "Sees <all>"]);
  assert.match(letter.did[0].text, /^Bought AAA\. Skipped CCC, because .+\.$/);
  assert.equal(letter.did[1].text, "2 notices.");
  assert.match(letter.next[0].text, /^Planned to close at the open on \w+, June 1\d \(Buys falls\)\.$/);
  assert.deepEqual(Object.keys(heldOf(counted)), ["900"]);
  // The next one begins after the days of this one.
  assert.equal(firstOf(counted.pack, 10, "2026-06-10"), 8);
  assert.equal(letterOf(count([]), [], "2026-06-13", null), null);
});

test("a position that should have ended and had no opening price ends at the next open, in the letter as on the Portfolio page", () => {
  // Bought on Thursday the 4th for 6 days. On the 12th there was no price.
  const none = Array.from({ length: 10 }, (_, d): [number, number] => (d === 9 ? [NaN, NaN] : [100, 100]));
  const counted = count([["AAA", at(2, 8)]], { prices: { AAA: none } }, 6);
  const [{ position }] = counted.count.placed;
  assert.deepEqual([position.closed, position.opened + position.box.days], [null, 9]);
  assert.equal(counted.pack.sessions![endsAt(position, counted.count.end)], "2026-06-15");
  assert.match(letterOf(counted, [], "2026-06-13", null)!.next[0].text, /^Planned to close at the open on Monday, June 15 \(Buys falls\)\.$/);
});

test("words: every note of the account has some, and none has a number", () => {
  assert.equal(closedBecause("Its horizon of 20 trading days ended"), "the days you gave it are over");
  assert.equal(closedBecause("Reached its limit of -10%"), "a limit that you set was reached");
  for (const words of Object.values(SKIPPED)) assert.doesNotMatch(words, /\d|[$%]/);
  assert.equal(names(["A", "B", "C"]), "A, B and C");
  assert.equal(names(["A", "B", "C", "D"], 2), "A, B and 2 more");
});

const thing = (title: string, sec: string | null = "https://www.sec.gov/Archives/x"): Entry => ({ title, text: "On <b>Monday</b>.", path: "/company/FNL", sec });

test("a mail: escaped, nothing loaded from outside, no tracking, and a way out for each kind in it", () => {
  const mail = mailOf([{ kind: "companies", item: thing("Fenlark \"Apparel\" & <script>alert(1)</script>\r\nBcc: x@example.com") }, { kind: "trades", item: thing("Rule bought Fenlark", null) }], CODE);
  assert.ok(!/[\r\n]/.test(mail.subject) && mail.subject.endsWith(", and 1 more") && mail.subject.length <= 120);
  assert.ok(!mail.html.includes("<script") && !mail.html.includes("<b>"));
  assert.doesNotMatch(mail.html, /<(img|link|style|iframe|form|input|button)\b|src=|url\(|@import|@font-face/i);
  const links = [...mail.html.matchAll(/href="([^"]+)"/g)].map((m) => m[1].replaceAll("&#38;", "&"));
  for (const link of links) assert.match(link, /^https:\/\/(app\.getfalcon\.co|www\.sec\.gov)\//);
  for (const kinds of [["companies"], ["trades"], ALL_KINDS] as Kind[][]) assert.ok(links.includes(`https://app.getfalcon.co${stopPath(CODE, kinds)}`), kinds.join());
  assert.ok(!links.some((l) => l.endsWith("k=notices")), "only for the kinds in it");
  assert.deepEqual(mail.headers, { "List-Unsubscribe": `<https://app.getfalcon.co/emails/stop?t=${CODE}&k=trades.companies>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" });
  for (const link of links) assert.ok(mail.text.includes(link), "the text has every link");
  assert.doesNotMatch(mail.html + mail.text, /—|·|\p{Extended_Pictographic}/u);
});

test("a mail with one thing has its title as the subject, and one with many shows some and says how many more", () => {
  assert.equal(mailOf([{ kind: "trades", item: thing("Rule bought Fenlark") }], CODE).subject, "Rule bought Fenlark");
  const many = mailOf(Array.from({ length: 30 }, (_, i) => ({ kind: "trades" as const, item: thing(`Number ${i}.`) })), CODE);
  assert.equal(many.text.match(/^Number \d+\.$/gm)!.length, 12);
  assert.match(many.text, /And 18 more, in Falcon\./);
  const letter = mailOf([{ kind: "letter", item: { from: "2026-06-08", through: "2026-06-12", did: [thing("Buys falls", null)], next: [] } }], CODE);
  assert.equal(letter.subject, "Your week in Falcon");
  assert.match(letter.text, /Counted from Monday, June 8 to Friday, June 12\./);
  assert.ok(!letter.text.includes("WHAT COMES NEXT WEEK"));
});

test("Resend: what each answer means, the same key for the second try, and nothing of the mail in what comes back", async () => {
  const outgoing = { id: CODE, to: "ann@example.com", ...mailOf([{ kind: "trades", item: thing("Rule bought Fenlark") }], CODE) };
  const send = async (...answers: (number | string)[]) => {
    const asked: { url: string; init: RequestInit }[] = [];
    const http = (async (url: string, init: RequestInit) => {
      asked.push({ url, init });
      const answer = answers[asked.length - 1];
      if (typeof answer === "string") throw Object.assign(new TypeError("fetch failed"), { cause: { code: answer } });
      return Response.json({ message: "secret for ann@example.com" }, { status: answer });
    }) as typeof fetch;
    return { asked, answer: await resend("re_test", "Falcon <notes@example.com>", http, 0)(outgoing) };
  };
  const { asked, answer } = await send(200);
  assert.deepEqual(answer, { did: "sent" });
  assert.equal(asked[0].url, "https://api.resend.com/emails");
  assert.equal(new Headers(asked[0].init.headers).get("idempotency-key"), CODE);
  const body = JSON.parse(String(asked[0].init.body));
  assert.deepEqual([body.from, body.to, body.subject, Object.keys(body.headers)], ["Falcon <notes@example.com>", ["ann@example.com"], "Rule bought Fenlark", ["List-Unsubscribe", "List-Unsubscribe-Post"]]);

  for (const status of [401, 403, 429]) assert.deepEqual((await send(status)).answer, { did: "back", why: `HTTP ${status}` });
  for (const status of [400, 409, 422]) assert.deepEqual((await send(status)).answer, { did: "left", why: `HTTP ${status}` });
  assert.deepEqual((await send("ENOTFOUND", "ENOTFOUND")).answer, { did: "back", why: "no answer" });
  // It may have been taken the first time.
  for (const [first, second] of [[500, 429], ["ECONNRESET", "ENOTFOUND"], [503, 503]]) assert.equal((await send(first, second)).answer.did, "left");
  const again = await send("ECONNRESET", 200);
  assert.deepEqual([again.answer.did, ...again.asked.map((a) => new Headers(a.init.headers).get("idempotency-key"))], ["sent", CODE, CODE]);
  assert.doesNotMatch(JSON.stringify([(await send(422)).answer, (await send(403)).answer]), /secret|@/);
});

test("nothing is sent without both settings, and then the database is not even asked", async () => {
  for (const env of [{}, { RESEND_API_KEY: "x" }, { MAIL_FROM: "x" }]) {
    assert.equal(senderFrom(env), null);
    assert.equal(await runEmails({ query: () => assert.fail("asked"), env, now: 0, log: () => {} }), null);
  }
  assert.ok(senderFrom({ RESEND_API_KEY: "x", MAIL_FROM: "x" }));
});

test("who gets emails is who may open the app: the lists mean the same as in lib/auth", async () => {
  const people = [
    { id: "11111111-1111-4111-8111-111111111111", email: "Ann@example.com" },
    { id: "22222222-2222-4222-8222-222222222222", email: "ben@example.com" },
    { id: "33333333-3333-4333-8333-333333333333", email: "cat@example.com" },
  ];
  const lists = [undefined, "", "ann@example.com", "BEN@example.com, cat@example.com", people[1].id, "nonsense", people[2].id.toUpperCase()];
  for (const ADMIN_USER_IDS of lists) for (const ADMIN_EMAILS of lists) for (const FALCON_TESTERS of lists) {
    const env = { ADMIN_USER_IDS, ADMIN_EMAILS, FALCON_TESTERS };
    const asked: string[] = [];
    const query = async (sql: string, params: unknown[] = []) => {
      if (sql.includes("to_regprocedure")) return [{ there: true }];
      // As the function in the migration: these ids, or these addresses in small letters.
      if (sql.includes("email_people")) return people.filter((p) => (params[1] as string[]).some((id) => id.toLowerCase() === p.id) || (params[0] as string[]).includes(p.email.toLowerCase())).map((p) => ({ id: p.id, zone: "UTC", kinds: { companies: "2026-01-01" }, counted: null, held: {}, letter_on: null, letter_through: null }));
      if (sql.includes("email_rows")) return asked.push(String(params[0])), [{ r: null }];
      return sql.includes("note_emails") ? [{ n: 0 }] : [];
    };
    await runEmails({ query, env, now: 0, log: () => {}, sender: async () => assert.fail("sent") });
    const mayOpen = people.filter((p) => isLetIn({ ...p, verified: true }, env) || isOwner({ ...p, verified: true }, env)).map((p) => p.id);
    assert.deepEqual(asked.sort(), mayOpen, JSON.stringify(env));
  }
});

test("trades by hand are in the letter only of those who may see prices", async () => {
  const { pack } = count([]);
  const now = utc("2026-06-13T08:30");
  const decisions = [{ id: "d", cik: 900, side: "buy", size: 5, days: 3, decided_at: new Date(at(6, -1)).toISOString(), taken_back_at: null, closed_at: null }];
  const lettersFor = async (env: Record<string, string>) => {
    const letters: string[] = [];
    const query = async (sql: string, params: unknown[] = []) => {
      if (sql.includes("to_regprocedure")) return [{ there: true }];
      if (sql.includes("email_people")) return (params[0] as string[]).includes("ann@example.com") ? [{ id: "a", zone: "UTC", kinds: { letter: "2026-01-01" }, counted: null, held: {}, letter_on: null, letter_through: null }] : [];
      if (sql.includes("email_rows")) return [{ r: { times: [], workflows: [], decisions, follows: [] } }];
      if (sql.includes("falcon.packs")) return [{ built: pack.built }];
      if (sql.includes("note_emails")) return letters.push(String(params[1])), [{ n: 0 }];
      return [];
    };
    const ran = await runEmails({ query, env, now, log: () => {}, pack: async () => pack, sender: async () => assert.fail("sent") });
    assert.deepEqual(ran!.failed, []);
    return letters.join();
  };
  assert.match(await lettersFor({ ADMIN_EMAILS: "ann@example.com" }), /Your own trades.*Bought AAA/);
  const tester = { FALCON_TESTERS: "ann@example.com" };
  assert.doesNotMatch(await lettersFor(tester), /AAA|own trade/);
  assert.match(await lettersFor({ ...tester, FALCON_PRICE_VIEWS: "testers" }), /Bought AAA/);
});
