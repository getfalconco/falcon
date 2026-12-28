// The event rules on sentences that state a condition, a definition or a risk, not something that happened. Saved filing excerpts, no network.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { judge, type Filing } from "../src/analysis/events/judge.ts";
import { evidence, reported } from "../src/analysis/events/text.ts";
import { htmlBlocks } from "../src/shared/edgar.ts";

const sample = (name: string) => fs.readFileSync(new URL(`./samples/events/${name}`, import.meta.url), "utf8");
const filing = (over: Partial<Filing>): Filing => ({ accession: "0000000001-26-000001", symbols: ["ACME"], company: "Acme Corp", form: "6-K", items: [], headline: "", url: "https://www.sec.gov/x", documents: [{ type: "6-K", description: "", url: "https://www.sec.gov/Archives/edgar/data/1/2/a.htm" }], publishedAt: "2026-12-21T14:00:00.000Z", ...over });
const page = (...paras: string[]) => `<html><body><p>Form 20-F Form 40-F</p>${paras.map((p) => `<p>${p}</p>`).join("")}<p>SIGNATURES</p></body></html>`;
/** What a 6-K with these paragraphs comes to. */
const go = (...paras: string[]) => { const d = judge(filing({}), null, page(...paras)); return d.kept ? d.matches.map((m) => m.type) : []; };

/* ---------------------------------------------------------------- saved filings */

test("SXTC: a buyer who may walk away if it is delisted is no listing notice; the purchase is the event", () => {
  const html = sample("sxtc-6k.htm");
  const d = judge(filing({ company: "China SXT Pharmaceuticals, Inc.", publishedAt: "2026-12-28T21:30:00.000Z" }), 2834, html);
  assert.ok(d.kept);
  assert.deepEqual(d.matches.map((m) => [m.type, m.strength]), [["business bought or sold", "medium"]]);
  assert.match(d.matches[0]!.evidence!, /^On December 28, 2026, China SXT .* entered into a Share Purchase Agreement/);
  assert.ok(htmlBlocks(html).join(" ").includes(d.matches[0]!.evidence!));
  assert.equal(d.happened.date, "2026-12-28");
});

test("BTCS: a note repaid in full is no terminated agreement", () => {
  const d = judge(filing({ company: "BTCS Inc.", form: "8-K", items: ["1.01", "1.02", "7.01", "9.01"] }), 6199, sample("btcs-8k.htm"));
  assert.ok(!d.kept || d.matches.every((m) => m.type !== "agreement terminated" && m.strength !== "strong"));
});

test("DEFT: an investment product offered by private placement is no sale of the company's shares", () => {
  assert.equal(judge(filing({ company: "DeFi Technologies Inc." }), 6199, page("99.1 News Release dated December 16, 2026"), sample("deft-6k-ex991.htm")).kept, false);
});

test("IBG: the agreement to sell shares is the event, with its date, not the split the share numbers leave out", () => {
  const d = judge(filing({ company: "Innovation Beverage Group Ltd", publishedAt: "2026-12-14T21:30:30.000Z" }), 2080, sample("ibg-6k.htm"));
  assert.ok(d.kept);
  assert.deepEqual([d.matches[0]!.type, d.happened.date], ["private share sale", "2026-10-01"]);
  assert.match(d.matches[0]!.evidence!, /up to \$30,000,000 of the Company’s ordinary shares/);
  assert.ok(d.matches.every((m) => m.type !== "reverse split"));
});

test("COCH: a device that is not FDA approved is no drug news", () => {
  const main = `<html><body><p>Item 7.01 Regulation FD Disclosure</p><p>Envoy Medical, Inc. (the “Company”) is furnishing its updated Investor Presentation that management of the Company intends to use in one or more meetings from time to time with current and potential investors.</p><p>SIGNATURES</p></body></html>`;
  const d = judge(filing({ company: "Envoy Medical, Inc.", form: "8-K", items: ["7.01", "9.01"] }), 3842, main, sample("coch-8k-ex991.htm"));
  assert.ok(d.kept);
  assert.deepEqual(d.matches.map((m) => m.strength), ["unsorted"]);
});

test("BIYA: a note that turns into shares, sold to one investor, is kept", () => {
  const d = judge(filing({ company: "Baiya International Group Inc.", publishedAt: "2026-12-16T13:45:16.000Z" }), 7370, sample("biya-6k.htm"));
  assert.ok(d.kept);
  assert.deepEqual([d.matches[0]!.type, d.matches[0]!.strength, d.happened.date], ["private share sale", "medium", "2026-12-10"]);
});

/* ---------------------------------------------------------------- the general rule */

test("conditions, contract terms, definitions and risks report nothing", () => {
  for (const s of [
    "If the Company receives such notice and does not appeal, it is expected that the Common Stock will be delisted from Nasdaq.",
    "(iii) Unless the plan is accepted, the NYSE will begin delisting proceedings.",
    "In the event that the shares are delisted from Nasdaq, the notes become due.",
    "The Option terminates upon specified lapse events, including insolvency of the Company or delisting of the Class A Ordinary Shares from Nasdaq.",
    "The SPA may be terminated prior to the Closing by the Buyer, if the Buyer is delisted from the Nasdaq Capital Market.",
    "Upon the occurrence of a “fundamental change” under the Indenture, each holder has the right to require the Company to repurchase its notes.",
    "“Delisting Event” means that the shares are no longer listed on the NYSE.",
    "There can be no assurance that Nasdaq will not delist the shares.",
    "Risk factors include a delisting of the shares by Nasdaq.",
    "Actual results could differ, among other reasons because the trial did not meet its primary endpoint.",
  ]) assert.equal(reported(s), "", s);
});

test("a fact stays a fact beside a condition", () => {
  for (const s of [
    "On December 22, 2026, Nasdaq notified the Company that it is not in compliance with the rule on timely reports.",
    "On May 4, 2026, the board authorized a new $500 million share repurchase program.",
    "The trial met its primary endpoint and reduced the risk of death by 40%.",
    "The trial in adults with two risk factors for stroke met its primary endpoint.",
    "Upon completion of the merger on December 3, 2026, Beta became a subsidiary of the Company.",
  ]) assert.equal(reported(s), s);
  assert.match(reported("Nasdaq determined to delist the shares; if the Company appeals, the shares stay listed."), /^Nasdaq determined to delist the shares/);
  assert.doesNotMatch(reported("The Company signed a lease, which ends early if the shares are delisted from Nasdaq."), /delisted/);
  assert.doesNotMatch(reported("The Company filed its report late and may be delisted from Nasdaq."), /delisted/);
});

test("the quoted sentence is a fact when the text has one", () => {
  const paras = ["Upon the occurrence of a fundamental change, each holder has the right to require the Company to repurchase its notes.", "The suspension of trading on December 23, 2026 was a fundamental change, and the Company must offer to repurchase the notes."];
  assert.match(evidence(paras, /\brepurchase\b/)!, /^The suspension/);
  assert.match(evidence(paras.slice(0, 1), /\brepurchase\b/)!, /^Upon the occurrence/);
});

test("phrases of one meaning in another", () => {
  assert.deepEqual(go("On December 24, 2026, Acme issued a press release titled “Acme Announces Preliminary Results of Notes Offering in Israel to Qualified Investors”."), []);
  assert.deepEqual(go("At the same time, Moody's revised the Company's rating outlook from Negative to Stable."), []);
  assert.deepEqual(go("Acme Announces Acquisition of Shares by Chief Executive Officer"), []);
  assert.deepEqual(go("The shares to be issued to Beta will be issued in a private placement in reliance on an exemption from the registration requirements of the Securities Act of 1933."), []);
  assert.deepEqual(go("Acme Closes Upsized C$19 Million Marketed Private Placement"), ["private share sale"]);
  assert.deepEqual(go("Acme lowers its outlook for full-year 2026 revenue."), ["guidance change"]);
});

test("8-K items: a taken-over company leaves the exchange, a debt is repaid, a joint venture is ended", () => {
  const item = (no: string, title: string, p: string) => { const d = judge(filing({ form: "8-K", items: [no] }), null, `<html><body><p>Item ${no} ${title}.</p><p>${p}</p><p>SIGNATURES</p></body></html>`); return d.kept ? [d.matches[0]!.type, d.matches[0]!.strength] : d.reason; };
  const listing = "Notice of Delisting or Failure to Satisfy a Continued Listing Rule or Standard; Transfer of Listing";
  assert.deepEqual(item("3.01", listing, "In connection with the consummation of the Merger, the Company asked Nasdaq to file a Form 25 to delist its shares."), ["deal closed", "medium"]);
  assert.deepEqual(item("3.01", listing, "On December 8, 2026, Acme received a notice from Nasdaq that the market value of its public shares is under $15 million; the closing of the acquisition of Beta does not change this."), ["listing notice", "strong"]);
  const ended = "Termination of a Material Definitive Agreement";
  assert.equal(item("1.02", ended, "On December 18, 2026, the Company paid the holder $7,225,000, and the convertible notes were paid and satisfied in full."), "Routine: 1.02 debt repaid.");
  assert.deepEqual(item("1.02", ended, "On December 18, 2026, the parties signed a settlement terminating the joint venture, and the Company repaid a loan of its partner."), ["agreement terminated", "strong"]);
  assert.deepEqual(item("1.02", ended, "On December 18, 2026, Beta ended the license agreement with the Company."), ["agreement terminated", "strong"]);
});

test("a condition in an item's text does not decide what kind of agreement it is", () => {
  const d = judge(filing({ form: "8-K", items: ["1.01"] }), null, `<html><body><p>Item 1.01 Entry into a Material Definitive Agreement.</p><p>On December 18, 2026, Acme signed a services agreement with Beta.</p><p>If Acme closes a private placement, Beta is paid in cash.</p><p>SIGNATURES</p></body></html>`);
  assert.ok(d.kept);
  assert.equal(d.matches[0]!.type, "material agreement");
});
