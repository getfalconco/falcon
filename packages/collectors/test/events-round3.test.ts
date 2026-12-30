// The mistakes round 3 found (research/event-catcher), each with the filing's own text, and the general rule behind it. No network.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { judge, type Filing } from "../src/analysis/events/judge.ts";
import { reported, toldLongAgo } from "../src/analysis/events/text.ts";

const sample = (name: string) => fs.readFileSync(new URL(`./samples/events/${name}.htm`, import.meta.url), "utf8");
const page = (html: string) => `<html><body><p>Form 20-F Form 40-F</p>${html}<p>SIGNATURES</p></body></html>`;
const filing = (over: Partial<Filing>): Filing => ({ accession: "0000000001-26-000001", symbols: ["ACME"], company: "Acme Corp", form: "6-K", items: [], headline: "", url: "https://www.sec.gov/x", documents: [{ type: "6-K", description: "", url: "https://www.sec.gov/Archives/edgar/data/1/2/a.htm" }], publishedAt: "2026-12-07T14:00:00.000Z", ...over });
/** Type and strength of every match, the first one being the event; [] when the filing is dropped. */
const run = (over: Partial<Filing>, main: string, release: string | null = null) => { const d = judge(filing(over), null, page(main), release); return d.kept ? d.matches.map((m) => `${m.strength} ${m.type}`) : []; };
const p = (...paras: string[]) => paras.map((x) => `<p>${x}</p>`).join("");

/* ---------------------------------------------------------------- listing */

test("LOBO: the letters of an old case are no new notice once the price rule is met again", () => {
  assert.deepEqual(run({ company: "LOBO TECHNOLOGIES LTD.", publishedAt: "2026-12-03T14:00:00.000Z" }, sample("lobo-6k")), []);
});

test("a rule met again: no notice, whatever form and item says so; a second, new letter still counts", () => {
  const again = "On December 2, 2026, Nasdaq confirmed that Acme has regained compliance with the minimum bid price requirement and the matter is closed.";
  const letter = "On November 20, 2026, Acme received a letter from Nasdaq that it is not in compliance with the minimum bid price requirement.";
  const listing = "Item 3.01 Notice of Delisting or Failure to Satisfy a Continued Listing Rule or Standard; Transfer of Listing.";
  assert.deepEqual(run({}, p(letter, again)), []);
  assert.deepEqual(run({ form: "8-K", items: ["3.01"] }, p(listing, letter, again)), []);
  assert.deepEqual(run({ form: "8-K", items: ["3.01"] }, p(listing, again, "Separately, on December 4, 2026, Acme received a letter from Nasdaq that it is not in compliance with the minimum bid price requirement.")), ["medium price under $1 notice"]);
  assert.deepEqual(run({}, p(letter, "Acme has until May 19, 2027 to regain compliance, and the matter is closed once it has regained compliance.")), ["medium price under $1 notice"]);
});

test("RITR and NWTG: a delisting case that ends well is listing news, not a reverse split or a small agreement", () => {
  assert.equal(run({ company: "Reitar Logtech Holdings Ltd" }, sample("ritr-6k"))[0], "medium listing notice");
  assert.equal(run({ company: "Newton Golf Company, Inc.", form: "8-K", items: ["1.01", "7.01", "8.01", "9.01"], publishedAt: "2026-12-08T14:00:00.000Z" }, sample("nwtg-8k"))[0], "medium listing notice");
});

test("CURR: a company that says itself that it breaks a listing rule", () => {
  assert.deepEqual(run({ company: "Currenc Group Inc." }, sample("curr-6k")), ["strong listing notice"]);
  assert.deepEqual(run({}, p("On December 1, 2026, Nasdaq told Acme that it no longer complies with Nasdaq Listing Rule 5550(a)(2).")), ["medium price under $1 notice"]);
});

test("what a letter says about later, or the company believes, closes no case", () => {
  const listing = "Item 3.01 Notice of Delisting or Failure to Satisfy a Continued Listing Rule or Standard; Transfer of Listing.";
  const go = (...x: string[]) => run({ form: "8-K", items: ["3.01"] }, p(listing, ...x));
  // OXBR, LHAI, KAPA and SVRN in December 2026.
  const price = "On December 4, 2026, Acme received a letter from Nasdaq that it is not in compliance with the minimum bid price requirement.";
  assert.deepEqual(go(price, "Upon determining that the Company has regained compliance, Nasdaq will provide the Company with written confirmation and the matter will be closed."), ["medium price under $1 notice"]);
  assert.deepEqual(go(price, "Nasdaq may ask for more than ten days before determining that the Company has regained compliance."), ["medium price under $1 notice"]);
  assert.deepEqual(go("On December 4, 2026, Acme received a letter from the NYSE American that it is not in compliance with the stockholders’ equity requirement.", "The Company believes it has regained compliance after a sale of stock."), ["strong listing notice"]);
  assert.deepEqual(run({}, p("Nasdaq determined to start delisting proceedings, and the Hearings Panel granted an exception until January.", "Under Nasdaq's rules, a company regains compliance by filing its late report.")), ["strong listing notice"]);
});

test("RCT: compliance after a delisting determination is one good piece of news, not a delisting", () => {
  assert.deepEqual(run({ publishedAt: "2026-12-22T14:00:00.000Z" }, p("On October 13, 2026, the Company received a determination letter from Nasdaq that the Company had not regained compliance with the Minimum Bid Price Requirement.", "On December 21, 2026, the Company received written notice from Nasdaq confirming that the Company has regained compliance with the Minimum Bid Price Requirement.")), ["medium listing notice"]);
});

/* ---------------------------------------------------------------- numbers, deals and their end */

test("XPO: early operating numbers", () => {
  assert.deepEqual(run({ company: "XPO, Inc.", form: "8-K", items: ["7.01", "9.01"], publishedAt: "2026-12-03T14:00:00.000Z" }, sample("xpo-8k")), ["medium guidance change"]);
});

test("QH: a new price for a deal already signed", () => {
  assert.deepEqual(run({ company: "QUHUO Ltd", publishedAt: "2026-12-01T14:00:00.000Z" }, sample("qh-6k")), ["medium business bought or sold"]);
});

test("FFR: the end of a line to sell shares is an ended agreement; the line's own signing two years ago is history", () => {
  assert.deepEqual(run({ company: "FF EAI Robotics Ecosystem Inc.", form: "8-K", items: ["8.01", "9.01"], publishedAt: "2026-12-01T14:00:00.000Z" }, sample("ffr-8k")), ["medium agreement terminated"]);
  assert.deepEqual(run({}, p("On December 1, 2026, Acme entered into a common stock purchase agreement with Beta, under which Acme has the right to sell up to $10 million of its shares.")), ["medium private share sale"]);
});

test("NTB: a deal signed half a year ago, retold in pro forma accounts", () => {
  assert.deepEqual(run({ company: "Bank of N.T. Butterfield & Son Ltd" }, sample("ntb-6k"), sample("ntb-6k-ex991")), []);
});

test("BIPF: the recitals of a contract are its background", () => {
  assert.deepEqual(run({ company: "Brookfield Infrastructure Partners L.P.", publishedAt: "2026-12-03T14:00:00.000Z" }, p("99.1 BIP Inc. 2026 Plan of Arrangement Amendment"), sample("bipf-6k-ex991")), []);
});

test("EDTK: more time for old notes is no sale of new ones", () => {
  assert.deepEqual(run({ company: "Skillful Craftsman Education Technology Ltd" }, sample("edtk-6k")), []);
});

test("CNDT: a funding line that another one replaces is no lost contract", () => {
  const got = run({ company: "CONDUENT Inc", form: "8-K", items: ["1.01", "1.02", "2.03", "7.01", "9.01"], publishedAt: "2026-12-28T16:20:57.000Z" }, sample("cndt-8k"));
  assert.ok(got.every((m) => !/agreement terminated|business bought|^strong/.test(m)), got.join());
});

test("MBOT: a program to sell shares at the market, and its move to another bank", () => {
  assert.deepEqual(run({ company: "Microbot Medical Inc.", form: "8-K", items: ["1.01", "9.01"] }, sample("mbot-8k")), []);
  assert.deepEqual(run({ company: "Microbot Medical Inc.", form: "8-K", items: ["1.02"], publishedAt: "2026-12-04T14:00:00.000Z" }, sample("mbot-8k-ended")), []);
});

/* ---------------------------------------------------------------- whose event it is */

test("HKD: a listed subsidiary's share consolidation is not the parent's; in the subsidiary's own report it counts", () => {
  assert.deepEqual(run({ company: "AMTD Digital Inc." }, sample("hkd-6k"), sample("hkd-6k-ex991")), []);
  assert.deepEqual(run({ company: "Generation Essentials Group" }, p("99.1 The Generation Essentials Group Announces Results of the Extraordinary General Meeting Held on December 7, 2026"), sample("hkd-6k-ex991")), ["medium reverse split"]);
});

/* ---------------------------------------------------------------- found by the draw itself */

test("ALVO: a drug approval told as a noun", () => {
  assert.deepEqual(run({ company: "Alvotech", publishedAt: "2026-12-04T22:00:00.000Z" }, p("Attached is a press release."), sample("alvo-6k-ex991")), ["medium drug news"]);
  assert.deepEqual(run({}, p("Acme expects to receive FDA approval in 2027.")), []);
});

test("JEM: a private placement is a private sale, not an offering to everybody", () => {
  assert.equal(run({ company: "707 Cayman Holdings Ltd.", publishedAt: "2026-12-03T14:00:00.000Z" }, sample("jem-6k"))[0], "medium private share sale");
});

test("text rules: recitals report nothing, old dates are history", () => {
  assert.equal(reported("WHEREAS, Acme has agreed to acquire all of the shares of Beta;"), "");
  assert.ok(toldLongAgo("On June 16, 2026, Acme received a letter from Nasdaq granting time until December 14, 2026.", "2026-12-03", 30));
  assert.ok(!toldLongAgo("On November 30, 2026, Acme received a letter about its report as of June 30, 2026.", "2026-12-03", 30));
  assert.ok(!toldLongAgo("Acme received a letter from Nasdaq.", "2026-12-03", 30));
  // PAM in December 2026: the old day is that of a trust, far into the sentence.
  assert.ok(!toldLongAgo("Acme has entered into a share purchase agreement for the acquisition of all shares of Beta, which will hold about 30% of its voting share capital once the conditions of the Trust Agreement are met, as amended on April 9, 2026.", "2026-12-15", 180));
});
