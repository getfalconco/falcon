/**
 * News processing: the companies related to a story's primary, from three
 * sources, each labelled by where it came from. Nothing here invents a
 * relationship: every entry is a filing link, a shared SEC industry code, or
 * a line of the small curated map below (labelled as Falcon's, not as data).
 *
 *   graph        Falcon's point-in-time filing graph (links.ts linksAsOf):
 *                customer, supplier, competitor and partner links stated in
 *                annual reports, known on the story's date, ticker-audited.
 *   peer         "peer (same industry)": companies with the primary's SEC SIC
 *                code, then (when that gives too few) the same industry
 *                group (INDUSTRY_GROUPS, a few SIC codes GICS puts in one
 *                industry), ranked by market cap, at least $2B or a tenth of
 *                the primary's (packages/engine/data/company-industry.json).
 *   value_chain  "Falcon's curated value-chain map" (VALUE_CHAIN below): a
 *                handful of well-known supply chains (storage systems buy
 *                memory and drives; fabless chips are made by foundries; EV
 *                makers buy lithium and batteries). Small and conservative.
 *
 * Companies the story's text names stay "candidate links" in run.ts.
 *
 * Link hygiene (packages/engine/src/news/issuer.ts, with `issuer` given):
 * another security of the primary's own issuer (a share class, an ADR) is
 * never related to it; a parent or spin-off of the primary stays listed but
 * carries `corporateRelation` (and says so in `why`), so it is never read
 * as a business link or promoted.
 *
 * Ranking and cap (RELATED_CAP, 12 by default): up to 5 graph links (ranked
 * by tier, partners one step down, links inside the primary's industry
 * first, then supplier/customer before competitor, then links stated in
 * several reports), then up to 4 value-chain neighbours (round robin over the
 * theme's groups), then peers by market cap (at most 8), then leftover graph
 * links and value-chain neighbours until the cap. A company found by several
 * sources takes one slot and lists every source. The output is ordered
 * graph, peer, value chain.
 *
 * Measured history: every entry can be measured with links.ts
 * measureLinkHistory (`measurable`); no relation implies a sign (claims-v3),
 * each entry learns its own from the primary's past events. Peers and
 * value-chain entries have no first-stated date (`firstSeen` is ""), so all
 * of the primary's past events count; fewer than MIN_LINK_EVENTS stays
 * "unmeasured".
 *
 * Pure apart from the two data files it imports.
 */

import industryFile from "../../../../../packages/engine/data/company-industry.json";
import { issuerRelation, type IssuerInfo } from "../../../../../packages/engine/src/news/issuer.ts";
import { dotted, formerNameOf, linksAsOf, type PitEdge, type PrimaryLink } from "./links.ts";

export type RelatedSource = "graph" | "peer" | "value_chain";

export const SOURCE_LABEL: Record<RelatedSource, string> = {
  graph: "Falcon's point-in-time filing graph",
  peer: "peer (same industry)",
  value_chain: "Falcon's curated value-chain map",
};

export type RelatedCompany = PrimaryLink & {
  /** The strongest source that lists it (graph, then peer, then value chain). */
  source: RelatedSource;
  /** Every source that lists it. */
  sources: RelatedSource[];
  /** SOURCE_LABEL of `source`. */
  sourceLabel: string;
  /** One line per source: the filing link, the shared industry code, or the curated map's line. */
  why: string;
  /** A company renamed since 2024 ("Pure Storage" for P), else null. */
  formerName: string | null;
  /** USD billions (company-industry.json), or null. */
  marketCapUsdBn: number | null;
  /** links.ts measureLinkHistory applies: always true since claims-v3 (each link learns its sign; before, a complement had no implied sign). */
  measurable: boolean;
  /** A parent or spin-off of the primary (issuer.ts): the reason, else absent. */
  corporateRelation?: string;
};

export type RelatedOptions = {
  /** Total entries (default RELATED_CAP). */
  cap?: number;
  /** Graph links taken before the other sources (default 5; more fill leftover room). */
  graphFirst?: number;
  /** Value-chain neighbours taken before peers (default 4). */
  valueChainFirst?: number;
  /** Most peers (default 8). */
  maxPeers?: number;
  /** Tickers that may be listed (dotted, e.g. the news universe); default: every company in the industry table. */
  universe?: ReadonlySet<string>;
  /** SEC CIK and name per ticker (issuer.ts): same-issuer securities left out, parents and spin-offs marked. */
  issuer?: IssuerInfo;
  /** Industry table override (tests): ticker -> [sic, market cap USD bn | null]. */
  industry?: Readonly<Record<string, readonly [number, number | null]>>;
};

export const RELATED_CAP = 12;
/** Peers below this market cap (USD billions) are left out unless the primary is small too (a tenth of its cap). */
export const PEER_MIN_CAP_BN = 2;

/**
 * SIC codes GICS puts in one industry, used only when the primary's own SIC
 * code gives fewer peers than the room left. Kept small: a broad SIC range
 * (7370s software and services, 6798 REITs) is never widened.
 */
export const INDUSTRY_GROUPS: { name: string; sic: number[] }[] = [
  // GICS Technology Hardware, Storage & Peripherals (3576 networking and 3577 security appliances left out).
  { name: "technology hardware and storage", sic: [3570, 3571, 3572, 3575] },
  { name: "communications equipment", sic: [3576, 3661, 3663, 3669] },
  { name: "semiconductors", sic: [3674] },
  { name: "automobile makers", sic: [3711] },
  { name: "pharmaceuticals and biotechnology", sic: [2834, 2836] },
  { name: "banks", sic: [6021, 6022] },
  { name: "electric utilities", sic: [4911, 4931] },
];

type Neighbour = {
  label: string;
  relation: "supplier" | "customer" | "peer" | "complement";
  tickers: string[];
};
type Theme = {
  id: string;
  name: string;
  members: string[];
  groups: Neighbour[];
};

/**
 * Falcon's curated value-chain map. Small, documented and conservative: only
 * supply chains a 10-K reader would call obvious, US-listed names only, and a
 * relation that implies a sign (a supplier or customer moves with the
 * primary). Not data: every entry is labelled SOURCE_LABEL.value_chain.
 */
export const VALUE_CHAIN: Theme[] = [
  {
    id: "storage_systems",
    name: "storage systems and servers",
    members: ["NTAP", "P", "DELL", "HPE", "SMCI", "IBM"],
    groups: [
      {
        label: "memory, NAND flash and drive makers that supply storage systems",
        relation: "supplier",
        tickers: ["MU", "SNDK", "WDC", "STX"],
      },
    ],
  },
  {
    id: "memory_storage_media",
    name: "memory, NAND flash and drives",
    members: ["MU", "SNDK", "WDC", "STX", "SKHY"],
    groups: [
      {
        label: "storage system and server makers that buy memory and drives",
        relation: "customer",
        tickers: ["DELL", "HPE", "NTAP", "P", "SMCI"],
      },
      {
        label: "wafer fab equipment makers that supply memory fabs",
        relation: "supplier",
        tickers: ["AMAT", "LRCX", "KLAC"],
      },
    ],
  },
  {
    id: "fabless_chips",
    name: "fabless chip designers",
    members: ["NVDA", "AMD", "AVGO", "MRVL", "QCOM", "ALAB", "CRDO", "MPWR", "LSCC", "SITM", "RMBS", "CRUS", "SWKS", "QRVO", "MTSI", "SLAB", "AMBA", "SMTC", "MXL", "SYNA", "ARM"],
    groups: [
      {
        label: "foundry and packaging companies that make fabless chips",
        relation: "supplier",
        tickers: ["TSM", "AMKR", "ASX", "GFS"],
      },
    ],
  },
  {
    id: "chip_makers",
    name: "chip makers with their own fabs",
    members: ["TSM", "INTC", "MU", "TXN", "ADI", "GFS", "UMC", "ON", "MCHP", "NXPI", "STM", "SKHY", "WOLF"],
    groups: [
      {
        label: "wafer fab equipment makers that supply chip fabs",
        relation: "supplier",
        tickers: ["AMAT", "LRCX", "KLAC", "ASML"],
      },
    ],
  },
  {
    id: "fab_equipment",
    name: "wafer fab equipment makers",
    members: ["AMAT", "LRCX", "KLAC", "ASML", "TER", "ONTO", "ACLS", "UCTT", "ICHR"],
    groups: [
      {
        label: "chip makers that buy fab equipment",
        relation: "customer",
        tickers: ["TSM", "INTC", "MU", "SKHY"],
      },
    ],
  },
  {
    id: "ev_makers",
    name: "electric vehicle makers",
    members: ["TSLA", "RIVN", "LCID", "NIO", "XPEV", "LI", "PSNY"],
    groups: [
      {
        label: "pure-play electric vehicle makers",
        relation: "peer",
        tickers: ["TSLA", "RIVN", "LCID", "NIO", "XPEV", "LI"],
      },
      {
        label: "lithium and battery suppliers to electric vehicle makers",
        relation: "supplier",
        tickers: ["ALB", "SQM", "LAC", "QS"],
      },
      {
        label: "charging networks whose use grows with electric vehicles",
        relation: "complement",
        tickers: ["CHPT", "EVGO", "BLNK"],
      },
    ],
  },
  {
    id: "lithium",
    name: "lithium producers",
    members: ["ALB", "SQM", "LAC"],
    groups: [
      {
        label: "electric vehicle makers that buy lithium batteries",
        relation: "customer",
        tickers: ["TSLA", "RIVN", "LCID"],
      },
    ],
  },
];

type IndustryRow = readonly [number, number | null];
const INDUSTRY = (industryFile as unknown as { companies: Record<string, IndustryRow> }).companies;

const TIER_RANK: Record<string, number> = {
  critical: 0,
  important: 1,
  marginal: 2,
};
const REL_RANK: Record<string, number> = {
  supplier: 0,
  customer: 0,
  competitor: 1,
  partner: 2,
};
const dashed = (t: string) => t.toUpperCase().replace(/\./g, "-");

function industryOf(table: Readonly<Record<string, IndustryRow>>, t: string): IndustryRow | null {
  return table[dashed(t)] ?? null;
}
const groupOf = (sic: number) => INDUSTRY_GROUPS.find((g) => g.sic.includes(sic)) ?? null;

/** Same SIC code, or the same INDUSTRY_GROUPS group. Pure. */
export function sameIndustry(a: number | null | undefined, b: number | null | undefined): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  const g = groupOf(a);
  return !!g && g.sic.includes(b);
}

/** Graph links in ripple order (see the header). Pure. */
export function rankGraphLinks(links: readonly PrimaryLink[], primarySic: number | null, sicOf: (t: string) => number | null): PrimaryLink[] {
  const key = (l: PrimaryLink) => [
    (TIER_RANK[l.tier] ?? 3) + (l.relation === "partner" ? 1 : 0),
    sameIndustry(primarySic, sicOf(l.ticker)) ? 0 : 1,
    REL_RANK[l.relation] ?? 3,
    l.basis === "history" ? 0 : 1,
  ];
  return [...links].sort((a, b) => {
    const ka = key(a);
    const kb = key(b);
    for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return ka[i]! - kb[i]!;
    return a.ticker.localeCompare(b.ticker);
  });
}

/** Industry peers of `primary`: same SIC code by market cap, then the same industry group by market cap. Pure. */
export function industryPeers(primary: string, table: Readonly<Record<string, IndustryRow>>, allowed: (t: string) => boolean): { ticker: string; sic: number; cap: number | null; why: string }[] {
  const me = industryOf(table, primary);
  if (!me) return [];
  const p = dotted(primary);
  const byCap = (a: { cap: number | null; ticker: string }, b: { cap: number | null; ticker: string }) => (b.cap ?? -1) - (a.cap ?? -1) || a.ticker.localeCompare(b.ticker);
  // Tiny names move on their own news, not the primary's: a peer is at least PEER_MIN_CAP_BN or a tenth of the primary.
  const floor = me[1] === null ? 0 : Math.min(PEER_MIN_CAP_BN, me[1] / 10);
  const rows = Object.entries(table)
    .map(([t, [sic, cap]]) => ({ ticker: dotted(t), sic, cap }))
    .filter((r) => r.ticker !== p && allowed(r.ticker) && (floor === 0 || (r.cap !== null && r.cap >= floor)));
  const same = rows
    .filter((r) => r.sic === me[0])
    .sort(byCap)
    .map((r) => ({
      ...r,
      why: `same SEC industry code (SIC ${r.sic}) as ${p}`,
    }));
  const g = groupOf(me[0]);
  const group = g
    ? rows
        .filter((r) => r.sic !== me[0] && g.sic.includes(r.sic))
        .sort(byCap)
        .map((r) => ({
          ...r,
          why: `same industry as ${p} (${g.name}: SIC ${r.sic} and ${me[0]})`,
        }))
    : [];
  return [...same, ...group];
}

/** Value-chain neighbours of `primary` from VALUE_CHAIN, round robin over each theme's groups. Pure. */
export function valueChainNeighbours(primary: string, allowed: (t: string) => boolean): { ticker: string; relation: Neighbour["relation"]; why: string }[] {
  const p = dotted(primary);
  const out: {
    ticker: string;
    relation: Neighbour["relation"];
    why: string;
  }[] = [];
  const seen = new Set<string>([p]);
  for (const theme of VALUE_CHAIN) {
    if (!theme.members.includes(p)) continue;
    const queues = theme.groups.map((g) =>
      g.tickers
        .filter((t) => t !== p && allowed(t))
        .map((t) => ({
          ticker: t,
          relation: g.relation,
          why: `${theme.name}: ${g.label}`,
        })),
    );
    for (let i = 0; queues.some((q) => i < q.length); i++) {
      for (const q of queues) {
        const x = q[i];
        if (x && !seen.has(x.ticker)) {
          seen.add(x.ticker);
          out.push(x);
        }
      }
    }
  }
  return out;
}

const SOURCE_ORDER: RelatedSource[] = ["graph", "peer", "value_chain"];

/**
 * The primary's related companies known on `asOf` (YYYY-MM-DD), ranked and
 * capped (see the header). `edges` is graph-pit.json's. Pure apart from the
 * imported data files.
 */
export function relatedAsOf(edges: readonly PitEdge[], primary: string, asOf: string, opts: RelatedOptions = {}): RelatedCompany[] {
  const cap = opts.cap ?? RELATED_CAP;
  const table = opts.industry ?? INDUSTRY;
  const p = dotted(primary);
  const relationOf = (t: string) => (opts.issuer ? issuerRelation(p, t, opts.issuer) : null);
  const allowed = (t: string) => (opts.universe ? opts.universe.has(dotted(t)) : !!industryOf(table, t)) && relationOf(t)?.kind !== "same_issuer";
  const sicOf = (t: string) => industryOf(table, t)?.[0] ?? null;
  const capOf = (t: string) => industryOf(table, t)?.[1] ?? null;

  const graph = rankGraphLinks(linksAsOf(edges, p, asOf), sicOf(p), sicOf).filter((l) => relationOf(l.ticker)?.kind !== "same_issuer");
  const graphBy = new Map(graph.map((l) => [l.ticker, l]));
  const peers = industryPeers(p, table, allowed);
  const peerBy = new Map(peers.map((x) => [x.ticker, x]));
  const chain = valueChainNeighbours(p, allowed);
  const chainBy = new Map(chain.map((x) => [x.ticker, x]));

  const picked = new Map<string, { rank: number }>();
  let order = 0;
  const take = (t: string) => {
    if (picked.size >= cap || picked.has(t) || t === p) return false;
    picked.set(t, { rank: order++ });
    return true;
  };
  let n = 0;
  for (const l of graph) if (n < (opts.graphFirst ?? 5) && take(l.ticker)) n++;
  n = 0;
  for (const x of chain) if (n < (opts.valueChainFirst ?? 4) && take(x.ticker)) n++;
  const maxPeers = opts.maxPeers ?? 8;
  const peerCount = () => [...picked.keys()].filter((t) => !graphBy.has(t) && !chainBy.has(t)).length;
  for (const x of peers) if (peerCount() < maxPeers && !picked.has(x.ticker)) take(x.ticker);
  for (const l of graph) take(l.ticker);
  for (const x of chain) take(x.ticker);

  const out: { rank: number; r: RelatedCompany }[] = [];
  for (const [t, { rank }] of picked) {
    const g = graphBy.get(t);
    const peer = peerBy.get(t);
    const vc = chainBy.get(t);
    const sources = SOURCE_ORDER.filter((s) => (s === "graph" ? g : s === "peer" ? peer : vc));
    const source = sources[0]!;
    const corporate = relationOf(t);
    const why = [corporate ? corporate.reason : null, g ? `${g.relation} (${g.tier}) in annual reports since ${g.firstSeen}` : null, peer ? peer.why : null, vc ? `Falcon's curated map, ${vc.why}` : null].filter(Boolean).join("; ");
    const base: PrimaryLink = g ?? {
      ticker: t,
      name: null,
      // A curated supplier or customer says more than a shared industry code.
      relation: vc && vc.relation !== "peer" ? vc.relation : "peer",
      tier: "none",
      firstSeen: "",
      basis: vc ? "curated" : "sic",
      endedAt: null,
    };
    out.push({
      rank,
      r: {
        ...base,
        source,
        sources,
        sourceLabel: SOURCE_LABEL[source],
        why,
        formerName: formerNameOf(t),
        marketCapUsdBn: capOf(t),
        measurable: true,
        ...(corporate ? { corporateRelation: corporate.reason } : {}),
      },
    });
  }
  return out.sort((a, b) => SOURCE_ORDER.indexOf(a.r.source) - SOURCE_ORDER.indexOf(b.r.source) || a.rank - b.rank).map((x) => x.r);
}

export const RELATED_METHOD = `Related companies, each labelled by source: links in ${SOURCE_LABEL.graph} (customers, suppliers, competitors and partners stated in annual reports, known on the story's date, tickers audited against SEC data); ${SOURCE_LABEL.peer} (the same SEC SIC code, or a few codes GICS puts in one industry, ranked by market cap); and ${SOURCE_LABEL.value_chain} (a small list of well-known supply chains, Falcon's judgement, not data). At most ${RELATED_CAP}: up to 5 graph links first, then up to 4 value-chain neighbours, then peers, then the remaining graph links. Companies only the story names are candidate links.`;
