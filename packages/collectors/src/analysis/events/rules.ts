/**
 * The event rules: what counts, how strongly, and why. This file is the one
 * to edit; the code that applies it (judge.ts) holds no lists of its own.
 *
 * Item titles are copied from the SEC's Form 8-K instructions
 * (https://www.sec.gov/files/form8-k.pdf, SEC 873 (02-25), read 2026-12-26).
 *
 * `strong` and `medium` say how unusual and serious the kind of event is.
 * They say nothing about where the price goes: that is not tested here.
 */

/** `earnings` is its own group; `unsorted` means the rules cannot tell. */
export type Strength = "strong" | "medium" | "earnings" | "unsorted";

/* ------------------------------------------------------------------ 8-K items */

/** What a rule's exception does to a match: another strength, or out. */
export type Outcome = Strength | "drop";

export type TextException = {
  id: string;
  /** Tested on the item's own text. */
  when: RegExp;
  /** The exception is off when this matches too, or when the filing also has one of these items. */
  unless?: RegExp;
  unlessItems?: readonly string[];
  then: Outcome;
  type?: string;
  why: string;
};

export type ItemRule = {
  item: string;
  /** The item's title in the Form 8-K instructions. */
  title: string;
  /** Short event type of the output. */
  type: string;
  /** A fixed outcome, or what decides it: `officer` (officer.ts) or `phrases` (PHRASE_RULES). */
  outcome: Outcome | "officer" | "phrases";
  why: string;
  /** Checked in order; the first that matches replaces the outcome. */
  except?: readonly TextException[];
  /** Words that mark the sentence worth quoting. */
  quote?: RegExp;
};

/**
 * A new, longer or repaid bank loan. Left out unless the text shows trouble,
 * shares, or another deal, or the company also announced it itself (7.01, 8.01).
 */
const LOAN: TextException = {
  id: "loan",
  when: /\b(?:credit (?:agreement|facility)|loan (?:and security )?agreement|mortgage bonds|revolving|term loan|note purchase agreement|supplemental indenture|senior (?:secured |unsecured )?notes|receivables (?:purchase|financing|sales?))\b/i,
  unless: /\b(?:forbear\w*|going concern|chapter 11|(?:notice of|existing|specified|acknowledged) (?:events? of )?defaults?|waive[rd]?\b.{0,80}\b(?:default|covenant|compliance)|convertible|warrants?|shares of (?:the company.s |its )?common stock|(?:asset|stock|share|equity|securities|membership interest) purchase agreement|purchase and sale agreement|(?:license|collaboration|supply|merger) agreement|plan of merger)\b/i,
  unlessItems: ["7.01", "8.01"],
  then: "drop",
  type: "bank loan or notes",
  why: "Ordinary borrowing.",
};

/** The end of a bank line, whoever announced it: the new one is under item 1.01. */
const LOAN_ENDED: TextException = { ...LOAN, id: "loan-ended", unlessItems: [], why: "An ordinary bank line or loan ended." };

/** Item 1.02 is also used for a debt that was paid back: nothing was lost. */
const REPAID: TextException = {
  id: "repaid",
  when: /\b(?:re|pre)?paid\b[^.]{0,60}\bin full\b|\b(?:repaid|prepaid|redeemed|repayment|prepayment|pay[- ]?off|satisfaction and discharge)\b[^.]{0,120}\b(?:notes?|debentures|loans?|borrowings|indebtedness|credit (?:agreement|facility)|indenture)\b|\b(?:notes?|debentures|loans?|borrowings|indebtedness|credit (?:agreement|facility)|indenture)\b[^.]{0,120}\b(?:repaid|prepaid|redeemed|paid off|satisfied and discharged)\b/i,
  unless: /\b(?:forbear\w*|going concern|chapter 11|(?:notice of|existing|specified) (?:events? of )?defaults?|(?:license|collaboration|supply|merger|distribution|services|development) agreement|plan of merger|(?:terminat\w+|end\w*)\b[^.]{0,80}\b(?:joint venture|securities purchase agreement|lease))\b/i,
  then: "drop",
  type: "debt repaid",
  why: "The agreement ended because its debt was paid back.",
};

/** A program to sell shares bit by bit: signed, or ended to sign another. */
const AT_MARKET: TextException = { id: "at-the-market", when: /\b(?:at[- ]the[- ]market|at[- ]market issuance|equity distribution agreement|(?:open market |controlled equity )sale(?:s)? agreement)\b/i, unless: /\b(?:securities purchase agreement|underwriting agreement)\b/i, then: "drop", type: "at-the-market program", why: "Shares may be sold bit by bit, or not at all." };

/** Item 1.01 is a mixed bag: what kind of agreement it is, by the agreement's name. */
const AGREEMENTS: readonly TextException[] = [
  LOAN,
  { id: "merger", when: /\b(?:entered into|execut\w+|submitted|delivered)\b[\s\S]{0,400}?\b(?:plan of merger|merger agreement|business combination agreement|put option agreement|scheme of arrangement|arrangement agreement)\b/i, then: "medium", type: "takeover or merger", why: "The company signed a merger or takeover agreement, or changed one." },
  AT_MARKET,
  { id: "offering", when: /\b(?:underwriting agreement|placement agency agreement|placement agent agreement|registered direct)\b/i, unless: /\b(?:senior|subordinated) (?:secured |unsecured )?notes\b/i, then: "medium", type: "share offering", why: "The company itself is selling new shares." },
  // "pursuant to the Securities Purchase Agreement, dated May 13, 2025" is where older notes came from, not a sale.
  { id: "private-sale", when: /(?<!\b(?:pursuant to|under|of|to) (?:the|that certain) )\b(?:securities purchase agreement|subscription agreement)s?\b|\b(?:securities purchase agreement|subscription agreement)s?\b(?!,? \(?dated)|\bprivate placement\b/i, then: "medium", type: "private share sale", why: "The company is selling shares, convertibles or warrants to chosen investors." },
  { id: "business", when: /\b(?:(?:asset|stock|share|equity|equity interest|unit|membership interest)s? (?:sale and )?purchase|purchase and sale|share exchange|contribution) agreements?\b|\bpurchase agreement\b[\s\S]{0,1500}\b(?:acquire|sell|purchase)\b[\s\S]{0,200}\b(?:business|equity interests|assets)\b/i, unless: /\breceivables (?:purchase|financing|sales?)\b/i, then: "medium", type: "business bought or sold", why: "The company agreed to buy or sell a business or assets." },
];

export const ITEM_RULES: readonly ItemRule[] = [
  { item: "1.01", title: "Entry into a Material Definitive Agreement", type: "material agreement", outcome: "medium", why: "The company signed or changed a material agreement outside its ordinary business.", quote: /\b(entered into|executed|amend(?:ed|ment)|agreed)\b/i, except: AGREEMENTS },
  { item: "1.02", title: "Termination of a Material Definitive Agreement", type: "agreement terminated", outcome: "strong", why: "A material agreement ended early.", quote: /\bterminat/i, except: [LOAN_ENDED, REPAID, AT_MARKET] },
  { item: "1.03", title: "Bankruptcy or Receivership", type: "bankruptcy", outcome: "strong", why: "The company or its parent is in bankruptcy or receivership.", quote: /\b(chapter (?:7|11|15)|bankruptcy|receiver|petition|plan)\b/i },
  { item: "1.04", title: "Mine Safety - Reporting of Shutdowns and Patterns of Violations", type: "mine safety", outcome: "drop", why: "Mine safety report: not in the rules." },
  { item: "1.05", title: "Material Cybersecurity Incidents", type: "cyber incident", outcome: "strong", why: "The company found a cybersecurity incident to be material.", quote: /\b(incident|unauthorized|ransomware|breach)\b/i },
  { item: "2.01", title: "Completion of Acquisition or Disposition of Assets", type: "deal closed", outcome: "medium", why: "A significant acquisition or sale of assets closed.", quote: /\b(complet|consummat|clos(?:ed|ing)|acquir|sold|sale)/i },
  { item: "2.02", title: "Results of Operations and Financial Condition", type: "earnings", outcome: "earnings", why: "The company published results for a finished quarter or year.", quote: /\b(results|press release|quarter|year ended)\b/i },
  { item: "2.03", title: "Creation of a Direct Financial Obligation or an Obligation under an Off-Balance Sheet Arrangement of a Registrant", type: "new debt", outcome: "drop", why: "New debt: not in the rules." },
  { item: "2.04", title: "Triggering Events That Accelerate or Increase a Direct Financial Obligation or an Obligation under an Off-Balance Sheet Arrangement", type: "debt accelerated", outcome: "strong", why: "An event made a debt due early or larger.", quote: /\b(default|accelerat|due and payable|triggering|redemption|repurchase)\b/i },
  { item: "2.05", title: "Costs Associated with Exit or Disposal Activities", type: "restructuring", outcome: "strong", why: "The company committed to a restructuring, closure or layoffs with material charges.", quote: /\b(workforce|restructur|reduc|clos(?:e|ure|ing)|exit|plan)\b/i },
  { item: "2.06", title: "Material Impairments", type: "impairment", outcome: "strong", why: "The company concluded it must take a material impairment charge.", quote: /\bimpairment/i },
  { item: "3.01", title: "Notice of Delisting or Failure to Satisfy a Continued Listing Rule or Standard; Transfer of Listing", type: "listing notice", outcome: "strong", why: "The stock breaks a listing rule, may be delisted, or changes exchange.", quote: /\b(notice|notif|letter|not in compliance|delist|minimum|withdraw|transfer)/i, except: [
    { id: "merged", when: /\b(?:consummation|completion|closing|effectiveness|effective time) of the (?:\w+ )?(?:merger|arrangement|acquisition|transactions?)\b|\bas a result of the merger\b/i, unless: /\bnot in compliance\b|\bdeficien\w+|\bfail\w* to (?:meet|comply|satisfy)\b|\breceived (?:a|the)\b.{0,40}\b(?:notice|letter|notification)\b/i, then: "medium", type: "deal closed", why: "The company was bought, so its shares leave the exchange." },
    // Every such letter also explains what may come later (a second period, a hearings panel): `unless` lists facts only.
    { id: "price", when: /\b(?:minimum (?:closing )?bid price|bid price requirement|average closing price)\b/i, unless: /\b(?:received (?:a|the) (?:nasdaq )?(?:staff|delist(?:ing)?) determination|determined to (?:delist|commence)|determined that,? unless|commence proceedings|(?:is|was) not eligible for|requested a hearing|suspended trading|will be (?:suspended|delisted)|(?:minimum )?(?:stockholders|shareholders).? equity (?:requirement|of)|market value of (?:the company.s )?listed securities|timely fil\w*|transferred (?:the|its) listing|approv\w+\b.{0,250}\btransfer (?:the|its) listing)\b|\b5[45]50\(b\)/i, then: "medium", type: "price under $1 notice", why: "The stock traded under $1 for 30 sessions. The company has time to fix it; anyone could see it coming." },
  ] },
  { item: "3.02", title: "Unregistered Sales of Equity Securities", type: "private share sale", outcome: "medium", why: "The company sold shares or convertibles outside a public offering.", quote: /\b(issued?|sold|sale|issuance|purchase)\b/i },
  { item: "3.03", title: "Material Modification to Rights of Security Holders", type: "holder rights changed", outcome: "drop", why: "Change to security holders' rights: not in the rules." },
  { item: "4.01", title: "Changes in Registrant's Certifying Accountant", type: "auditor change", outcome: "medium", why: "The auditor resigned, was dismissed or was replaced.", quote: /\b(dismiss|resign|engag|appoint|declin)/i },
  { item: "4.02", title: "Non-Reliance on Previously Issued Financial Statements or a Related Audit Report or Completed Interim Review", type: "restatement", outcome: "strong", why: "Earlier financial statements should no longer be relied on.", quote: /\b(no longer be relied|restat|non-reliance|error)/i },
  { item: "5.01", title: "Changes in Control of Registrant", type: "change of control", outcome: "medium", why: "Control of the company changed hands.", quote: /\b(control|merger|acquir)/i },
  { item: "5.02", title: "Departure of Directors or Certain Officers; Election of Directors; Appointment of Certain Officers; Compensatory Arrangements of Certain Officers", type: "CEO or CFO change", outcome: "officer", why: "The chief executive or chief financial officer is leaving or was appointed." },
  { item: "5.03", title: "Amendments to Articles of Incorporation or Bylaws; Change in Fiscal Year", type: "charter change", outcome: "drop", why: "Charter, bylaw or fiscal year change: routine." },
  { item: "5.04", title: "Temporary Suspension of Trading Under Registrant's Employee Benefit Plans", type: "benefit plan blackout", outcome: "drop", why: "Employee plan blackout: routine." },
  { item: "5.05", title: "Amendments to the Registrant's Code of Ethics, or Waiver of a Provision of the Code of Ethics", type: "code of ethics", outcome: "drop", why: "Code of ethics change: routine." },
  { item: "5.06", title: "Change in Shell Company Status", type: "no longer a shell", outcome: "drop", why: "Shell status change: the deal itself is under item 2.01." },
  { item: "5.07", title: "Submission of Matters to a Vote of Security Holders", type: "vote results", outcome: "drop", why: "Shareholder meeting results: routine." },
  { item: "5.08", title: "Shareholder Director Nominations", type: "nominations", outcome: "drop", why: "Meeting date and nomination deadline: routine." },
  { item: "6.01", title: "ABS Informational and Computational Material", type: "asset-backed", outcome: "drop", why: "Asset-backed securities." },
  { item: "6.02", title: "Change of Servicer or Trustee", type: "asset-backed", outcome: "drop", why: "Asset-backed securities." },
  { item: "6.03", title: "Change in Credit Enhancement or Other External Support", type: "asset-backed", outcome: "drop", why: "Asset-backed securities." },
  { item: "6.04", title: "Failure to Make a Required Distribution", type: "asset-backed", outcome: "drop", why: "Asset-backed securities." },
  { item: "6.05", title: "Securities Act Updating Disclosure", type: "asset-backed", outcome: "drop", why: "Asset-backed securities." },
  { item: "6.06", title: "Static Pool", type: "asset-backed", outcome: "drop", why: "Asset-backed securities." },
  { item: "7.01", title: "Regulation FD Disclosure", type: "company news", outcome: "phrases", why: "No phrase of the list is in the text." },
  { item: "8.01", title: "Other Events", type: "company news", outcome: "phrases", why: "No phrase of the list is in the text.", except: [
    { id: "merger-lawsuit", when: /\b(?:complaints?|demand letters?|demands)\b[\s\S]{0,4000}\b(?:supplement\w*|additional|moot)\b[\s\S]{0,200}\bdisclosures?\b/i, then: "drop", type: "extra disclosures on a known merger", why: "Extra disclosures to settle lawsuits on a known merger." },
  ] },
  { item: "9.01", title: "Financial Statements and Exhibits", type: "exhibits", outcome: "drop", why: "Exhibits only." },
];

/* ------------------------------------------------------------------ phrases for 7.01 and 8.01 */

export type PhraseRule = {
  id: string;
  type: string;
  strength: "strong" | "medium";
  /** Tested sentence by sentence on the item's text, the press release's title and its first paragraphs. */
  match: RegExp;
  /** A sentence that also matches this does not count. */
  not?: RegExp;
  why: string;
  /** Sentences that must match, and must not (test/events.test.ts checks both). */
  yes: readonly string[];
  no: readonly string[];
};

/** A sentence that repeats what was already announced, or lists what may happen, never counts. */
export const OLD_NEWS = /\bpreviously (?:announced|disclosed|reported)\b|\bforward[- ]looking\b/i;

/** A sentence that tells only of days longer before the filing than this is history too. */
export const TOLD_DAYS = 180;

/** "Nasdaq confirmed that the company has regained compliance": the letters that came before it, told again, are no new notice. */
export const REGAINED = {
  said: /\b(?:regain(?:ed|s) compliance|(?:is|are) (?:now |again |back )(?:again )?in compliance|found\b.{0,60}\bin compliance)\b/i,
  /** What a letter says about any company, what comes later, and the company's own view. */
  not: /\b(?:not|never)\b.{0,20}\bregain|\ba company\b|\b(?:once|until|when|upon|before|prior to|whether|will|must|determining|believes?|demonstrat\w*|evidenc\w*)\b[^.]{0,80}\b(?:regain(?:ed|s)|in) compliance/i,
  /** Longer ago than this, it is history itself. */
  days: 60,
  phrases: ["listing", "price-notice"] as readonly string[],
  /** It had come to a delisting case: then its end is news. A price notice that is simply cured is not. */
  hadCase: /\bHearings? Panel\b|\bPanel Monitor\b|\b(?:delist\w*|staff) determination\b|\bdetermination (?:letter|to delist)\b|\btrading (?:suspension|halt)\b/i,
  type: "listing notice",
  strength: "medium" as const,
  why: "A delisting case ended and the stock stays listed.",
};

/** A foreign parent handing in its listed subsidiary's report ("Our subsidiary, Beta, made certain announcement"): what the exhibit says of the stock itself is not about the parent's. */
export const SUBSIDIARY_NEWS = /\b(?:our|its|the company.s) (?:[\w-]+ ){0,3}subsidiary\b.{0,150}\b(?:made|issued|released|published|announced)\b/i;
export const OWN_STOCK: readonly string[] = ["reverse split", "listing notice", "price under $1 notice", "dividend change", "buyback", "CEO or CFO change"];

export const PHRASE_RULES: readonly PhraseRule[] = [
  {
    id: "restatement", type: "restatement", strength: "strong",
    match: /\bno longer be relied (?:up)?on\b/i,
    why: "Earlier financial statements should no longer be relied on.",
    yes: ["The committee concluded that the statements should no longer be relied upon."],
    no: ["Investors relied on the statements."],
  },
  {
    id: "default", type: "debt in default", strength: "strong",
    match: /\b(?:notice of default|forbearance agreement|(?:is|are|remains?) in default|event of default (?:has )?occurred)\b/i,
    not: /\b(?:if|could|may|would|forward-looking)\b/i,
    why: "The company broke the terms of a debt.",
    yes: ["The lender sent the company a notice of default."],
    no: ["If an event of default occurred, the notes would be due."],
  },
  {
    id: "fda-setback", type: "drug setback", strength: "strong",
    match: /\bcomplete response letter\b|\b(?:placed|placing|imposed)\b.{0,60}\bclinical hold\b|\bdid not (?:meet|achieve)\b.{0,80}\bendpoints?\b|\bdiscontinu\w+\b.{0,60}\b(?:trial|study|development)\b/i,
    why: "A drug candidate failed a trial, was refused or was put on hold.",
    yes: ["The FDA issued a Complete Response Letter for the application.", "The trial did not meet its primary endpoint.", "The FDA has placed the IND on full clinical hold."],
    no: ["The trial met its primary endpoint.", "The company held a call."],
  },
  {
    id: "drug-result", type: "drug news", strength: "medium",
    match: /\bmet (?:its|the|both|all)\b.{0,40}\b(?:primary|co-primary)\b|\b(?:FDA|Food and Drug Administration|European Commission)\b.{0,60}\b(?:approved|approval of|has granted|clears|cleared)\b|\b(?:receives|received|secures|secured|wins|won|gains|gained|obtains|obtained)\b.{0,60}\b(?:FDA|EMA|European Commission)\b.{0,30}\b(?:approval|clearance)\b|\b(?:topline|top-line) (?:results|data)\b|\b(?:positive|updated|interim|new)\b.{0,60}\b(?:data|results)\b.{0,120}\bphase (?:[1-4]|I{1,3}V?)\b/i,
    not: /\b(?:FDA|EMA)-|\b(?:not|never)\b.{0,30}\b(?:FDA|approv\w+|clear(?:ed|ance))\b|\bcurrently conducting\b|\b(?:expect(?:s|ed)?|anticipat\w+|on track|plans?|will|planned|upcoming)\b.{0,60}\b(?:topline|top-line)\b/i,
    why: "Trial results or a regulator's decision on a drug or device.",
    yes: ["The Phase 3 trial met its primary endpoint.", "The FDA has approved the drug for adults.", "Company Announces Positive Topline Results from Phase 2 Study", "Acme Receives U.S. FDA Approval for ACM-1"],
    no: ["The company expects to report topline data in 2027.", "The company held a call on its Phase 2 trial.", "The device is investigational and is not FDA approved."],
  },
  {
    id: "merger", type: "takeover or merger", strength: "medium",
    match: /\b(?:merger agreement|agreement and plan of merger|definitive agreements? (?:to (?:acquire|be acquired|sell|merge)|under which|for the (?:sale|acquisition))|announc\w* (?:the )?(?:proposed )?(?:acquisition of|merger with|sale of (?:its|the))|agreed to (?:sell|acquire) (?:its|all|the|100%).{0,80}\b(?:business|division|segment|subsidiary|shares|company|stake)|to be acquired by|tender offer|take[- ]private|non-binding (?:proposal|offer|indication of interest)|unsolicited (?:proposal|offer))\b/i,
    // "Shall make a tender offer" is a duty in bylaws.
    not: /\bshall\b.{0,80}\btender offer\b|\bacquisition of (?:\w+ ){0,3}(?:shares|securities|right-of-use assets?)\b|\b(?:notes|debentures|forward-looking|no assurance|business combination agreement|clos(?:es|ing) of|complet(?:es|ed|ion)|pursuant to (?:that certain|the) (?:agreement|merger))\b/i,
    why: "A takeover, merger or sale of the company or a large business.",
    yes: ["Acme entered into a definitive agreement to acquire Beta Corp.", "The board received a non-binding proposal from its largest holder.", "Acme to be Acquired by Beta for $20 per Share", "The Company agreed to sell its water transfer business."],
    no: ["The company began a tender offer for its 5% notes.", "Acme Announces Acquisition of Shares by Chief Executive Officer", "A buyer of control shall make a public tender offer for all shares."],
  },
  {
    // An 8-K has item 1.01 for this; a 6-K only its words.
    id: "business", type: "business bought or sold", strength: "medium",
    match: /\bentered into\b.{0,120}\b(?:asset|share|stock|(?:equity|membership) interests?) (?:sale and )?(?:purchase|transfer) agreement\b|\bagree(?:d|s) to (?:acquire|purchase|sell)\b.{0,60}\b(?:\d+(?:\.\d+)?%|all) of the\b.{0,60}\b(?:equity|shares?|share capital|assets)\b|\bamend\w*\b.{0,500}\b(?:acquisition consideration|purchase price)\b.{0,40}\b(?:adjusted|changed|increased|reduced|lowered)\b/i,
    // A "common stock purchase agreement" sells the company's own shares.
    not: /\b(?:investors?|purchasers|subscribers?)\b|\bcommon (?:stock|shares?) purchase agreement\b/i,
    why: "The company agreed to buy or sell a business or assets.",
    yes: ["Acme entered into a Share Purchase Agreement with Mr. Doe.", "The Company agreed to acquire 100% of the issued and outstanding equity interests of Beta.", "Acme and the seller entered into Amendment No. 1 to the Purchase Agreement, pursuant to which the acquisition consideration was adjusted to 2,000,000 shares."],
    no: ["Acme entered into a share purchase agreement with certain investors.", "Acme entered into a common stock purchase agreement with Beta.", "Acme entered into an employment agreement with Mr. Doe."],
  },
  {
    // The same for shares, warrants and convertible notes sold to chosen investors.
    id: "private-sale", type: "private share sale", strength: "medium",
    match: /\bentered into\b.{0,200}\b(?:(?:securities|note) purchase|subscription|(?:standby )?equity (?:line|purchase)) agreements?\b|\bentered into\b.{0,80}\bpurchase agreement\b.{0,300}\bsell\b.{0,120}\b(?:ordinary shares|common (?:stock|shares)|its shares|ADSs|American depositary)\b|\bentered into\b.{0,80}\b(?:share|stock) purchase agreements?\b.{0,80}\b(?:investors?|purchasers|subscribers?)\b/i,
    // An amendment gives an old agreement more time or other terms; it sells nothing new.
    not: /\bsenior (?:secured |unsecured )?notes\b|\bto acquire\b|\bwas filed\b|\bentered into\b.{0,80}\bamend\w*\b.{0,160}\bto\b.{0,80}\bagreement\b/i,
    why: "The company is selling shares, convertibles or warrants to chosen investors.",
    yes: ["Acme entered into a Securities Purchase Agreement with an institutional investor.", "Acme entered into a purchase agreement under which it has the right to sell up to $30,000,000 of its ordinary shares."],
    no: ["Acme entered into a purchase agreement for a new plant.", "Acme entered into the Third Amendment Agreement to the Note Purchase Agreement with its lenders."],
  },
  {
    // An 8-K has item 1.02 for this.
    id: "ended", type: "agreement terminated", strength: "medium",
    match: /\bannounc\w*\b.{0,60}\btermination of\b.{0,80}\b(?:agreement|collaboration|contract|partnership)\b|\b(?:mutually|agreed to|elected to|decided to) terminated?\b.{0,80}\b(?:agreement|collaboration|contract|partnership)\b|\bnotice of termination of\b.{0,80}\b(?:agreement|collaboration|contract|partnership)\b/i,
    not: /\b(?:employment|consulting|credit|loan|lease|deposit|depositary|rights|warrant|sales|distribution|registration rights|lock-?up|voting|advisory|not to terminate)\b/i,
    why: "An agreement the company had told about ended.",
    yes: ["Acme issued a press release announcing the termination of the Agreement.", "Acme and Beta have mutually terminated their merger agreement."],
    no: ["The agreement terminates on December 31, 2027.", "Acme announced the termination of its credit agreement."],
  },
  {
    id: "strategic-review", type: "strategic review", strength: "medium",
    match: /\b(?:strategic alternatives|strategic review|review of strategic)\b/i,
    not: /\bforward-looking\b/i,
    why: "The company is looking at a sale, split or other strategic change.",
    yes: ["The board has begun a review of strategic alternatives."],
    no: ["The strategic plan was presented."],
  },
  {
    id: "guidance", type: "guidance change", strength: "medium",
    match: /\b(?:rais|lower|cut|reduc|increas|updat|revis|withdr[ae]w|suspend)\w*\b.{0,60}\b(?:guidance|outlook|forecast)\b|\bpreliminary\b.{0,60}\b(?:results|revenue|sales|(?:operating|traffic|production|delivery) (?:metrics|statistics|data|figures|numbers))\b/i,
    not: /\b(?:ratings?|Moody.s|Fitch|S&P)\b.{0,60}\boutlook\b|\boutlook\b.{0,60}\b(?:ratings?|Moody.s|Fitch|S&P)\b|\bresults of (?:\w+ ){0,5}(?:offer(?:ing)?|tender|vot(?:e|ing)|meeting|trial|study)\b|\b(?:reaffirm|reiterat|maintain|undertakes? no|obligation)\w*\b/i,
    why: "The company changed its forecast or gave early results.",
    yes: ["Acme lowers full-year 2026 revenue guidance.", "Acme Announces Preliminary Fourth Quarter Revenue", "Acme issued a press release providing preliminary operating metrics for November."],
    no: ["Acme reaffirms its full-year guidance.", "The company undertakes no obligation to update its outlook.", "Acme Announces Preliminary Results of Notes Offering", "The agency revised the company's rating outlook to stable."],
  },
  {
    id: "buyback", type: "buyback", strength: "medium",
    match: /\b(?:authoriz|approv|increas|announc)\w*\b.{0,120}\b(?:repurchase (?:program|plan|of up to)|buyback|share repurchase|stock repurchase)\b|\brepurchase program\b.{0,60}\b(?:authoriz|approv|increas)\w*/i,
    not: /\bannual (?:stock |share )?(?:repurchase|buyback)|\b(?:re)?purchased \d|\btransactions? in own shares\b/i,
    why: "The board approved or raised a share buyback.",
    yes: ["The board authorized a new $500 million share repurchase program."],
    no: ["The company repurchased notes at maturity.", "The board approved its annual stock repurchase program."],
  },
  {
    id: "permit", type: "permit", strength: "medium",
    match: /\b(?:released from|receiv\w+|granted|issued|approv\w+|certif\w+)\b.{0,100}\b(?:mining permit|recovery permit|construction permit|environmental assessment|record of decision|operating permit)\b/i,
    not: /\b(?:expect\w*|anticipat\w*|will|once)\b/i,
    why: "An authority approved, or refused, a key project.",
    yes: ["The project has been released from the provincial environmental assessment process."],
    no: ["The company expects to receive its mining permit in 2027."],
  },
  {
    id: "contract", type: "contract won", strength: "medium",
    match: /\b(?:awarded|wins|won|signing of|secures?|receiv\w+)\b.{0,80}\b(?:contract|purchase order|coverage agreement|supply agreement|orders? (?:worth|valued))\b/i,
    not: /\b(?:forward-looking|could|may|employment|previously)\b/i,
    why: "A customer signed a contract the company chose to announce.",
    yes: ["Acme was awarded a $40 million contract by the Navy."],
    no: ["The employment contract was signed."],
  },
  {
    id: "drilling", type: "drill results", strength: "medium",
    match: /\b(?:drill\w*|intersect\w*|intercepts?|assays?)\b.{0,160}(?:\bg\/t\b|\b\d[\d.,]* ?(?:m|metres|meters|feet) ?(?:@|at|of|grading)|\bhigh[- ]grade\b|%)/i,
    why: "A miner published drill results.",
    yes: ["Drilling intersected 8.98m @ 1.19% WO3."],
    no: ["Drilling starts in March."],
  },
  {
    id: "dividend-change", type: "dividend change", strength: "medium",
    match: /\b(?:suspend|eliminat|discontinu|reduc|cut)\w*\b.{0,60}\bdividends?\b|\bspecial (?:cash )?dividend\b/i,
    why: "The dividend was cut, stopped, or a special one declared.",
    yes: ["The board suspended the quarterly dividend.", "The board declared a special cash dividend of $2.00 per share."],
    no: ["The board declared a regular quarterly dividend of $0.10 per share."],
  },
  {
    id: "share-offering", type: "share offering", strength: "medium",
    match: /\b(?:pric(?:ed|ing|es)|commenc\w+|launch\w*|proposed)\b.{0,100}\boffering\b.{0,120}\b(?:common (?:stock|shares)|ordinary shares|shares|ADSs|American depositary)\b|\b(?:registered direct offering|public offering of (?:common|ordinary))\b|\bunderwriting agreement\b.{0,500}\bshares of (?:its|the company.s|our) common stock\b/i,
    not: /\b(?:notes|resale|preferred|will be (?:filed|available)|exempt\w*|private placement)\b/i,
    why: "The company is selling new shares.",
    yes: ["Acme Announces Pricing of $50 Million Public Offering of Common Stock", "Acme entered into a registered direct offering."],
    no: ["Acme priced its offering of $500 million senior notes."],
  },
  {
    id: "private-placement", type: "private share sale", strength: "medium",
    match: /\b(?:clos|complet|announc|pric|enter|upsiz|launch|commenc|conduct|sold|sell|sale|issu)\w*\b.{0,120}\bprivate placement\b|\bprivate placement\b.{0,120}\b(?:shares|units|warrants|common stock|ADSs|convertible)\b/i,
    not: /\b(?:notes|resale|preferred|will be (?:filed|available)|exempt\w*)\b/i,
    why: "The company is selling shares, convertibles or warrants to chosen investors.",
    yes: ["Acme Closes $19 Million Private Placement"],
    no: ["Offered by private placement, the certificate can be bought through a bank.", "The shares were issued in a private placement in reliance on an exemption from registration."],
  },
  {
    id: "reverse-split", type: "reverse split", strength: "medium",
    match: /\breverse (?:stock|share) split\b|\bshare consolidation\b|\bshares\b.{0,120}\bbe consolidated\b/i,
    // Share numbers "as adjusted to reflect" a known split, or a split as one way to cure a listing problem.
    not: /\b(?:alternatives|options|actions?|such as|if necessary|intention)\b.{0,200}\breverse (?:stock |share )?split\b|\b(?:shares|numbers?|prices?|per[- ]share|amounts?|statements|warrants?|repurchases|retro\w+)\b.{0,200}\b(?:reflect\w*|g[ia]v(?:e|es|en|ing)|adjusted|restated)\b.{0,80}\b(?:split|consolidation)\b|\b(?:split|consolidation)\b.{0,200}\badjusted\b/i,
    why: "The company is combining its shares.",
    yes: ["The 1-for-20 reverse stock split takes effect on Monday."],
    no: ["The two-for-one stock split takes effect on Monday.", "Share numbers do not give effect to the share consolidation approved in October.", "All share numbers reflect the 1-for-10 reverse stock split of October 26, 2026.", "The company is looking at all alternatives to regain compliance, including a reverse stock split."],
  },
  {
    id: "probe", type: "investigation", strength: "medium",
    match: /\b(?:wells notice|subpoenas?|civil investigative demand|grand jury|short[- ]seller report)\b/i,
    not: /\bforward-looking\b/i,
    why: "An authority is investigating the company.",
    yes: ["The company received a Wells Notice from the SEC staff."],
    no: ["The company received a permit."],
  },
  {
    id: "listing", type: "listing notice", strength: "strong",
    match: /\b(?:(?:not in|out of) compliance|noncompliance|delist\w*)\b.{0,160}\b(?:Nasdaq|NYSE|New York Stock Exchange|listing)\b|\b(?:Nasdaq|NYSE|New York Stock Exchange)\b.{0,160}\b(?:(?:not in|out of) compliance|noncompliance|delist\w*)\b|\breceived\b.{0,120}\b(?:letter|notice|notification)\b.{0,120}\b(?:Nasdaq|NYSE|New York Stock Exchange)\b.{0,300}\b(?:(?:did|does|do) not|no longer|fail\w* to) (?:satisf\w+|meets?|compl\w+)\b|\bHearings? Panel\b.{0,80}\b(?:extend|extension|exception)\b|\b(?:no longer|not) (?:compl(?:y|ies)|meets?|satisf(?:y|ies)) (?:with )?(?:the )?(?:Nasdaq|NYSE)\b.{0,20}\b(?:rules?|standards?|requirements?)\b/i,
    not: /(?<!\bnot )\bregained\b|\bhome country\b|\bvoluntar\w*\b|\bnot (?:result in|lead to|delist|be delisted|(?:a notice )?of imminent)\b|\bdelisting\b.{0,40}\b(?:could|would|may|might)\b|^(?!.*determin).*(?:\b(?:minimum (?:closing )?bid price|average closing price)\b|\b5550\(a\)\(2\)|\b5450\(a\)\(1\))/i,
    why: "The stock breaks a listing rule or may be delisted.",
    yes: ["Nasdaq notified the company that it is not in compliance with the rule on timely reports.", "The NYSE determined to delist the shares because the average closing price was too low.", "On December 9, 2026, the company received a letter from Nasdaq indicating that its shareholders' equity did not satisfy the continued listing requirement.", "After the resignation the company no longer complies with Nasdaq Listing Rule 5605(c)(2)(A)."],
    no: ["The company regained compliance and Nasdaq closed the matter; delisting is no longer a risk.", "The Notice does not result in the immediate delisting of the shares from the NYSE.", "The company follows home country practice and does not comply with Nasdaq Listing Rule 5605(b)."],
  },
  {
    id: "price-notice", type: "price under $1 notice", strength: "medium",
    match: /\b(?:notif\w+|notice|letter|not in compliance|no longer compl(?:y|ies))\b.{0,400}(?:\b(?:minimum (?:closing )?bid price|average closing price)\b|\b5550\(a\)\(2\)|\b5450\(a\)\(1\))/i,
    not: /(?<!\bnot )\bregained\b|\bdetermin\w*\b/i,
    why: "The stock traded under $1 for 30 sessions. The company has time to fix it; anyone could see it coming.",
    yes: ["Nasdaq notified the company that it is not in compliance with the minimum bid price rule."],
    no: ["The company regained compliance with the minimum bid price rule after the notice."],
  },
  {
    id: "cyber", type: "cyber incident", strength: "strong",
    match: /\b(?:ransomware|cybersecurity incident|cyber ?attack|unauthorized (?:access|third party|activity))\b/i,
    not: /\b(?:risks?|could|may)\b/i,
    why: "The company reported a cyber incident.",
    yes: ["On December 10 the company detected unauthorized access to its systems."],
    no: ["A cybersecurity incident could harm the business."],
  },
];

/* ------------------------------------------------------------------ share offerings and late filings */

export const OFFERING = {
  /** Priced or launched offerings, and first registrations of listed companies. */
  forms: ["424B1", "424B3", "424B4", "424B5", "S-1", "F-1"],
  type: "share offering",
  strength: "medium" as const,
  why: "The company itself is offering new shares.",
};

export const LATE = {
  forms: ["NT 10-K", "NT 10-Q"],
  type: "late filing",
  strength: "strong" as const,
  why: "The company says it cannot file its annual or quarterly report on time.",
};

/** Bought back shares worth less than this part of the company's market value are left out. */
export const BUYBACK_MIN = 0.03;

/**
 * Foreign issuers' 6-K reports have no item numbers, so they stay only when a
 * phrase above, a CEO or CFO change, or results is found in them.
 */
export const FOREIGN = {
  form: /^6-K/,
  results: /\b(?:first|second|third|fourth|[1-4]Q|Q[1-4]|H[12]|half|interim|annual|full[- ]year|fiscal|quarter\w*|(?:three|six|nine|twelve) months)\b.{0,90}\b(?:results|financial statements|earnings)\b|\b(?:results|financial statements|earnings)\b.{0,60}\b(?:quarter|half|(?:three|six|nine|twelve) months|fiscal|full year)\b/i,
  notResults: /\b(?:to (?:report|announce|release|host|publish)|will (?:report|announce|release|host|be)|date of|conference call|annual (?:general )?meeting|results of (?:the )?(?:annual|extraordinary|general|agm|egm))\b/i,
  dropped: "Foreign issuer report: no phrase of the list, officer change or results in its text.",
};

/** When several rules of one strength match, the type further up is the event. Types not listed come between the two groups. */
export const FIRST_TYPES: readonly string[] = ["bankruptcy", "restatement", "change of control", "deal closed", "takeover or merger", "business bought or sold", "share offering", "private share sale", "drug setback", "drug news", "CEO or CFO change", "guidance change"];
export const LAST_TYPES: readonly string[] = ["buyback", "auditor change", "contract won", "material agreement", "price under $1 notice"];

/** Forms of `collect filings` that no rule covers, with the reason given for dropping them. */
export const OTHER_FORMS: readonly (readonly [RegExp, string])[] = [
  [/^(SC|SCHEDULE) 13D/, "Stake filing: not in the rules."],
  [/^(SC TO-T|SC 14D9)/, "Tender offer document: not in the rules."],
  [/^425$/, "Merger communication: not in the rules."],
  [/^(S|F)-3/, "Shelf registration: no shares are offered yet."],
  [/^(S|F)-1\/A$/, "Amended registration: the first one is the event."],
  [/^424B7$/, "Resale by holders: the company sells no new shares."],
];

/* ------------------------------------------------------------------ who is left out */

/** SEC industry codes (data/company-industry.json) of filers that are not operating companies. */
export const DROP_SIC: Readonly<Record<number, string>> = {
  6189: "Asset-backed trust.",
  6221: "Commodity or currency fund.",
  6726: "Fund.",
  6770: "Shell company (blank check).",
};

export const DROP_NAMES: readonly (readonly [RegExp, string])[] = [
  [/\bSPAC\b/i, "Shell company (blank check)."],
  [/\b(ETF|ETN|index fund|municipal|closed[- ]end|income fund|opportunit(?:y|ies) fund|credit fund|bitcoin trust|ether(?:eum)? trust|gold trust|silver trust)\b/i, "Fund."],
  [/\bfund(?:s)?\b(?!ing)|\bcommodity trust\b/i, "Fund."],
  [/\b(auto (?:receivables|owner|lease)|receivables|card (?:master )?|mortgage|loan) trust\b/i, "Asset-backed trust."],
];

/** SEC file numbers of investment companies and business development companies, on the 8-K cover. */
export const FUND_FILE_NUMBER = /\b81[14]-\d{5}\b/;

/** A shell not in the industry file yet: its text has both of `text`, and its name or cover shows it is the blank-check company itself. */
export const SHELL = {
  text: [/\btrust account\b/i, /\bbusiness combination\b/i],
  name: /\b(?:acquisition|merger|SPAC)\b|\b(?:corp(?:oration)?|co|company|capital|partners|holdings|growth)\.? (?:[IVX]+|\d)\b/i,
  cover: /\bunits?, each consisting of\b/i,
};

/* ------------------------------------------------------------------ numbers */

/** Market value in US$ billion: small below `mid`, large from `large` on. */
export const SIZE = { mid: 2, large: 10 };

export const PRICE = {
  /** The move starts at the close this many sessions before the filing's session. */
  sessionsBefore: 5,
  /** Normal move: the median absolute move over `sessionsBefore` sessions, over windows ending in the last `normalWindow` sessions up to that close. */
  normalWindow: 60,
  /** Fewer windows than this: no normal move, so null. */
  normalMin: 40,
};

/** Fresh needs a move smaller than this many normal moves. */
export const FRESH_MAX_MOVES = 1.5;
