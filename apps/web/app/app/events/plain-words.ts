import type { FiledEvent } from "./types";

type Told = Pick<FiledEvent, "type" | "form" | "items" | "evidence">;
/** A pattern on the quoted sentence and the title it proves; `$1` is a number copied from the sentence. */
type Sure = readonly [said: RegExp, title: string];
/** `plain` is true for every filing the rules give this type, also for a wrong one where that is possible. */
type Words = { plain: string | ((event: Told) => string); sure?: readonly Sure[]; /** Words that switch every pattern off. */ not?: RegExp; /** Found by a phrase, not by an item of the form: see CLAUSE. */ phrase?: true };

/** Before the words that count, these make a sentence a condition, a risk or old news. "May" is a month, "may" is not. */
const HEDGE = /\b(?:if|If|unless|Unless|could|would|may|might|should|expects?|assurance|not|[Pp]reviously|(?:[Ff]ollowing|[Aa]fter|[Ss]ince|[Pp]rior to) (?:his|her|their))\b/;

/** A phrase in a contract's condition or in a list of risks is about nothing that happened, and the title does not name it. */
const CLAUSE = /^(?:If|In the event|Upon the occurrence|To the extent|Unless)\b|\bterminat\w+ (?:upon|if|prior to)\b|\bindemnif|\brisks? (?:that|and uncertaint|factors)|\bfactors that could\b/i;
const NEWS = "Shared company news";

const has = (item: string, yes: string, no: string) => (event: Told) => (event.items.includes(item) ? yes : no);

/* A person and a post: "appointed Kevin McDonnell as the Company's Executive Vice President and Chief Financial Officer". */
const RANK = String.raw`(?:(?:the|its|our|Company[’']s|new|next|permanent|President|Executive|Senior|Vice|Chairman|Finance|Treasurer|and)\b,? ?){0,8}`;
const POST = { CEO: String.raw`(?:Chief Executive Officer|CEO)\b`, CFO: String.raw`(?:Chief Financial Officer|CFO)\b` };
/** Not the chief of a subsidiary or of another company. */
const HERE = String.raw`(?!(?:,? \([^)]*\))?(?:,? and (?:[A-Z]\w+,? ?){1,4})? ?of (?!the (?:Company|Corporation|Board)\b|[^;]{2,90}\([^)]{0,60}(?:Company|Corporation)[”"’)]))`;
const NAMED = String.raw`\b(?:appointed|appointment of|elected|promoted) (?:(?!Officer|CEO|CFO|President)[^;]){2,70}? (?:as|to|to serve as|to the (?:role|position) of) `;
const WAS_NAMED = String.raw`\b(?:was|has been) appointed (?:as |to serve as )?`;
const LEAVES = String.raw`\b(?:resign(?:ed|ing|ation)?|retir(?:e|ed|ing|ement)|step(?:ped|ping)? down|depart(?:ure|ing)?|ceas(?:e|es|ed) serving) (?:from (?:(?:his|her|their|the) )?(?:positions?|roles?) )?(?:as|of) `;
const people = (post: "CEO" | "CFO"): Sure[] => [
  [new RegExp(`(?:${NAMED}|${WAS_NAMED})(?:the |its |our |Company[’']s )*(?:[Ii]nterim|[Aa]cting) ${RANK}${POST[post]}${HERE}`), `Named an interim ${post}`],
  [new RegExp(`(?:${NAMED}|${WAS_NAMED})${RANK}${POST[post]}${HERE}`), `Named a ${post}`],
  [new RegExp(`${LEAVES}${RANK}${POST[post]}${HERE}`), `Said its ${post} is leaving`],
];

const EXCHANGE = String.raw`\b(?:Nasdaq|NASDAQ|NYSE|New York Stock Exchange)\b`;
const GOT_NOTICE = "Got a notice from its stock exchange about its listing";
const MERGER = String.raw`(?:[Aa]greement and [Pp]lan of [Mm]erger|[Mm]erger [Aa]greement|[Bb]usiness [Cc]ombination [Aa]greement|[Aa]rrangement [Aa]greement)`;
const SPLIT = String.raw`(?:[Rr]everse (?:[Ss]tock |[Ss]hare )?[Ss]plit|[Ss]hare [Cc]onsolidation)`;
const BUYBACK = String.raw`(?:[Cc]ommon )?(?:(?:[Ss]hare|[Ss]tock) )?(?:[Rr]epurchase|[Bb]uyback) (?:[Pp]rogram|[Pp]lan|authorization)`;
const FUNDING = /\bentered into\b[^;]{0,200}\b(?:securities purchase|note purchase|subscription) agreements?\b/i;
/** What a company sells when it is not shares, and sellers that are not the company. */
const NOT_NEW_SHARES = /\b(?:subsidiary|termination|notes|bonds|debentures|resale|secondary|selling (?:stock|share|security|unit)?-?holders?)\b/i;

const WORDS: Record<string, Words> = {
  // Results, item 2.02 or a foreign issuer's report. The three after "earnings" are only on rows from the old database.
  "earnings": { plain: ({ items, evidence }) => (items.includes("2.02") || !evidence || /\b(?:results|statements|report\w*)\b/i.test(evidence) ? "Published financial results" : "Shared news about its earnings") },
  "early results": { plain: "Published early results" },
  "operating numbers": { plain: "Published operating numbers" },
  "other results filing": { plain: "Made a filing that mentions its results" },
  "company news": {
    plain: NEWS,
    sure: [
      [/\bdeclar(?:ed|ing|ation of)\b[^;]{0,90}\bdividend\b/, "Declared a dividend"],
      [/\b(?:[Ii]nvestor|[Cc]orporate|[Ss]lide) [Pp]resentation\b|\bpresentation materials\b/, "Shared a presentation for investors"],
    ],
  },

  // One item of Form 8-K each: the item itself makes the plain title true.
  "agreement terminated": {
    plain: "Reported the end of an important agreement",
    sure: [[/\bCompany\b[^;]{0,60}\b(?:terminated|repaid in full)\b[^;]{0,120}\b(?:[Cc]redit|[Ll]oan) [Aa]greement\b/, "Ended a loan agreement"]],
  },
  "bankruptcy": { plain: "Reported a bankruptcy or receivership" },
  "cyber incident": { plain: "Reported a cybersecurity incident" },
  "deal closed": {
    plain: "Closed a deal to buy, sell or merge a business or assets",
    sure: [
      [/\b(?:Company|it)\b[^;]{0,60}\bcompleted (?:the |its )?(?=(?:previously \w+ )?acquisition\b)/, "Completed an acquisition"],
      [/\b(?:Company|it)\b[^;]{0,60}\bcompleted (?:the |its )?(?=(?:previously \w+ )?sale\b)/, "Completed the sale of a business or assets"],
    ],
  },
  "debt accelerated": { plain: "Reported an event that can make a debt due early or larger" },
  "restructuring": { plain: "Reported a restructuring, closure or job cuts" },
  "impairment": { plain: "Reported a write-down in the value of assets" },
  "price under $1 notice": { plain: "Got a notice from its stock exchange about its share price" },
  "auditor change": { plain: "Reported a change of auditor" },
  "restatement": {
    plain: has("4.02", "Said some past financial statements cannot be relied on", "Said something it published earlier cannot be relied on"),
    sure: [[/^(?=.*\bfinancial statements\b)/, "Said some past financial statements cannot be relied on"]],
  },
  "change of control": { plain: "Reported a change, or an agreed change, in who controls it" },
  "CEO or CFO change": { plain: "Reported news about its directors or top officers", sure: [...people("CEO"), ...people("CFO")] },
  "late filing": { plain: ({ form }) => (form.startsWith("NT 10-K") ? "Said it cannot file its annual report on time" : form.startsWith("NT 10-Q") ? "Said it cannot file its quarterly report on time" : "Said it cannot file a report on time") },

  // Agreements, item 1.01, and shares sold without an offering, item 3.02.
  "material agreement": {
    plain: "Signed or changed an important agreement",
    sure: [
      [/\bentered into\b[^;]{0,150}\b(?:[Cc]redit|[Ll]oan|[Cc]redit and [Ss]ecurity) [Aa]greement\b/, "Signed or changed a loan agreement"],
      [/\bentered into\b[^;]{0,120}\b(?:[Aa]mendment|[Aa]mended and [Rr]estated)\b/, "Changed an important agreement"],
      [/\bentered into (?:an? |two |that certain )/, "Signed an important agreement"],
    ],
  },
  "business bought or sold": {
    plain: "Signed or changed a purchase or sale agreement",
    sure: [
      [/\bentered into (?:an? |the )?(?:\w+ ){0,3}[Aa]mendment\b/, "Changed a purchase or sale agreement"],
      [/\bCompany\b[^;]{0,60}\bagreed to sell\b/, "Agreed to sell a business or assets"],
      [/\bCompany\b[^;]{0,60}\bagreed to (?:acquire|purchase)\b/, "Agreed to buy a business or assets"],
    ],
    not: /\b(?:notes|common stock)\b/i,
  },
  "private share sale": {
    // Without items 1.01 and 3.02 a phrase found it, which can stand in a filing about something else.
    plain: ({ items, evidence }) =>
      items.includes("3.02") ? "Reported a private sale or issue of its securities" : items.includes("1.01") || (evidence && FUNDING.test(evidence)) ? "Signed or changed a funding agreement" : "Mentioned a private sale of shares or other securities",
    sure: [
      [/\bCompany (?:has )?agreed to (?:issue and sell|sell and issue|sell)\b[^;]{0,200}\bconvertible (?:\w+ )?(?:notes?|debentures?)\b/, "Agreed to sell convertible debt to investors"],
      [/\bCompany (?:has )?agreed to (?:issue and sell|sell and issue|sell)\b(?:(?!\bnotes?\b)[^;]){0,200}\b(?:shares|warrants)\b/i, "Agreed to sell shares or warrants to investors"],
      [/\bCompany issued (?:an aggregate of )?[\d,]+ (?:\w+ ){0,3}shares\b/, "Issued new shares outside a public offering"],
    ],
  },

  // Found by a phrase in items 7.01 and 8.01 or in a foreign issuer's report. A phrase can stand in a filing about something
  // else, so the plain title says no more than that the filing mentions it.
  "listing notice": {
    phrase: true,
    plain: has("3.01", "Reported news about its stock exchange listing", "Mentioned a stock exchange listing or delisting"),
    sure: [
      [/\b(?:received|receipt of)\b[^;]{0,200}?\b(?:[Nn]otice|[Nn]otification|[Ll]etter)\b(?:(?!\b(?:once|until|when|upon|before)\b)[^;]){0,300}?\bregained compliance\b/, "Said it meets a stock exchange listing rule again"],
      [new RegExp(String.raw`\b(?:received|receipt of)\b[^;]{0,120}?\b(?:[Nn]otices?|[Nn]otification|[Ll]etter|[Dd]etermination)\b[^;]{0,200}?${EXCHANGE}`), GOT_NOTICE],
      [new RegExp(String.raw`\bCompany\b[^;]{0,60}\bwas notified by\b[^;]{0,80}?${EXCHANGE}`), GOT_NOTICE],
      [/\b(?:intends to voluntarily|[Ii]ntent to|[Dd]irectors approved the) (?:withdraw|[Dd]elist)/, "Plans to end one of its stock exchange listings"],
    ],
  },
  "takeover or merger": {
    phrase: true,
    plain: "Mentioned a takeover, merger or other deal",
    sure: [
      [new RegExp(String.raw`\bentered into (?:an? |the )?(?:\w+ ){0,2}[Aa]mendment\b[^;]{0,40}\b${MERGER}`), "Changed a merger or takeover agreement"],
      [new RegExp(String.raw`\b(?:entered into|execution of) (?:an? )?(?:definitive )?${MERGER}`), "Signed a merger or takeover agreement"],
      [/\b(?:received|receipt of) (?:an? )?(?:[\w,]+ ){0,3}(?:non-binding|unsolicited)[^;]{0,60}\b(?:proposal|offer)\b/, "Got a proposal for a takeover or other deal"],
      [/\b[Aa]nnounc(?:es|ed|ing) (?:the |an? )?(?:[Pp]roposed )?[Aa]cquisition of (?!(?:\w+ )?(?:[Ss]hares|[Tt]reasury|right-of-use)\b)/, "Announced a takeover or an acquisition"],
      [/\btender offer\b[^;]{0,40}\bto purchase\b[^;]{0,60}\bof its\b/, "Announced an offer to buy back some of its own shares"],
      [/\b[Aa]cquisition of [Ss]hares by\b/, "Shared news about a purchase of its shares"],
      [/\b(?:it|Company|Company[”"]\)) (?:has |had )?(?:entered into|signed) (?:a )?definitive agreements? to acquire\b/, "Agreed to buy a business or assets"],
      [/\b(?:it|Company|Company[”"]\)) (?:has |had )?(?:entered into|signed) (?:a )?definitive agreements? to sell\b|\bCompany (?:has )?agreed to sell its\b/, "Agreed to sell a business or assets"],
    ],
  },
  "share offering": {
    phrase: true,
    plain: ({ form }) => (/^(?:424B|[SF]-1)/.test(form) ? "Filed a prospectus for its shares" : "Mentioned an offering of shares or other securities"),
    sure: [
      [/\b(?:entered into|signed) (?:an? )?(?:[Uu]nderwriting|[Ss]ecurities [Pp]urchase|[Pp]lacement [Aa]gency) [Aa]greements?\b/, "Signed an agreement to sell new shares"],
      [/\b(?:[Aa]nnounc\w+|[Pp]ric(?:ed|ing))\b[^;]{0,60}\b(?:[Pp]ublic [Oo]ffering|[Rr]egistered [Dd]irect [Oo]ffering|[Pp]rivate [Pp]lacement)\b/, "Announced a sale of new shares"],
    ],
    not: NOT_NEW_SHARES,
  },
  "reverse split": {
    phrase: true,
    plain: "Mentioned a reverse split",
    sure: [
      [new RegExp(String.raw`\b[Aa]nnounc(?:es|ed|ing) (?:an? |its |the )?(1-for-\d+) ${SPLIT}\b`), "Announced a $1 reverse split"],
      [new RegExp(String.raw`\b[Aa]nnounc(?:es|ed|ing) (?:an? |its |the )?${SPLIT}\b`), "Announced a reverse split"],
      [/\b(?:[Gg]eneral|[Ss]pecial|[Aa]nnual) [Mm]eeting\b|\b(?:ordinary|special) resolution\b|\bsubject to shareholder approval\b|\bConsolidation Proposal\b/, "Put a reverse split to a shareholder vote"],
    ],
  },
  "buyback": {
    phrase: true,
    plain: "Mentioned a share buyback",
    sure: [
      [new RegExp(String.raw`\b(?:approved|authorized)\b[^;]{0,40}\bincrease\b[^;]{0,80}\b${BUYBACK}`), "Raised its share buyback"],
      [new RegExp(String.raw`\b(?:approved|authorized)\b[^;]{0,40}\bextension\b[^;]{0,80}\b${BUYBACK}`), "Extended its share buyback"],
      [new RegExp(String.raw`\b(?:[Aa]uthorizes|[Aa]nnounces|authorized|approved)\b (?:a )?(?:[Nn]ew )?(\$[\d.]+ (?:[Mm]illion|[Bb]illion)) ${BUYBACK}`), "Announced a share buyback of up to $1"],
      [new RegExp(String.raw`\b(?:(?:approved|authorized|adopted) a|[Aa]nnounces) (?:[Nn]ew )?${BUYBACK}`), "Announced a share buyback"],
      [/\bauthorized the repurchase of up to\b/, "Announced a share buyback"],
    ],
    not: /\b(?:superseded|preferred|credit securities)\b/i,
  },
  "drug news": {
    phrase: true,
    plain: "Shared news about a drug, test or medical device",
    sure: [
      [/\b(?:FDA|Food and Drug Administration)\b[”")]*[^;]{0,20} approved\b|\b[Aa]nnounc(?:es|ing) FDA [Aa]pproval\b/, "Reported an FDA approval"],
      [/\b(?:FDA|Food and Drug Administration)\b[”")]*[^;]{0,20} cleared\b[^;]{0,60}\b(?:investigational new drug|IND)\b/, "Reported FDA clearance to start a trial"],
      [/\b(?:[Aa]nnounc(?:es|ing)|today announced|Company[”")]* announced)\b[^;]{0,60}\b(?:[Tt]opline|[Tt]op-line|[Pp]ositive|[Uu]pdated|[Ii]nterim|[Nn]ew)\b[^;]{0,40}\b(?:[Rr]esults|[Dd]ata)\b(?! (?:[Ss]afety|[Mm]onitoring))(?![^;]*\b[Ee]xpected\b)/, "Shared study results"],
    ],
    // "In late August, the FDA approved": old news.
    not: /^In (?:early |late )?[A-Z]/,
  },
  "drug setback": {
    phrase: true,
    plain: "Shared news about a drug or a study",
    sure: [
      [/\b(?:trial|study)\b[^;]{0,120}(?=\bdid not (?:meet|achieve) (?:its |the )?(?:co-)?primary\b)/, "Said a study missed its main goal"],
      [/\bissued a [Cc]omplete [Rr]esponse [Ll]etter\b/, "Said the FDA did not approve a drug"],
      [/\bCompany\b[^;]{0,40}\bdecided to discontinue\b[^;]{0,60}\b(?:trial|study|development)\b/, "Said it is stopping a study or a drug"],
    ],
  },
  "guidance change": {
    phrase: true,
    plain: "Shared early numbers or news about its outlook",
    sure: [
      [/\b[Rr]esults of (?:[\w-]+ ){0,4}[Oo]ffering\b/, "Shared the results of an offering"],
      [/\brating outlook\b/, "Shared news about its credit rating"],
      [/\b[Rr]ais(?:es|ed|ing)\b[^;]{0,50}\b(?:[Gg]uidance|[Oo]utlook|[Ff]orecast)\b/, "Raised its forecast"],
      [/\b(?:[Ll]ower(?:s|ed)|[Cc]uts?|[Rr]educ(?:es|ed)) (?:its )?(?:[\w-]+ ){0,4}(?:[Gg]uidance|[Oo]utlook|[Ff]orecast)\b/, "Lowered its forecast"],
      [/\b[Ww]ithdr(?:aws|ew|awing) (?:its )?(?:[\w-]+ ){0,3}(?:[Gg]uidance|[Oo]utlook|[Ff]orecast)\b/, "Withdrew its earlier guidance"],
      [/\b(?:[Aa]nnounc\w+|[Rr]eport(?:s|ed))\b[^;]{0,40}\b[Pp]reliminary\b[^;]{0,60}\b(?:[Rr]esults|[Rr]evenue|[Ss]ales)\b/, "Published early results"],
    ],
    not: /\b(?:costs?|expenses?|capital expenditures?)\b/i,
  },
  "debt in default": { phrase: true, plain: "Mentioned broken debt or contract terms" },
  "strategic review": { phrase: true, plain: "Mentioned a review of its strategic options" },
  "permit": { phrase: true, plain: "Shared news about a project permit" },
  "contract won": { phrase: true, plain: "Announced a contract or an order" },
  "drill results": { phrase: true, plain: "Shared news about drilling", sure: [[/\b(?:intersect(?:s|ed)|[Ii]ntercepts?|[Aa]ssays?|ASSAYS?|(?:[Dd]rill|DRILL) (?:[Rr]esults|RESULTS))\b/, "Published drill results"]] },
  "dividend change": {
    phrase: true,
    plain: "Mentioned a dividend",
    sure: [
      [/\bdeclared a special (?:cash )?dividend\b/, "Declared a special dividend"],
      [/\bsuspended (?:its|the) (?:(?:quarterly|regular|common|cash) ){0,3}dividend\b/, "Suspended its dividend"],
    ],
    not: /\bpreferred\b/i,
  },
  "investigation": { phrase: true, plain: "Mentioned an investigation, a subpoena or a critical report" },
};

/** On a prospectus "we are offering" is the company itself. A registration (S-1, F-1) comes before the sale. */
const offers = ({ form, evidence }: Told): string | null =>
  evidence && /^(?:424B|[SF]-1)/.test(form) && !NOT_NEW_SHARES.test(evidence) && /\b(?:we are|is) (?:hereby )?(?:offering|selling)\b/i.test(evidence) ? (form.startsWith("424B") ? "Is offering new shares" : "Filed to sell new shares") : null;

/** What happened, in a few plain English words that are true for every filing of the type. */
export function titleOf(event: Pick<FiledEvent, "type" | "form" | "items" | "evidence">): string {
  const words = Object.hasOwn(WORDS, event.type) ? WORDS[event.type] : null;
  if (!words) return event.type.charAt(0).toUpperCase() + event.type.slice(1);
  const text = event.evidence?.replace(/\s+/g, " ") ?? "";
  if (event.type === "share offering") {
    const title = offers(event);
    if (title) return title;
  }
  if (!words.not?.test(text))
    for (const [said, title] of words.sure ?? []) {
      const m = said.exec(text);
      if (m && !HEDGE.test(text.slice(0, m.index + m[0].length))) return title.replace("$1", () => m[1].toLowerCase());
    }
  if (words.phrase && !event.items.includes("3.01") && CLAUSE.test(text)) return NEWS;
  return typeof words.plain === "string" ? words.plain : words.plain(event);
}
