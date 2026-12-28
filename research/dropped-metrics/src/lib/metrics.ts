/** Operating metrics in one release: which rows and bullets are metrics, and how a metric's name is normalized. Pure. */
import type { Block, Parsed, Row } from "./html.ts";

/** Names that are operating metrics wherever they stand. */
export const STRONG: RegExp[] = [
  /\bbacklog\b/, /\bbook(ing)?s?[- ]to[- ]bill\b/, /\bbookings\b/, /\bretention\b/, /\bchurn\b/, /\brenewal rates?\b/, /\battrition rate\b/,
  /\b(same|comparable|comp|like)[- ](store|restaurant|property|facility|center|centre|community|hotel|clinic|club|school|site|shop|location|unit|sales|club|salon|studio|park|hospital|practice|branch|campus|system[- ]?wide|guest|admission|revpar|for[- ]like)/,
  /\bcomparable\b.*\b(sales|traffic|transactions|admissions|bookings|growth)\b/,
  /\brevpar\b/, /\baverage (daily|room) rate\b/, /\badr\b/, /\boccupancy\b/, /\butili[sz]ation\b/,
  /\b(arpu|arpc|arpa|arr|acv|gmv|gms|gtv|tpv|mau|maus|dau|daus|aum)\b/, /\bannuali[sz]ed? (recurring|contract|subscription|run)/, /\bannual (recurring|contract|subscription) (revenue|value)\b/,
  /\bgross (merchandise|booking|transaction|payment|order|written)\w* ?(value|volume|sales)?\b/, /\b(payment|transaction|processing|origination|loan) volume\b/, /\boriginations\b/,
  /\baverage (revenue|sales|selling|order|price|check|ticket|unit|rent|monthly|weekly|realized|net|length|contract|transaction|customer|number|basket|annual|unit)\b/,
  /\b(revenue|sales|visits?|admissions?|rent|gross profit|consumption|spend|price) per (user|customer|client|subscriber|member|visit|patient|admission|unit|room|store|day|barrel|boe|ounce|ton|truck|load|tractor|mile|square|occupied|home|employee|discharge|shipment|hundredweight|pound|gallon|watt|order|cow|advisor|active|average|available|adjusted)/,
  /\bper (barrel|bbl|boe|mcfe?|ounce|oz|ton|tonne|pound|gallon|mmbtu|watt|patient day|occupied)\b/,
  /\b(net|new|organic|total) (new )?orders\b/, /\border (intake|book|growth|volume)\b/, /\bcancell?ation rate\b/, /\borders received\b/,
  /\b(active|paying|paid|total|net|new|average|ending|number of|enterprise|core|billable|registered) (\w+ ){0,3}(customers?|clients?|subscribers?|users?|members?|accounts|buyers|sellers|merchants|patients|consultants|advisors|agents|students|borrowers|households|homes)\b/,
  /\b(customers?|clients?|subscribers?|users?|members?|buyers|patients|students|merchants) (count|additions?|adds|at (the )?(end|beginning)|end of|served|with )/,
  /\b(number|count) of (\w+ ){0,3}(stores?|restaurants?|locations?|centers?|clinics?|clubs?|schools?|branches|hotels?|rooms?|hospitals?|communities|properties|sites|employees|facilities|franchis\w+|homes|units|vehicles|aircraft|wells|rigs|trucks|tractors|trailers|days|transactions|visits|shipments|installations|systems|orders)\b/,
  /\b(stores?|restaurants?|locations?|centers?|clinics?|clubs?|communities|rooms?|units|homes|wells|shops|branches|hospitals?) (\w+ )?(open|opened|closed|count|in operation|at (the )?(end|beginning)|end of|operated|delivered|sold|shipped|produced|drilled|completed|started|added)\b/,
  /\bhomes? (closed|delivered|started|sold|in backlog)\b/, /\bcontrolled lots\b|\blots (owned|controlled|under)\b/, /\bactive (selling )?communities\b/, /\babsorption\b/,
  /\bsystem[- ]?wide sales\b/, /\bheadcount\b/, /\b(full[- ]time|total|number of) employees\b/,
  /\b(sales|production|average daily|shipment|unit|shipping|delivery|case|throughput|inlet|gathering|processing|crude|freight|patient|test|call|transportation|total) volumes?\b/, /\bvolumes? (sold|shipped|growth|of|per|\()/, /\bthroughput\b/, /\bshipments\b/,
  /\b(tons|tonnes|ounces|barrels|gallons|pounds|megawatts?|mw|mwh|gwh|boe\/?d?|mboe\/?d?|mbbls?\/?d?|mmcfe?\/?d?|bcfe?|mbpd|bpd|mmbtu|dekatherms|kwh|cases|kilowatt)\b.*\b(sold|produced|shipped|mined|milled|processed|per day|delivered|installed|deployed|production)\b/,
  /\b(production|sales|sold|produced|shipped|installed|deployed|delivered)\b.*\b(tons|tonnes|ounces|oz|barrels|gallons|pounds|mw|mwh|gwh|boe\/?d?|mboe\/?d?|mbbls?\/?d?|mmcfe?\/?d?|bcfe?|kwh|cases|units)\b/,
  /\b(daily|gold|silver|oil|gas|ngl|copper|lead|zinc|coal|total|net|average|equivalent) production\b(?!.*\b(tax|cost|expense))/,
  /\bpatient (days|visits|admissions|encounters)\b/, /\badmissions\b/, /\baverage daily census\b/, /\bcensus\b/, /\bprocedures? (performed|volume)/, /\bcase (volume|growth)\b/, /\baverage length of (stay|haul)\b/,
  /\b(available seat|revenue passenger|cargo ton) miles\b/, /\bload factor\b/, /\bblock hours\b/, /\btotal miles\b/, /\bdeadhead\b/, /\bempty miles\b/, /\brevenue ton/, /\b(rig|operating|drilling|vessel|spot|fleet) days\b/, /\b(day ?rate|dayrates?)\b/, /\bfleet (size|count)\b/,
  /\benrollments?\b/, /\bstudents\b/, /\bsquare (feet|footage)\b/, /\b(percent|%|percentage) (leased|occupied)\b/, /\bleased (percentage|rate)\b/, /\bleas(e|ing) spreads?\b/, /\b(guest|customer|store|foot) traffic\b/, /\btraffic\b/, /\btransactions? (count|growth|processed)\b/,
  /\b(policies|insurance|premiums?|risk|contracts) in[- ]force\b/, /\bcombined ratio\b/, /\bassets under (management|administration|advisement|custody)\b/, /\bnet (client )?(in)?flows\b/, /\bcapacity (factor|utilization)\b/, /\binstalled (base|capacity)\b/, /\bpipeline\b.*\b(mw|megawatts|value)\b/, /\bremaining performance obligations?\b/, /\brpo\b/, /\bdownloads\b/, /\bdigital (sales|orders|penetration|mix)\b/, /\bsell[- ]through\b/, /\bnet promoter\b/, /\binventory turn/, /\bdays (sales|on hand|to)\b/,
  /\b(nights|rooms|seats|tests|scans|kits|vehicles|cars|boats|rvs|trailers|tractors|trucks|engines|aircraft|systems|homes|tickets) (booked|sold|delivered|shipped|rented|stayed|performed|reported|installed|placed|used|acquired)\b/,
];
/** Counts that are metrics only outside the financial statements. */
export const WEAK = /\b(customers|clients|subscribers|subscriptions|users|members|merchants|patients|visits|stores|restaurants|locations|clinics|clubs|communities|hotels|rooms|beds|branches|facilities|franchised|company-owned|company-operated|employees|associates|agents|advisors|drivers|tractors|trucks|trailers|vehicles|aircraft|rigs|wells|homes|lots|lines of service|connections|devices|transactions|orders|volumes?|production|passengers|guests|transporters|attendance|deliveries|closings|ounces|tons|gallons|barrels|openings|closures|students|megawatts|meters|households|episodes|procedures|installations)\b/;

/** A counting word next to a weak name, or a heading that announces counts. */
export const COUNTING = /\b(number|count|counts|total|ending|end of|beginning of|at (the )?(end|beginning)|opened|closed|openings|closings|closures|average|active|net new|new|acquired|operated|owned|franchised|sold|delivered|installed|served|completed|per day|daily|operating (data|statistics|metrics|information|measures)|key (metrics|performance|operating|business)|statistic\w*|metrics|volume information|activity)\b/;
/** Rates that are shown in percent; the same words with dollar amounts are expense lines. */
const PERCENT_NAME = /\b(occupancy|retention|utili[sz]ation|churn|attrition)\b/;

/** Accounting lines and look-alikes. */
export const EXCLUDE: RegExp[] = [
  /\b(receivables?|payables?|accrued|deferred|prepaid|allowance|provision|depreciation|amorti[sz]\w*|impairment|goodwill|intangible|liabilit\w+|equity|dividends?|distributions?|interest|tax(es)?|borrowings?|debt|notes|cash|proceeds|repayments?|purchases? of|acquisitions? of|investments?|securities|gain|loss(es)?|expenses?|costs?|income|earnings|ebitda\w*|ebit|noncontrolling|non-controlling|per (diluted |basic |common )?(share|unit|limited)|shares?|stock|warrants?|severance|restructuring|litigation|lease liabilit\w+|right-of-use|compensation|adjustments?|reconcil\w+|reserve for|derivatives?|hedg\w+|currency|gross margin|operating margin|profit margin|fair value|credit loss\w*|refund\w*|warranty|discontinued|capex|capital (expenditures?|spending)|pdps?|fees|charges|payroll|wages|salaries|benefits|supplies|financing|exclusions?|divided|items|inventor(?:y|ies)|book value|tangible|deposits)\b/,
  /\b(restricted|common|preferred|partnership|deferred|performance|share|stock) units?\b/, /\bunit ?holders?\b/, /\bunits outstanding\b/, /\bweighted[- ]average\b/, /\bbusiness units?\b/, /\breporting units?\b/,
  /\bcustomer (relationships?|acquisition|advances|support|service|deposits|experience|success|lists?|incentives?)\b/, /\b(credit|loan|mortgage|revolving|warehouse|repurchase|term) (facilit|agreement)/, /\b(llc|inc|corp|l\.?p|ltd|n\.?a)\b\.?$/, /\bguidance\b|\boutlook\b|\bforecast\b/, /\bmembers'\b/, /\bindustry\b/,
];
/** Accounting words allowed next to a strong metric ("Backlog, net of ..." is fine; "Combined ratio" too). */
const RATE_OK = /\b(per (barrel|boe|ounce|ton|unit sold|patient day|gallon|pound|mcfe?|bbl)|cost per|cash cost|aisc|all-in sustaining|combined ratio|loss ratio)\b/;

const STATEMENT = [/\bnet (income|loss|earnings)\b/i, /\btotal assets\b/i, /\btotal liabilities\b/i, /\bincome tax/i, /\bnet cash (provided|used)/i, /\boperating (income|expenses|loss)\b/i, /\bcost of (sales|revenue|goods)/i, /\binterest expense\b/i, /\bdepreciation\b/i];
export const isStatement = (labels: string[]): boolean => STATEMENT.filter((r) => labels.some((l) => r.test(l))).length >= 2;

const clean = (s: string) =>
  s.replace(/\("?[A-Z][A-Za-z]{0,2}[A-Z]{1,4}s?"?\)/g, " ").toLowerCase().replace(/\((?:\d{1,2}|[a-z]|[ivx]+)\)/g, " ").replace(/\((in|unaudited|dollars|000|\$)[^)]*\)/g, " ").replace(/\*+|†|‡|\^/g, " ").replace(/\s+/g, " ").trim();

const SYN: [RegExp, string][] = [
  [/\bmature\b/g, "comparable"], [/\baverage (selling|sales|sale) prices?\b/g, "average price"],
  [/\blike[- ]for[- ]like\b/g, "comparable"], [/\bcomp(s)?\b/g, "comparable"], [/\bsame[- ](?=\w)/g, "comparable "],
  [/\bannuali?[sz]?e?d? recurring revenues?\b/g, "arr"], [/\bgross merchandise (value|volume|sales)\b/g, "gmv"], [/\bremaining performance obligations?\b/g, "rpo"],
  [/\baverage revenue per (user|unit)\b/g, "arpu"], [/\baverage daily (room )?rate\b|\baverage room rate\b/g, "adr"], [/\brevenue per available room\b/g, "revpar"],
  [/\bbook[- ]to[- ]bill\b/g, "booktobill"], [/\bassets under management\b/g, "aum"], [/\bmonthly active users?\b/g, "mau"], [/\bdaily active users?\b/g, "dau"],
  [/\bclients?\b/g, "customer"], [/\bavg\b\.?/g, "average"], [/\bpct\b|%|\bpercentage\b|\bpercent\b/g, " "], [/\bsystem[- ]?wide\b/g, "systemwide"], [/\bsq\.? ?ft\b\.?|\bsquare footage\b/g, "square feet"],
  [/\bhomes? (closed|delivered|closings?|deliveries|settled|settlements)\b/g, "home delivery"], [/\bbookings?\b/g, "order"], [/\b(produced|producing|productions?)\b/g, "production"], [/\b(sold|sales?)\b/g, "sale"], [/\b(shipped|shipments?)\b/g, "shipment"],
  [/\b(delivered|deliveries|delivery)\b/g, "delivery"], [/\b(occupied|occupancy)\b/g, "occupancy"], [/\b(originated|originations?)\b/g, "origination"], [/\bheadcount\b/g, "employee"], [/\b(utilized|utili[sz]ation)\b/g, "utilization"], [/\b(processed|processing)\b/g, "process"], [/\b(locations?|shops?)\b/g, "store"],
  [/\btonnes?\b/g, "ton"], [/\bbarrels? of oil equivalent\b/g, "boe"], [/\bnatural gas liquids\b/g, "ngl"], [/\bbarrels?\b|\bbbls?\b/g, "bbl"], [/\bounces?\b/g, "oz"], [/\bday ?rates?\b/g, "dayrate"], [/\bnatural gas\b/g, "gas"],
];
const STOP = new Set(("a an the of for in on at to by and or from with our we its as is are was were be been this that these those total number end ending ended period periods quarter quarters year years month months three six nine twelve first second third fourth fiscal january february march april may june july august september october november december vs versus compared approximately over during per count beginning date current prior previous change increase decrease growth increased decreased grew up down rate rates thousands millions billions thousand million billion usd dollars dollar amount amounts reported unaudited actual results data including excluding include excludes not all other each only which such than more less under between within basis points point bps net ytd qtd lbs mm unit measure metric metrics key operating statistics information s t e g i ii iii iv q fy").split(" "));
const stem = (w: string) => (w.length > 4 && w.endsWith("ies") ? w.slice(0, -3) + "y" : w.length > 4 && /(sses|shes|ches|xes)$/.test(w) ? w.slice(0, -2) : w.length > 3 && w.endsWith("s") && !w.endsWith("ss") && !w.endsWith("us") ? w.slice(0, -1) : w);

/** Content words of a name, normalized. */
export function tokens(s: string): string[] {
  let t = clean(s);
  for (const [re, to] of SYN) t = t.replace(re, ` ${to} `);
  const out = t.split(/[^a-z0-9$]+/).filter((w) => w && !STOP.has(w) && !/^\$?\d+$/.test(w) && w !== "$").map(stem);
  // "net", "rate" and "average" alone say little, but keep "net" next to retention and orders apart from gross.
  return [...new Set(out)];
}

export type Metric = { key: string[]; name: string; values: number[]; kind: "row" | "bullet"; via: "label" | "section"; row?: Row };

const isMetricName = (s: string, statement: boolean, around = ""): boolean => {
  const t = clean(s);
  if (!/[a-z]{3}/.test(t) || t.length > 140) return false;
  if (EXCLUDE.some((r) => r.test(t)) && !RATE_OK.test(t)) return false;
  if (STRONG.some((r) => r.test(t))) return true;
  return !statement && WEAK.test(t) && (COUNTING.test(t) || COUNTING.test(clean(around)));
};
const GAAP_SECTION = /\b(revenues?|net sales|expenses?|costs?|assets|liabilities|cash flows?|income|earnings|equity|ebitda|gross profit|margin)\b/i;

/** Phrases that name a metric inside a sentence. */
const IN_TEXT: RegExp[] = [
  /\b(?:(?:total|net|gross|trailing|twelve[- ]month|dollar[- ]based|based|expansion|revenue|dollar|customer|client|subscription|member|patient|logo|funded|firm|order|contract|adjusted|annualized|company-wide|consolidated|record|new|core) )*(?:backlog|book-to-bill(?: ratio)?|bookings|retention(?: rate)?|churn|annual(?:ized)? recurring revenue|arr|remaining performance obligations?|rpo|gross merchandise (?:value|volume|sales)|gmv|originations|assets under management|system-?wide sales|revpar|occupancy|average daily rate|arpu|utilization(?: rate)?)\b/gi,
  /\b(?:(?:u\.?s\.?|domestic|international|company-owned|company-operated|franchised?|systemwide|total|consolidated|north america[n]?|global|brand) )*(?:same|comparable)[- ](?:store|restaurant|property|facility|center|club|shop|location|unit|clinic|hotel|community|salon|studio|hospital|brand|bakery-cafe)?(?: (?:sales|revenue|noi|traffic|net sales|visits|admissions|growth))+\b/gi,
  /\b(?:(?:active|paying|paid|total|enterprise|core|monthly|daily|average|registered|net new|new|dtc|streaming|broadband|video|wireless) )+(?:customers?|clients?|subscribers?|users?|members?|buyers|merchants|patients|students|consultants|advisors|agents|accounts)\b/gi,
  /\baverage (?:selling price|order value|check|ticket|unit volumes?|revenue per \w+|daily production|daily volume|daily census|length of stay|length of haul)\b/gi,
  /\b(?:units|homes|vehicles|systems|orders|tons|ounces|gallons|cases|tests|nights) (?:sold|shipped|delivered|closed|booked|produced|performed|installed)\b/gi,
];

/** Numbers that belong to a phrase: up to 90 characters after it or 40 before, without dates. */
export function numbersNear(t: string, from: number, to: number): number[] {
  const masked = t.replace(/\b(january|february|march|april|may|june|july|august|september|october|november|december)\.? \d{1,2}(, \d{4})?\b/gi, (x) => "_".repeat(x.length)).replace(/\b(fiscal |fy ?)?20[12]\d\b(?![,.]?\d)/gi, (x) => "_".repeat(x.length)).replace(/\b(\d{1,2}[- ](weeks?|months?|days?)|(q[1-4]|\d(st|nd|rd|th)))\b/gi, (x) => "_".repeat(x.length));
  const read = (s: string) => [...s.matchAll(/(?<![\w.])\$?(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?/g)].map((x) => Number(x[0].replace(/[$,]/g, "")));
  const after = read(masked.slice(to, to + 90));
  return after.length ? after : read(masked.slice(Math.max(0, from - 40), from));
}

export function metricsOf(p: Parsed): Metric[] {
  const out: Metric[] = [];
  const statement = p.tables.map((t) => isStatement(t.labels));
  const seen = new Set<string>();
  const add = (m: Metric) => {
    if (!m.key.length) return;
    const k = [...m.key].sort().join(" ");
    if (seen.has(k)) return;
    seen.add(k);
    out.push(m);
  };
  for (const b of p.blocks) {
    if (b.kind === "row") {
      const st = statement[b.table]!;
      // Occupancy, retention and the like are metrics as percentages, expenses as amounts.
      if (PERCENT_NAME.test(clean(b.label)) && !b.cells.some((c) => c.includes("%")) && !/%|percent|rate|ratio/i.test(`${b.label} ${b.section}`) && (b.dollar || b.nums.some((n) => Math.abs(n) > 150))) continue;
      if (isMetricName(b.label, st, b.section) && !(b.dollar && !STRONG.some((r) => r.test(clean(b.label)))) && !(GAAP_SECTION.test(b.section) && !STRONG.some((r) => r.test(clean(b.label))))) add({ key: tokens(b.label), name: b.label, values: b.nums, kind: "row", via: "label", row: b });
      else if (b.section && b.label.length < 60 && isMetricName(b.section, st) && STRONG.some((r) => r.test(clean(b.section))) && !EXCLUDE.some((r) => r.test(clean(b.label)))) add({ key: tokens(b.section), name: `${b.section} | ${b.label}`, values: b.nums, kind: "row", via: "section", row: b });
    } else if (b.bullet && /\d/.test(b.text) && b.text.length < 700) {
      for (const re of IN_TEXT) for (const m of b.text.matchAll(re)) {
        const nums = numbersNear(b.text, m.index, m.index + m[0].length);
        if (nums.length) add({ key: tokens(m[0]), name: m[0], values: nums, kind: "bullet", via: "label" });
      }
    }
  }
  return out;
}
export const blockText = (b: Block): string => (b.kind === "row" ? `${b.section} ${b.label}` : b.text);
