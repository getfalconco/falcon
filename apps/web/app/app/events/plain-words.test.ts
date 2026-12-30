import assert from "node:assert/strict";
import { test } from "node:test";
import { titleOf } from "./plain-words";

const title = (type: string, evidence: string | null = null, items: string[] = [], form = "8-K") => titleOf({ type, form, items, evidence });

/** Every type that is in falcon.events or that rules.ts can give, by its plain title. */
const PLAIN: Record<string, string> = {
  "earnings": "Published financial results",
  "early results": "Published early results",
  "operating numbers": "Published operating numbers",
  "other results filing": "Made a filing that mentions its results",
  "company news": "Shared company news",
  "agreement terminated": "Reported the end of an important agreement",
  "bankruptcy": "Reported a bankruptcy or receivership",
  "cyber incident": "Reported a cybersecurity incident",
  "deal closed": "Closed a deal to buy, sell or merge a business or assets",
  "debt accelerated": "Reported an event that can make a debt due early or larger",
  "restructuring": "Reported a restructuring, closure or job cuts",
  "impairment": "Reported a write-down in the value of assets",
  "price under $1 notice": "Got a notice from its stock exchange about its share price",
  "auditor change": "Reported a change of auditor",
  "restatement": "Said something it published earlier cannot be relied on",
  "change of control": "Reported a change, or an agreed change, in who controls it",
  "CEO or CFO change": "Reported news about its directors or top officers",
  "late filing": "Said it cannot file a report on time",
  "material agreement": "Signed or changed an important agreement",
  "business bought or sold": "Signed or changed a purchase or sale agreement",
  "private share sale": "Mentioned a private sale of shares or other securities",
  "listing notice": "Mentioned a stock exchange listing or delisting",
  "takeover or merger": "Mentioned a takeover, merger or other deal",
  "share offering": "Mentioned an offering of shares or other securities",
  "reverse split": "Mentioned a reverse split",
  "buyback": "Mentioned a share buyback",
  "drug news": "Shared news about a drug, test or medical device",
  "drug setback": "Shared news about a drug or a study",
  "guidance change": "Shared early numbers or news about its outlook",
  "debt in default": "Mentioned broken debt or contract terms",
  "strategic review": "Mentioned a review of its strategic options",
  "permit": "Shared news about a project permit",
  "contract won": "Announced a contract or an order",
  "drill results": "Shared news about drilling",
  "dividend change": "Mentioned a dividend",
  "investigation": "Mentioned an investigation, a subpoena or a critical report",
};

test("every type has a plain title, also without the filing's words", () => {
  for (const [type, plain] of Object.entries(PLAIN)) {
    assert.equal(title(type), plain, type);
    assert.doesNotMatch(plain, /[—–·•]|\p{Extended_Pictographic}/u);
  }
});

test("an unknown type is its own name", () => {
  assert.equal(title("spin-off"), "Spin-off");
  assert.equal(title("constructor"), "Constructor");
  assert.equal(title(""), "");
});

test("the form and the items say more where they are certain", () => {
  assert.equal(title("late filing", null, [], "NT 10-K"), "Said it cannot file its annual report on time");
  assert.equal(title("late filing", null, [], "NT 10-Q/A"), "Said it cannot file its quarterly report on time");
  assert.equal(title("restatement", null, ["4.02"]), "Said some past financial statements cannot be relied on");
  assert.equal(title("listing notice", null, ["3.01"]), "Reported news about its stock exchange listing");
  assert.equal(title("private share sale", null, ["1.01", "3.02"]), "Reported a private sale or issue of its securities");
  assert.equal(title("private share sale", null, ["1.01"]), "Signed or changed a funding agreement");
  assert.equal(title("share offering", null, [], "424B3"), "Filed a prospectus for its shares");
});

/** Sentences of real filings, some cut short. */
const SAID: [type: string, evidence: string, expected: string, items?: string[], form?: string][] = [
  // Someone comes or goes; the post must belong to that person and to this company.
  ["CEO or CFO change", "On December 21, 2026, the Board of Directors (the “Board”) of Satellogic Inc. (the “Company”) appointed Kevin McDonnell as the Company’s Chief Financial Officer, effective December 28, 2026.", "Named a CFO"],
  ["CEO or CFO change", "On December 11, 2026, Mr. Yitao Ji resigned as the Chief Financial Officer of Linkage Global Inc (the “Company”), effective December 11, 2026.", "Said its CFO is leaving"],
  ["CEO or CFO change", "The Company announced that Brijesh Krishnaswamy, the Company’s Chief Operating Officer, was appointed as the Company’s Interim President and Chief Executive Officer, effective December 17, 2026.", "Named an interim CEO"],
  ["CEO or CFO change", "The board of directors of RxSight, Inc. (the “Company”) appointed Aziz Mottiwala, the Company’s President, Chief Executive Officer and a member of the Board, to serve as the Company’s interim principal financial officer.", PLAIN["CEO or CFO change"]],
  ["CEO or CFO change", "Mel Hope’s service as an advisor of First Watch Restaurant Group, Inc. (the “Company”) following his retirement as the Company’s Chief Financial Officer was completed.", PLAIN["CEO or CFO change"]],
  ["CEO or CFO change", "On December 1, 2026, the Board appointed Jane Roe as Chief Executive Officer of the Bank.", PLAIN["CEO or CFO change"]],
  // Numbers are copied, never worked out.
  ["reverse split", "Faraday Future (NASDAQ:FFAI) Announces 1-for-80 Reverse Stock Split Effective at the Open of Trading on December 29, 2026", "Announced a 1-for-80 reverse split"],
  ["reverse split", "On December 28, 2026, the Company issued a press release announcing the Reverse Stock Split.", "Announced a reverse split"],
  ["reverse split", "Aurelion Inc. Schedules Extraordinary General Meeting on December 22, 2026 to Authorize Potential Share Consolidation", "Put a reverse split to a shareholder vote"],
  ["reverse split", "If the Company determines to cure the non-compliance through an action requiring stockholder approval, such as a reverse stock split, it must obtain such approval by no later than its next annual meeting of stockholders.", "Shared company news"],
  ["buyback", "Board authorizes new $1.7 billion share repurchase program to return capital to shareholders,", "Announced a share buyback of up to $1.7 billion"],
  ["buyback", "The Board approved an increase to the Company’s existing share repurchase program from $200 million to $300 million.", "Raised its share buyback"],
  ["buyback", "On February 3, 2026, our Board of Directors authorized the repurchase of up to $1.0 billion of our common stock, which replaced and superseded all previous authorizations.", PLAIN["buyback"]],
  // A condition, a risk or old news is nothing that happened.
  ["listing notice", "The SPA may be terminated prior to the Closing by the Buyer, if the Buyer is delisted from the Nasdaq Capital Market.", "Shared company news"],
  ["listing notice", "These risks and uncertainties include the risk that Nasdaq may delist the shares.", "Shared company news"],
  ["listing notice", "On December 21, 2026, Kairos Pharma, Ltd. (the “Company”) received a letter of noncompliance (the “Notice”) from the NYSE American LLC (the “Exchange”) stating that the Company is not in compliance.", "Got a notice from its stock exchange about its listing", ["3.01"]],
  // A delisting case that ended well is no new notice; one that may end well is.
  ["listing notice", "On November 24, 2026, we received notice from Nasdaq that we had regained compliance with the Bid Price Rule.", "Said it meets a stock exchange listing rule again", ["7.01", "8.01"]],
  ["listing notice", "On November 16, 2026, the Company received a letter (the “Letter”) from Nasdaq, confirming that the Company regained compliance with the Equity Rule.", "Said it meets a stock exchange listing rule again", [], "6-K"],
  ["listing notice", "On October 13, 2026, the Company received a letter from Nasdaq that the Company had not regained compliance with the Bid Price Rule.", "Got a notice from its stock exchange about its listing", ["3.01"]],
  ["listing notice", "On December 4, 2026, the Company received a letter from Nasdaq that the matter is closed once the Company has regained compliance.", "Got a notice from its stock exchange about its listing", ["3.01"]],
  ["listing notice", "The Company will be subject to a Panel Monitor commencing on the date on which the Staff confirms that the Company has regained compliance.", "Reported news about its stock exchange listing", ["3.01"]],
  ["investigation", "To the extent that Holder is required to comply with subpoenas arising from any future litigation, the Company will pay.", "Shared company news"],
  ["drug news", "In late August, the U.S. Food and Drug Administration (FDA) approved MIMRYLO™ for polycythemia vera.", PLAIN["drug news"]],
  // Shares: who sells, and what.
  ["share offering", "We are offering 500,000 shares of our common stock at an offering price of $2.00 per share.", "Is offering new shares", [], "424B5"],
  ["share offering", "We are offering 500,000 shares of our common stock.", "Filed to sell new shares", [], "S-1"],
  ["share offering", "The selling stockholders are offering 500,000 shares of our common stock.", "Filed a prospectus for its shares", [], "424B3"],
  ["share offering", "SEALSQ Corp, which is a majority-owned subsidiary of WISeKey, entered into a securities purchase agreement with several investors.", PLAIN["share offering"], [], "6-K"],
  ["private share sale", "The Company agreed to issue and sell to the Purchasers an aggregate of 3,700,000 shares (the “Shares”) of the Company’s common stock.", "Agreed to sell shares or warrants to investors", ["1.01", "3.02"]],
  // Found by a phrase in a report without items 1.01 and 3.02.
  ["private share sale", "On November 16, 2026, SOS Limited (the “Company”) entered into certain securities purchase agreement (the “SPA”) with certain investors.", "Signed or changed a funding agreement", [], "6-K"],
  ["private share sale", "The Company increased its stockholders’ equity primarily by closing on a $5 million private placement.", PLAIN["private share sale"], ["8.01"]],
  // Deals.
  ["takeover or merger", "On December 23, 2026, Commerce.com, Inc. (the “Company”), entered into an Agreement and Plan of Merger (the “Merger Agreement”) with Apollo H Parent, Inc.", "Signed a merger or takeover agreement", ["1.01"]],
  ["takeover or merger", "The Company, Parent and the Merger Subs entered into Amendment No. 1 to Agreement and Plan of Merger (the “Amendment”).", "Changed a merger or takeover agreement", ["1.01"]],
  ["takeover or merger", "The Progressive Corporation today announced that it has entered into a definitive agreement to acquire Fetch Pet Insurance.", "Agreed to buy a business or assets"],
  ["deal closed", "On December 16, 2026, the Company completed its previously announced acquisition of HLCP.", "Completed an acquisition", ["2.01"]],
  ["business bought or sold", "On December 10, 2026, the Company and Roth entered into an amendment to the Purchase Agreement for its Class A Common Stock.", PLAIN["business bought or sold"], ["1.01"]],
  // Outlook, results, studies, dividends.
  ["guidance change", "Nayax Ltd. issued a press release titled “Nayax Announces Preliminary Results of Notes Offering in Israel to Qualified Investors”.", "Shared the results of an offering"],
  ["restatement", "The PEA has been superseded by the Technical Report and should no longer be relied upon.", PLAIN["restatement"]],
  ["earnings", "With respect to the Company’s realized, liquid and undistributed earnings for the fiscal year ended December 31, 2025, to reverse the Reserve for the payment of a dividend.", "Shared news about its earnings", [], "6-K"],
  ["drill results", "The WK-5 well is targeting a total depth of approximately 5,200 feet.", PLAIN["drill results"]],
  ["drill results", "Validation drilling at the Ponkan target intersected 53.0 metres at 0.71% Cu from 151.0 metres.", "Published drill results"],
  ["guidance change", "The company also raised its full-year guidance.", "Raised its forecast"],
  ["guidance change", "At the same time, Moody's revised the Company's rating outlook from Negative to Stable.", "Shared news about its credit rating"],
  ["drug setback", "Novartis today announced the Phase III VAYHIT1 study evaluating ianalumab did not meet its primary endpoint.", "Said a study missed its main goal"],
  ["dividend change", "The Company's board of directors declared a special cash dividend of $0.19 per common share.", "Declared a special dividend"],
];

test("a pattern says more only where the filing's own sentence proves it", () => {
  for (const [type, evidence, expected, items, form] of SAID) assert.equal(title(type, evidence, items, form), expected, evidence);
});
