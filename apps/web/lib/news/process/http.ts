/**
 * A fetch for publishers' pages whose response headers are larger than
 * Node's fetch accepts (16 KB): Yahoo's article pages, where most Finnhub
 * links end, send more and fail with UND_ERR_HEADERS_OVERFLOW. Same contract
 * as the subset of fetch the Desk's article reader uses (lib/desk/tools/news.ts
 * fetchArticleHtml: GET, manual redirects, signal, headers): one request,
 * redirects returned as they are, the body as a stream. The reader's own
 * checks (public addresses only, redirect hops, size cap) still run around it.
 *
 * Server only.
 */

import http from "node:http";
import https from "node:https";
import { Readable } from "node:stream";

const MAX_HEADER_BYTES = 256 * 1024;

export const bigHeaderFetch: typeof fetch = (input, init) =>
  new Promise<Response>((resolve, reject) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    const signal = init?.signal ?? undefined;
    if (signal?.aborted) return reject(signal.reason ?? new Error("aborted"));
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((v, k) => (headers[k] = v));
    const mod = url.protocol === "http:" ? http : https;
    const req = mod.request(url, { method: init?.method ?? "GET", headers, maxHeaderSize: MAX_HEADER_BYTES, signal }, (res) => {
      const h = new Headers();
      for (const [k, v] of Object.entries(res.headers)) {
        if (v === undefined) continue;
        for (const x of Array.isArray(v) ? v : [v]) h.append(k, x);
      }
      const status = res.statusCode ?? 502;
      const noBody = status === 204 || status === 304 || (status >= 100 && status < 200);
      try {
        resolve(new Response(noBody ? null : (Readable.toWeb(res) as ReadableStream<Uint8Array>), { status: status < 200 ? 502 : status, headers: h }));
      } catch (err) {
        res.destroy();
        reject(err);
      }
    });
    req.on("error", reject);
    req.end();
  });
