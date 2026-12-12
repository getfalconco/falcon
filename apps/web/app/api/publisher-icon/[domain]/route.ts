import { NextResponse } from "next/server";
import { clientIp, rateLimit, tooManyRequests } from "@/lib/rate-limit";
import { PUBLISHER_DOMAIN_SET, iconLinks } from "@/lib/news/publishers";

export const dynamic = "force-dynamic";
export const revalidate = 0;

/**
 * A news publisher's icon for the stock page's News column badges, served
 * from Falcon's own host (like /api/logo/[symbol]) so the browser never asks
 * a third party. Only domains in lib/news/publishers.ts are fetched; nothing
 * is stored in the repo.
 *
 *   GET /api/publisher-icon/benzinga.com  ->  200 image (png, jpeg, webp or ico), cached a week
 *   404 when no source has one (the badge falls back to initials) or the domain is not a known publisher
 *
 * Sources, in order: the icon the publisher's home page links (largest
 * apple-touch-icon, else the largest icon), its /apple-touch-icon.png, then
 * DuckDuckGo's icon service (icons.duckduckgo.com/ip3/<domain>.ico). SVG is
 * never served. Held in memory per server instance: hits a week, misses 12
 * hours, failures (timeouts, 5xx) 5 minutes.
 */

const MAX_BYTES = 256 * 1024;
const MAX_HTML = 400 * 1024;
const HIT_TTL_MS = 7 * 24 * 3_600_000;
const MISS_TTL_MS = 12 * 3_600_000;
const FAIL_TTL_MS = 5 * 60_000;
const TIMEOUT_MS = 6_000;
const UA = "Mozilla/5.0 (compatible; FalconIcons/1.0; +https://getfalcon.co)";
const IMAGE = /^image\/(png|jpeg|webp|x-icon|vnd\.microsoft\.icon|ico)$/;

type Entry = { at: number; body: ArrayBuffer | null; type: string; failed?: boolean };
const cache = new Map<string, Entry>();

/** Public https URLs only: no IP literals, no local names (a home page could link anything). */
function safeUrl(raw: string, base: string): URL | null {
  try {
    const u = new URL(raw, base);
    if (u.protocol !== "https:") return null;
    if (/^(localhost|.*\.local|.*\.internal|\[.*\]|\d+\.\d+\.\d+\.\d+)$/i.test(u.hostname)) return null;
    return u;
  } catch {
    return null;
  }
}

async function get(url: URL, accept: string): Promise<Response | "failed"> {
  try {
    return await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store", redirect: "follow", headers: { Accept: accept, "User-Agent": UA } });
  } catch {
    return "failed";
  }
}

/** One image URL: the image, "miss" when it is not one, "failed" when the host did not answer. */
async function fetchIcon(url: URL): Promise<{ body: ArrayBuffer; type: string } | "miss" | "failed"> {
  const res = await get(url, "image/png,image/webp,image/*;q=0.8");
  if (res === "failed") return "failed";
  if (res.status >= 500 || res.status === 429) return "failed";
  let type = (res.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
  if (!res.ok) return "miss";
  const body = await res.arrayBuffer().catch(() => null);
  if (!body || body.byteLength < 64 || body.byteLength > MAX_BYTES) return "miss";
  // Some hosts send icons as octet-stream: trust the bytes' signature, never the name.
  if (!IMAGE.test(type)) type = sniff(new Uint8Array(body.slice(0, 12))) ?? type;
  return IMAGE.test(type) ? { body, type: type === "image/ico" ? "image/x-icon" : type } : "miss";
}

function sniff(b: Uint8Array): string | null {
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b[0] === 0xff && b[1] === 0xd8) return "image/jpeg";
  if (b[0] === 0 && b[1] === 0 && b[2] === 1 && b[3] === 0) return "image/x-icon";
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57) return "image/webp";
  return null;
}

async function homePageIcons(domain: string): Promise<URL[]> {
  const home = new URL(`https://${domain}/`);
  const res = await get(home, "text/html");
  if (res === "failed" || !res.ok || !(res.headers.get("content-type") ?? "").includes("html")) return [];
  const text = (await res.text().catch(() => "")).slice(0, MAX_HTML);
  const head = text.split(/<\/head>/i)[0] ?? text;
  return iconLinks(head).map((h) => safeUrl(h, res.url || home.href)).filter((u): u is URL => u !== null).slice(0, 3);
}

function reply(entry: Entry) {
  if (!entry.body) return new NextResponse(null, { status: 404, headers: { "Cache-Control": entry.failed ? "no-store" : "public, max-age=86400" } });
  return new NextResponse(entry.body, {
    headers: {
      "Content-Type": entry.type,
      "Cache-Control": "public, max-age=604800, s-maxage=604800, stale-while-revalidate=2592000",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'",
    },
  });
}

export async function GET(request: Request, { params }: { params: { domain: string } }) {
  const limit = rateLimit(`publisher-icon:${clientIp(request)}`, { limit: 300, windowMs: 60_000 });
  if (!limit.ok) return tooManyRequests(limit.retryAfter);
  const domain = decodeURIComponent(params.domain ?? "").trim().toLowerCase();
  if (!PUBLISHER_DOMAIN_SET.has(domain)) return new NextResponse(null, { status: 404, headers: { "Cache-Control": "public, max-age=86400" } });

  const hit = cache.get(domain);
  if (hit && Date.now() - hit.at < (hit.body ? HIT_TTL_MS : hit.failed ? FAIL_TTL_MS : MISS_TTL_MS)) return reply(hit);

  const candidates = [...(await homePageIcons(domain)), new URL(`https://${domain}/apple-touch-icon.png`), new URL(`https://icons.duckduckgo.com/ip3/${domain}.ico`)];
  let found: { body: ArrayBuffer; type: string } | null = null;
  let failed = false;
  for (const url of candidates) {
    const got = await fetchIcon(url);
    if (got === "failed") failed = true;
    else if (got !== "miss") {
      found = got;
      break;
    }
  }
  const entry: Entry = { at: Date.now(), body: found?.body ?? null, type: found?.type ?? "image/png", failed: !found && failed };
  cache.set(domain, entry);
  return reply(entry);
}
