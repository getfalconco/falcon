/** What one more day asks SEC for, and what stays when SEC does not answer. SEC is a table of addresses here. */

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, test } from "node:test";
import { readBalances } from "../src/balance.ts";
import { readBuybackDocs } from "../src/buyback.ts";
import { readSingles } from "../src/insider.ts";
import { forgetIndexes, readFilings } from "../src/sec-list.ts";
import { checkSplits, type Suspect } from "../src/splits.ts";

const real = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = real;
  forgetIndexes();
});
const folder = () => fs.mkdtempSync(path.join(os.tmpdir(), "sec-"));
const quiet = () => undefined;

/** Answers with the first entry whose key is in the address: a text, or a number for a status. Everything else is not there. */
function sec(answers: Record<string, string | number>): string[] {
  const asked: string[] = [];
  globalThis.fetch = (async (url: string) => {
    asked.push(url);
    const a = Object.entries(answers).find(([k]) => url.includes(k))?.[1] ?? 404;
    return typeof a === "number" ? new Response("", { status: a }) : new Response(a);
  }) as typeof fetch;
  return asked;
}
const line = (form: string, cik: number, day: string, accession: string) => `${form.padEnd(17)}${"NAME INC".padEnd(62)}${String(cik).padEnd(12)}${day}    edgar/data/${cik}/${accession}.txt`;
const list = (...filings: Array<[accession: string, at: string, items: string]>) =>
  JSON.stringify({ filings: { recent: { accessionNumber: filings.map((f) => f[0]), acceptanceDateTime: filings.map((f) => f[1]), filingDate: filings.map((f) => f[1].slice(0, 10)), form: filings.map(() => "8-K"), items: filings.map((f) => f[2]) } } });

test("filings: a day whose list is not there, or a refusal, leaves the days before whole and is made up for later", async () => {
  const dir = folder();
  fs.writeFileSync(`${dir}/filings.ndjson`, [1, 2].map((cik) => JSON.stringify({ cik, filings: [] })).join("\n"));
  fs.writeFileSync(`${dir}/filings-state.json`, JSON.stringify({ through: "2026-12-18", from: null }));
  const day21 = { "form.20261221": line("8-K", 1, "20261221", "a"), CIK0000000001: list(["a", "2026-12-21T21:00:00.000Z", "2.02"]) };
  sec(day21);
  let r = await readFilings([1, 2], dir, "2026-12-23", quiet);
  assert.deepEqual([r.through, r.problem], ["2026-12-21", "SEC has no list for 2026-12-22 yet"]);
  assert.equal(r.filings.get(1)!.length, 1);
  sec({ "form.20261222": line("8-K", 2, "20261222", "b"), CIK0000000002: 403 });
  r = await readFilings([1, 2], dir, "2026-12-23", quiet);
  assert.equal(r.through, "2026-12-21");
  assert.match(r.problem!, /refuses/);
  forgetIndexes();
  const asked = sec({ "form.20261222": line("8-K", 2, "20261222", "b"), CIK0000000002: list(["b", "2026-12-22T21:00:00.000Z", "5.02"]) });
  r = await readFilings([1, 2], dir, "2026-12-23", quiet);
  assert.deepEqual([r.through, r.problem, asked.length], ["2026-12-22", null, 2], "only the list and the one company in it");
});

test("filings: a company that was never read is not in the answer, so it cannot look quiet", async () => {
  const dir = folder();
  fs.writeFileSync(`${dir}/filings.ndjson`, JSON.stringify({ cik: 1, filings: [] }));
  fs.writeFileSync(`${dir}/filings-state.json`, JSON.stringify({ through: "2026-12-22", from: null }));
  sec({ CIK0000000009: 403 });
  const { filings, problem } = await readFilings([1, 9], dir, "2026-12-23", quiet);
  assert.deepEqual([[...filings.keys()], typeof problem], [[1], "string"]);
});

test("insiders: whole up to the day before the first form that did not come, and a company that joins later has its past", async () => {
  const dir = folder();
  const form = "<ownershipDocument><documentType>4</documentType></ownershipDocument>";
  const lists = { "form.20261221": line("4", 1, "20261221", "0000000001-26-000001"), "form.20261222": `${line("4", 1, "20261222", "0000000001-26-000002")}\n${line("4", 5, "20261222", "0000000001-26-000003")}` };
  sec({ ...lists, "000001.txt": form, "000002.txt": 403 });
  let r = await readSingles(dir, "2026-12-20", "2026-12-22", new Set([1]), quiet);
  assert.deepEqual([r.through, r.tables.length], ["2026-12-21", 1]);
  assert.match(r.problem!, /refuses/);
  let asked = sec({ "000002.txt": form });
  r = await readSingles(dir, "2026-12-20", "2026-12-22", new Set([1]), quiet);
  assert.deepEqual([r.through, r.tables.length, r.problem, asked.length], ["2026-12-22", 2, null, 1]);
  asked = sec({ "000003.txt": form });
  r = await readSingles(dir, "2026-12-20", "2026-12-22", new Set([1, 5]), quiet);
  assert.deepEqual([r.tables.length, asked.length], [3, 1]);
  // The quarter's own file has the 21st by now: what was read one by one for it goes.
  await readSingles(dir, "2026-12-21", "2026-12-22", new Set([1, 5]), quiet);
  assert.equal(fs.readFileSync(`${dir}/singles.ndjson`, "utf8").split("\n").filter(Boolean).length, 2);
});

test("buybacks: the last days are searched again, each document is read once, and one that is late ends what is whole", async () => {
  const dir = folder();
  fs.writeFileSync(`${dir}/buyback-state.json`, JSON.stringify({ through: "2026-12-21" }));
  const hit = (id: string, cik: string, day: string) => ({ _id: id, _source: { ciks: [cik], form: "8-K", file_date: day } });
  const hits = JSON.stringify({ hits: { total: { value: 3 }, hits: [hit("0000000001-26-000001:a.htm", "1", "2026-12-21"), hit("0000000001-26-000002:b.htm", "1", "2026-12-22"), hit("0000000009-26-000001:c.htm", "9", "2026-12-22")] } });
  let asked = sec({ efts: hits, "a.htm": "<p>The board approved a share repurchase program.</p>" });
  let r = await readBuybackDocs(new Set([1]), dir, "2026-12-22", quiet);
  assert.ok(asked[0]!.includes("startdt=2026-12-18") && asked[0]!.includes("enddt=2026-12-22"));
  assert.deepEqual([r.docs.map((d) => d.id), r.through], [["0000000001-26-000001:a.htm"], "2026-12-21"]);
  assert.match(r.problem!, /not there yet/);
  asked = sec({ efts: hits, "b.htm": "<p>nothing</p>" });
  r = await readBuybackDocs(new Set([1]), dir, "2026-12-22", quiet);
  assert.deepEqual([r.docs.length, r.through, r.problem, asked.length], [2, "2026-12-22", null, 1], "another company's document is not read");
});

test("splits: a fresh jump is asked about every day for eight days, then never again; no answer is not kept", async () => {
  const file = path.join(folder(), "checks.ndjson");
  const s: Suspect = { cik: 1, date: "2026-12-14", before: "2026-12-11", last: 1, gap: 10, dollars: 1, shares: 0.1, recorded: null };
  sec({ CIK0000000001: 403 });
  let r = await checkSplits([s], file, "2026-12-15", quiet);
  assert.deepEqual([r.checks[0]!.ratio, typeof r.problem, fs.existsSync(file)], [null, "string", false]);
  let asked = sec({ CIK0000000001: list() });
  assert.equal((await checkSplits([s], file, "2026-12-15", quiet)).checks[0]!.ratio, null);
  sec({ CIK0000000001: list(["0000000001-26-000001", "2026-12-16T21:00:00.000Z", "5.03"]), "000001.txt": "On December 14, 2026 the company effected a 1-for-10 reverse split of its common stock." });
  r = await checkSplits([s], file, "2026-12-17", quiet);
  assert.deepEqual([r.checks[0]!.ratio, r.checks[0]!.proof?.accession], [0.1, "0000000001-26-000001"]);
  await checkSplits([s], file, "2026-12-23", quiet);
  asked = sec({});
  assert.equal((await checkSplits([s], file, "2026-12-24", quiet)).checks[0]!.ratio, 0.1);
  assert.equal(asked.length, 0);
  await checkSplits([{ ...s, recorded: 0.1 }], file, "2026-12-24", quiet);
  assert.equal(asked.length, 1, "the table says something else now");
});

test("balance: a day reads the pages and the figures of its own reports, and never SEC's file of all companies", async () => {
  const dir = folder();
  for (const d of ["statements", "reports"]) fs.mkdirSync(path.join(dir, d));
  for (let y = 2023; y <= 2026; y++) for (let q = 1; q <= 4 && `${y}q${q}` < "2026q4"; q++) for (const d of ["statements", "reports"]) fs.writeFileSync(path.join(dir, d, `${y}q${q}.ndjson`), "");
  const days = Array.from({ length: 82 }, (_, i) => new Date(Date.UTC(2026, 9, 1 + i)).toISOString().slice(0, 10));
  fs.writeFileSync(path.join(dir, "reports/2026q4-days.json"), JSON.stringify(days));
  fs.writeFileSync(path.join(dir, "notes.json"), JSON.stringify({ through: "2026-12-21", notes: {}, asked: [] }));
  const page = `<table><tr><th class="tl"><div><strong>Balance Sheets - USD ($)</strong></div></th><th class="th"><div>Oct. 31, 2026</div></th></tr><tr class="re">\n<td class="pl"><a onclick="Show.showAR( this, 'defref_us-gaap_Assets', window );">Total assets</a></td>\n<td class="nump">5,000</td>\n</tr></table>`;
  const facts = JSON.stringify({ facts: { "us-gaap": { LongTermDebt: { units: { USD: [{ end: "2026-10-31", val: 70, accn: "0000000001-26-000001" }] } } } } });
  const index = line("10-Q", 1, "20261222", "0000000001-26-000001");
  const asked = sec({ "form.20261222": index, "R2.htm": "<html>cover</html>", "R3.htm": page, "companyfacts/CIK0000000001": facts });
  let r = await readBalances(dir, new Set([1]), "2026-12-22", quiet);
  assert.deepEqual([r.through, r.problem, r.sheets.length, r.notes], ["2026-12-22", null, 1, { "0000000001-26-000001": { LongTermDebt: 70 } }]);
  assert.ok(!asked.some((u) => u.includes("companyfacts.zip")));
  const again = sec({ "form.20261223": 403 });
  r = await readBalances(dir, new Set([1]), "2026-12-23", quiet);
  assert.deepEqual([r.through, r.sheets.length], ["2026-12-22", 1], "the day before stays whole");
  assert.match(r.problem!, /no list for 2026-12-23/);
  assert.ok(!again.some((u) => /R\d\.htm|companyfacts/.test(u)), "what is known is not asked for again");
});
