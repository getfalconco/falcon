/**
 * Readable text for news processing (run.ts, release.ts):
 * a publisher's page (fetchArticleHtml, extractArticleText) and an SEC
 * filing's documents (filingText). URLs come from collected rows.
 *
 * - Articles: the fetch is http/https only on ports 80/443, refuses hosts
 *   that resolve to private, loopback or link-local addresses (checked again
 *   on every redirect hop, at most MAX_REDIRECTS), sends no cookies and reads
 *   at most MAX_HTML_BYTES. It goes through bigHeaderFetch (shared/big-header-fetch.ts),
 *   which accepts response headers up to 256 KB for that one request
 *   (Yahoo's pages exceed Node's 16 KB default); every other fetch keeps
 *   Node's limit.
 * - Filings: the main document and its EX-99 exhibits, fetched only from the
 *   stored https://www.sec.gov/Archives/edgar/data/ URLs of that filing, with
 *   Falcon's declared SEC User-Agent through the polite SEC queue, HTML and
 *   iXBRL stripped to text.
 * - capText cuts long texts at a paragraph end (never mid-sentence) and says so.
 *
 * extractArticleText and isBlockedAddress are pure.
 */

import { lookup as dnsLookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";
import { bigHeaderFetch } from "../../shared/big-header-fetch.ts";
import { filingDocumentText, filingFolder, isEdgarArchiveUrl, lastSentenceEnd, parseHeader, pickDocuments, type StoredDoc } from "../../shared/edgar.ts";
import { secUserAgent } from "../../shared/http.ts";
import { secFetcher } from "./sec.ts";

export const TEXT_CUT = "[text cut here at a paragraph end; the rest is not shown]";
/** A filing's main document gets at most this much when it has exhibits, so the press release fits too. */
const FILING_PRIMARY_CHARS = 4_000;
const MAX_FILING_BYTES = 3 * 1024 * 1024;
/** Below this much readable text a page region is not taken as the article. */
const MIN_ARTICLE_CHARS = 400;
const MAX_HTML_BYTES = 2 * 1024 * 1024;
const MAX_REDIRECTS = 5;
const USER_AGENT = "Mozilla/5.0 (compatible; FalconNewsReader/1.0; +https://getfalcon.co)";

export type NewsArticleRow = {
  id: number;
  /** Absent means "news". */
  kind?: "news" | "filing";
  symbols: string[];
  headline: string;
  summary: string;
  source: string;
  url: string;
  publishedAt: string;
  form?: string;
  items?: string[];
  documents?: StoredDoc[];
};

/* ------------------------------------------------------------------ safe fetch */

const blocked = new BlockList();
for (const [net, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const)
  blocked.addSubnet(net, prefix, "ipv4");
for (const [net, prefix] of [
  ["::", 128],
  ["::1", 128],
  ["fc00::", 7],
  ["fe80::", 10],
  ["fec0::", 10],
  ["ff00::", 8],
  ["2001:db8::", 32],
  ["100::", 64],
] as const)
  blocked.addSubnet(net, prefix, "ipv6");

/** IPv4 carried inside an IPv6 address (mapped ::ffff:a.b.c.d, NAT64 64:ff9b::/96, 6to4 2002::/16), else null. */
function embeddedV4(ip: string): string | null {
  const lower = ip.toLowerCase();
  const dotted = /^(?:::ffff:|64:ff9b::)(\d+\.\d+\.\d+\.\d+)$/.exec(lower);
  if (dotted) return dotted[1]!;
  const hex = /^(?:::ffff:|64:ff9b::)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(lower);
  const sixToFour = /^2002:([0-9a-f]{1,4}):([0-9a-f]{1,4}):/.exec(lower);
  const m = hex ?? sixToFour;
  if (!m) return null;
  const a = parseInt(m[1]!, 16);
  const b = parseInt(m[2]!, 16);
  return `${a >> 8}.${a & 255}.${b >> 8}.${b & 255}`;
}

/** True for loopback, private, link-local, CGNAT, multicast, reserved and documentation addresses. Pure. */
export function isBlockedAddress(ip: string): boolean {
  const v = isIP(ip);
  if (v === 4) return blocked.check(ip, "ipv4");
  if (v === 6) {
    const inner = embeddedV4(ip);
    if (inner) return isBlockedAddress(inner);
    return blocked.check(ip, "ipv6");
  }
  return true;
}

export type Lookup = (host: string) => Promise<string[]>;
const systemLookup: Lookup = async (host) => (await dnsLookup(host, { all: true, verbatim: true })).map((a) => a.address);

class Unavailable extends Error {}

/** Throws Unavailable unless `url` is http(s) on a default port and every address its host resolves to is public. */
export async function checkPublicUrl(url: URL, lookup: Lookup = systemLookup): Promise<void> {
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Unavailable("not an http(s) link");
  if (url.username || url.password) throw new Unavailable("link carries credentials");
  if (url.port && url.port !== "80" && url.port !== "443") throw new Unavailable("non-standard port");
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!host || host === "localhost" || /\.(localhost|local|internal|home|lan|intranet|corp)$/.test(host) || (!host.includes(".") && !isIP(host))) {
    throw new Unavailable("private host");
  }
  let addresses: string[];
  if (isIP(host)) addresses = [host];
  else {
    try {
      addresses = await lookup(host);
    } catch {
      throw new Unavailable("the publisher's site could not be reached");
    }
  }
  if (!addresses.length || addresses.some(isBlockedAddress)) throw new Unavailable("private address");
}

async function readCapped(res: Response, max: number): Promise<Uint8Array> {
  if (!res.body) return new Uint8Array(await res.arrayBuffer()).slice(0, max);
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    while (size < max) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      size += value.byteLength;
    }
  } finally {
    reader.cancel().catch(() => undefined);
  }
  const out = new Uint8Array(Math.min(size, max));
  let at = 0;
  for (const p of parts) {
    if (at >= out.length) break;
    const take = p.subarray(0, out.length - at);
    out.set(take, at);
    at += take.byteLength;
  }
  return out;
}

function decode(bytes: Uint8Array, contentType: string): string {
  const charset = /charset=["']?([\w-]+)/i.exec(contentType)?.[1];
  try {
    return new TextDecoder(charset || "utf-8").decode(bytes);
  } catch {
    return new TextDecoder("utf-8").decode(bytes);
  }
}

export type FetchDeps = { fetch?: typeof fetch; lookup?: Lookup };

/** The page's HTML after following at most MAX_REDIRECTS redirects, each hop checked. Throws Unavailable. */
export async function fetchArticleHtml(start: string, signal: AbortSignal, deps: FetchDeps = {}): Promise<{ html: string; finalUrl: string }> {
  const doFetch = deps.fetch ?? bigHeaderFetch;
  let url: URL;
  try {
    url = new URL(start);
  } catch {
    throw new Unavailable("the link is not a valid URL");
  }
  for (let hop = 0; ; hop++) {
    await checkPublicUrl(url, deps.lookup);
    const res = await doFetch(url, {
      redirect: "manual",
      credentials: "omit",
      signal,
      headers: { "User-Agent": USER_AGENT, Accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5", "Accept-Language": "en-US,en;q=0.8" },
    });
    if (res.status >= 300 && res.status < 400) {
      res.body?.cancel().catch(() => undefined);
      const loc = res.headers.get("location");
      if (!loc) throw new Unavailable(`redirect without a location (HTTP ${res.status})`);
      if (hop >= MAX_REDIRECTS) throw new Unavailable("too many redirects");
      try {
        url = new URL(loc, url);
      } catch {
        throw new Unavailable("bad redirect");
      }
      continue;
    }
    if (!res.ok) {
      res.body?.cancel().catch(() => undefined);
      const why = res.status === 401 || res.status === 402 || res.status === 403 ? "the publisher refused the request (paywall or blocked)" : res.status === 404 || res.status === 410 ? "the article is no longer online" : res.status === 429 ? "the publisher is rate-limiting requests" : "the publisher's site returned an error";
      throw new Unavailable(`${why} (HTTP ${res.status})`);
    }
    const type = res.headers.get("content-type") ?? "";
    if (type && !/text\/html|application\/xhtml|text\/plain/i.test(type)) {
      res.body?.cancel().catch(() => undefined);
      throw new Unavailable(`not a text page (${type.split(";")[0]})`);
    }
    const bytes = await readCapped(res, MAX_HTML_BYTES);
    return { html: decode(bytes, type), finalUrl: url.toString() };
  }
}

/* ------------------------------------------------------------------ text extraction */

const ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“",
  mdash: "—", ndash: "–", hellip: "…", copy: "©", reg: "®", trade: "™", euro: "€", pound: "£", cent: "¢", deg: "°", middot: "·", bull: "•", times: "×",
};

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

const tidy = (s: string) => decodeEntities(s.replace(/<[^>]*>/g, " ")).replace(/[ \t\r\f\v ]+/g, " ").trim();

/** articleBody from the page's JSON-LD (NewsArticle and friends), the cleanest source when present. */
function jsonLdBody(html: string): string | null {
  let best: string | null = null;
  const visit = (v: unknown): void => {
    if (Array.isArray(v)) return v.forEach(visit);
    if (!v || typeof v !== "object") return;
    const o = v as Record<string, unknown>;
    if (typeof o.articleBody === "string" && o.articleBody.length > (best?.length ?? 0)) best = o.articleBody;
    if (o["@graph"]) visit(o["@graph"]);
  };
  for (const m of html.matchAll(/<script\b[^>]*type=["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      visit(JSON.parse(m[1]!.trim()));
    } catch {
      // A malformed block: skip it.
    }
  }
  if (!best) return null;
  const text = tidy(best as string).replace(/\s*\n\s*/g, "\n");
  return text.length >= MIN_ARTICLE_CHARS ? text : null;
}

/** The largest <article> (else <main>, else <body>), without page chrome. */
function mainRegion(html: string): string {
  const pick = (tag: string) => {
    let best = "";
    for (const m of html.matchAll(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, "gi"))) if (m[1]!.length > best.length) best = m[1]!;
    return best;
  };
  return pick("article") || pick("main") || /<body\b[^>]*>([\s\S]*)<\/body>/i.exec(html)?.[1] || html;
}

/**
 * Readable text of an article page: JSON-LD articleBody when the page has one,
 * else the paragraphs of its main region (scripts, styles, navigation, headers,
 * footers, forms and asides removed). Paragraphs are separated by blank lines. Pure.
 */
export function extractArticleText(html: string): { title: string | null; text: string } {
  const title = (() => {
    const og = /<meta\b[^>]*property=["']og:title["'][^>]*content=["']([^"']*)["']/i.exec(html)?.[1];
    const t = og ?? /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1];
    return t ? tidy(t) || null : null;
  })();
  const ld = jsonLdBody(html);
  if (ld) return { title, text: ld };

  let body = mainRegion(html)
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|svg|template|iframe|form|button|select|nav|header|footer|aside|figure|figcaption)\b[\s\S]*?<\/\1>/gi, " ");
  const paragraphs: string[] = [];
  for (const m of body.matchAll(/<(p|h[1-4]|li|blockquote)\b[^>]*>([\s\S]*?)<\/\1>/gi)) {
    const t = tidy(m[2]!);
    if (t.length >= (m[1]!.toLowerCase() === "p" ? 25 : 40)) paragraphs.push(t);
  }
  let text = paragraphs.join("\n\n");
  if (text.length < MIN_ARTICLE_CHARS) {
    // No paragraph markup: the region's text with block tags as line breaks.
    body = body.replace(/<(br|\/p|\/div|\/li|\/h\d|\/tr|\/section)\b[^>]*>/gi, "\n");
    text = tidy(body)
      .split(/\n+/)
      .map((l) => l.trim())
      .filter((l) => l.length >= 40)
      .join("\n\n");
  }
  return { title, text };
}

/**
 * At most `max` characters of whole paragraphs; when the paragraph that
 * crosses `max` would leave too little, whole sentences of it instead. Never
 * cuts mid-sentence unless a single sentence is longer than `max`. Pure.
 */
export function capText(text: string, max: number, marker = TEXT_CUT): { text: string; truncated: boolean } {
  if (text.length <= max) return { text, truncated: false };
  const room = max - marker.length - 2;
  const cut = text.slice(0, room + 1);
  const para = cut.lastIndexOf("\n\n");
  let end: number;
  if (para >= room * 0.75) end = para;
  else {
    const sentence = lastSentenceEnd(text, room + 1);
    end = sentence > 0 ? sentence : para > 0 ? para : cut.replace(/\s+\S*$/, "").length;
  }
  return { text: `${text.slice(0, end).trimEnd()}\n\n${marker}`, truncated: true };
}

/* ------------------------------------------------------------------ filings */

/** One EDGAR archive document, read with Falcon's SEC User-Agent (through the polite SEC queue unless a test passes `fetch`). */
async function secDocument(url: string, signal: AbortSignal, deps: FetchDeps): Promise<string> {
  if (!isEdgarArchiveUrl(url)) throw new Unavailable("not an SEC EDGAR archive link");
  const init: RequestInit = { headers: { "User-Agent": secUserAgent(), Accept: "text/html,application/xml,text/plain;q=0.9,*/*;q=0.5" }, redirect: "error", credentials: "omit" };
  let res: Response;
  try {
    res = deps.fetch ? await deps.fetch(url, { ...init, signal }) : await secFetcher.fetch(url, init, signal);
  } catch {
    throw new Unavailable(signal.aborted ? "SEC EDGAR did not answer in time" : "SEC EDGAR could not be reached");
  }
  if (!res.ok) {
    res.body?.cancel().catch(() => undefined);
    throw new Unavailable(`SEC EDGAR returned an error (HTTP ${res.status})`);
  }
  return decode(await readCapped(res, MAX_FILING_BYTES), res.headers.get("content-type") ?? "");
}

/**
 * The text of a filing: its main document (an 8-K from its first Item, cut to
 * FILING_PRIMARY_CHARS when exhibits follow) and its EX-99 exhibits, each
 * under a heading. Documents come from the row; a filing collected before its
 * documents were indexed gets them from its own EDGAR folder's header.
 */
export async function filingText(row: NewsArticleRow, signal: AbortSignal, deps: FetchDeps = {}): Promise<{ text: string; documents: StoredDoc[] }> {
  if (!isEdgarArchiveUrl(row.url)) throw new Unavailable("the filing link is not an SEC EDGAR archive link");
  const folder = row.url.replace(/[^/]*$/, "");
  let docs = (row.documents ?? []).filter((d) => isEdgarArchiveUrl(d.url) && d.url.startsWith(folder));
  if (!docs.length) {
    const m = /\/data\/(\d+)\/\d+\/(\d{10}-\d{2}-\d{6})-index\.html?$/.exec(new URL(row.url).pathname);
    if (!m) throw new Unavailable("the filing's documents are not listed yet");
    const header = parseHeader(await secDocument(`${filingFolder(m[1]!, m[2]!)}${m[2]}-index-headers.html`, signal, deps));
    docs = pickDocuments(header.form ?? row.form ?? "", filingFolder(m[1]!, m[2]!), header.documents);
  }
  if (!docs.length) throw new Unavailable("the filing has no readable documents");
  const form = row.form ?? "";
  const texts = await Promise.all(
    docs.slice(0, 5).map(async (d, i) => {
      try {
        return filingDocumentText(await secDocument(d.url, signal, deps), { form, primary: i === 0 });
      } catch (err) {
        if (i === 0) throw err;
        return "";
      }
    }),
  );
  const parts: string[] = [];
  texts.forEach((t, i) => {
    if (!t.trim()) return;
    const d = docs[i]!;
    const body = i === 0 && docs.length > 1 ? capText(t, FILING_PRIMARY_CHARS, "[main document cut here; the exhibits follow]").text : t;
    const desc = d.description && d.description !== d.type ? ` (${d.description})` : "";
    parts.push(`[${i === 0 ? `${form || d.type} main document` : `${d.type}${desc}`}]\n\n${body}`);
  });
  return { text: parts.join("\n\n"), documents: docs };
}
