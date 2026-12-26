import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import test from "node:test";
import { capText, checkPublicUrl, extractArticleText, fetchArticleHtml, filingText, isBlockedAddress, type NewsArticleRow } from "../src/analysis/process/article.ts";

const signal = new AbortController().signal;
const publicLookup = async () => ["93.184.216.34"];
const longText = "Apple reported record services revenue in the quarter, the company said on Thursday. ".repeat(20);

test("blocked addresses", () => {
  for (const ip of ["127.0.0.1", "10.1.2.3", "172.20.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "::", "fd00::1", "fe80::1", "::ffff:127.0.0.1", "::ffff:7f00:1", "2002:c0a8:0101::1", "not-an-ip"]) {
    assert.equal(isBlockedAddress(ip), true, ip);
  }
  for (const ip of ["93.184.216.34", "8.8.8.8", "2606:4700::1111"]) assert.equal(isBlockedAddress(ip), false, ip);
});

test("url checks", async () => {
  await assert.rejects(checkPublicUrl(new URL("http://localhost/x"), publicLookup));
  await assert.rejects(checkPublicUrl(new URL("http://127.0.0.1/x"), publicLookup));
  await assert.rejects(checkPublicUrl(new URL("http://[::1]/x"), publicLookup));
  await assert.rejects(checkPublicUrl(new URL("file:///etc/passwd"), publicLookup));
  await assert.rejects(checkPublicUrl(new URL("https://example.com:8080/x"), publicLookup));
  await assert.rejects(checkPublicUrl(new URL("https://evil.example/x"), async () => ["10.0.0.5"]));
  await assert.rejects(checkPublicUrl(new URL("https://mixed.example/x"), async () => ["93.184.216.34", "127.0.0.1"]));
  await checkPublicUrl(new URL("https://www.example.com/a"), publicLookup);
});

test("text extraction: JSON-LD body, then paragraphs without page chrome", () => {
  const ld = `<html><head><title>T</title><script type="application/ld+json">{"@graph":[{"@type":"NewsArticle","articleBody":${JSON.stringify(longText)}}]}</script></head><body><p>ignored</p></body></html>`;
  assert.equal(extractArticleText(ld).text, longText.trim());
  const html = `<html><head><meta property="og:title" content="Big &amp; news"><style>p{}</style></head><body><nav><p>Home Markets Videos and more links here</p></nav><article><h1>Big news today for the company and its peers</h1><p>First paragraph says the company&#8217;s sales rose 12% in the quarter.</p><script>var x = "<p>not text</p>";</script><p>Second paragraph with more detail about guidance &mdash; the outlook.</p></article><footer><p>Copyright notice that should not appear</p></footer></body></html>`;
  const out = extractArticleText(html);
  assert.equal(out.title, "Big & news");
  assert.match(out.text, /company’s sales rose 12%/);
  assert.match(out.text, /Second paragraph/);
  assert.doesNotMatch(out.text, /not text|Copyright|Home Markets/);
});

test("fetchArticleHtml follows redirects, checking each hop", async () => {
  const seen: string[] = [];
  const fetchImpl = (async (input: URL | string) => {
    const url = String(input);
    seen.push(url);
    if (url.startsWith("https://finnhub.io/")) return new Response(null, { status: 302, headers: { location: "https://news.example.com/story" } });
    return new Response(`<html><body><article><p>${longText}</p></article></body></html>`, { headers: { "content-type": "text/html; charset=utf-8" } });
  }) as typeof fetch;
  const r = await fetchArticleHtml("https://finnhub.io/api/news?id=7", signal, { fetch: fetchImpl, lookup: publicLookup });
  assert.equal(r.finalUrl, "https://news.example.com/story");
  assert.match(extractArticleText(r.html).text, /record services revenue/);
  assert.deepEqual(seen, ["https://finnhub.io/api/news?id=7", "https://news.example.com/story"]);
});

test("fetchArticleHtml refuses a redirect to a private address and a paywall", async () => {
  const fetchImpl = (async (input: URL | string) =>
    String(input).endsWith("id=8")
      ? new Response(null, { status: 302, headers: { location: "http://169.254.169.254/latest/meta-data" } })
      : new Response("Subscribe", { status: 403 })) as typeof fetch;
  const deps = { fetch: fetchImpl, lookup: publicLookup };
  await assert.rejects(fetchArticleHtml("https://finnhub.io/api/news?id=8", signal, deps), /private address/);
  await assert.rejects(fetchArticleHtml("https://finnhub.io/api/news?id=9", signal, deps), /HTTP 403/);
});

test("fetchArticleHtml reads a page whose response headers exceed Node's 16 KB default, keeping every hop check", async (t) => {
  // Yahoo-sized headers: ~40 KB of Set-Cookie and policy headers on every hop.
  const big = Array.from({ length: 10 }, (_, i) => `c${i}=${"x".repeat(4000)}`);
  const seenCookies: (string | undefined)[] = [];
  const server = http.createServer((req, res) => {
    seenCookies.push(req.headers.cookie);
    res.setHeader("set-cookie", big);
    if (req.url === "/redirect") return res.writeHead(302, { location: "http://finance.yahoo.example/news/story.html" }).end();
    if (req.url === "/private") return res.writeHead(302, { location: "http://10.0.0.5/admin" }).end();
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(`<html><body><article>${`<p>${longText}</p>`.repeat(3)}</article></body></html>`);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => server.close());
  const local = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  // Node's own fetch still refuses these headers: the larger limit is not global.
  await assert.rejects(fetch(`${local}/story`));

  // The default fetch path connects through http.request; route the public-looking hosts to the local server.
  const original = http.request;
  const options: http.RequestOptions[] = [];
  t.mock.method(http, "request", ((url: URL, opts: http.RequestOptions, cb: (res: http.IncomingMessage) => void) => {
    options.push(opts);
    return original(`${local}${url.pathname === "/news/story.html" ? "/story" : url.pathname}`, opts, cb);
  }) as unknown as typeof http.request);

  const ok = await fetchArticleHtml("http://finnhub.example/redirect", signal, { lookup: publicLookup });
  assert.equal(ok.finalUrl, "http://finance.yahoo.example/news/story.html");
  assert.match(extractArticleText(ok.html).text, /record services revenue/);
  assert.equal(options.length, 2);
  assert.ok(options.every((o) => o.maxHeaderSize === 256 * 1024 && !Object.keys(o.headers ?? {}).some((k) => k.toLowerCase() === "cookie")));
  assert.deepEqual(seenCookies, [undefined, undefined, undefined]); // the plain fetch above, then both hops

  await assert.rejects(fetchArticleHtml("http://finnhub.example/private", signal, { lookup: publicLookup }), /private address/);
  assert.equal(options.length, 3);
});

test("long texts end at a paragraph", () => {
  const text = ["First paragraph is here. It has two sentences.", "Second paragraph, a bit longer than the first one, ends here.", "Third paragraph."].join("\n\n");
  const capped = capText(text, 120);
  assert.equal(capped.truncated, true);
  assert.match(capped.text, /^First paragraph is here\. It has two sentences\.\n\n/);
  assert.doesNotMatch(capped.text, /Third/);
  assert.match(capped.text, /\[text cut here at a paragraph end; the rest is not shown\]$/);
});

test("filingText reads a filing's main document and press release from SEC EDGAR only", async () => {
  const folder = "https://www.sec.gov/Archives/edgar/data/318306/000149315226050606/";
  const filing: NewsArticleRow = {
    id: 1_149_315_226_050_606,
    kind: "filing",
    symbols: ["ABEO"],
    headline: "ABEO 8-K",
    summary: "",
    source: "SEC EDGAR",
    form: "8-K",
    url: `${folder}0001493152-26-050606-index.htm`,
    publishedAt: "2026-11-20T15:00:00.000Z",
    documents: [
      { type: "8-K", description: "8-K", url: `${folder}form8-k.htm` },
      { type: "EX-99.1", description: "PRESS RELEASE", url: `${folder}ex99-1.htm` },
      { type: "EX-99.2", description: "elsewhere", url: "https://evil.example/x.htm" },
    ],
  };
  const seen: { url: string; ua: string | null }[] = [];
  const fetchImpl = (async (input: URL | string, init?: RequestInit) => {
    seen.push({ url: String(input), ua: new Headers(init?.headers).get("user-agent") });
    if (String(input).endsWith("form8-k.htm")) return new Response(`<html><body><p>FORM 8-K</p><p>Item 3.02. Unregistered Sales of Equity Securities.</p><p>The Company agreed to sell 10,000,000 shares in a private placement at $3.00 per share.</p></body></html>`);
    return new Response(`<html><body><p>Abeona Announces $30 Million Private Placement</p><p>CLEVELAND, November 9, 2026 - Abeona Therapeutics Inc. today announced a private placement.</p></body></html>`);
  }) as typeof fetch;
  const { text } = await filingText(filing, signal, { fetch: fetchImpl });
  assert.match(text, /^\[8-K main document\]\n\nItem 3\.02\. Unregistered Sales of Equity Securities\./);
  assert.match(text, /\[EX-99\.1 \(PRESS RELEASE\)\]\n\nAbeona Announces \$30 Million Private Placement/);
  assert.deepEqual(
    seen.map((s) => s.url),
    [`${folder}form8-k.htm`, `${folder}ex99-1.htm`],
  );
  assert.ok(seen.every((s) => s.ua && /getfalcon\.co/.test(s.ua)));
});
