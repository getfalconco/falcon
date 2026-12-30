/**
 * Paid files and the money for them, in the one place every Databento request passes: the `http` function given to the
 * collectors' own client.
 *
 *   - Each purchase is first reserved in the database (falcon.reserve_usd, the monthly limit).
 *   - The answer is saved as it came, before anything reads it.
 *   - A request that was bought before is answered from the saved file, at a price of 0.
 */

import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { DatabentoClient, SpendGuard } from "@falcon/collectors";
import type { Db } from "./db.ts";

type HttpFn = NonNullable<ConstructorParameters<typeof DatabentoClient>[0]["http"]>;
type HttpResponse = Awaited<ReturnType<HttpFn>>;

export type RawStore = {
  get: (name: string) => Promise<Buffer | null>;
  put: (name: string, body: Buffer) => Promise<void>;
};

/** A private Supabase Storage bucket. */
export function supabaseStore(projectUrl: string, serviceKey: string, bucket = "databento-raw", http: typeof fetch = fetch): RawStore {
  const at = (name: string) => `${projectUrl.replace(/\/+$/, "")}/storage/v1/object/${bucket}/${name}`;
  const headers = { Authorization: `Bearer ${serviceKey}`, apikey: serviceKey };
  return {
    async get(name) {
      const res = await http(at(name), { headers, signal: AbortSignal.timeout(120_000) });
      if (res.ok) return Buffer.from(await res.arrayBuffer());
      const body = (await res.text()).slice(0, 200);
      // Storage answers 400 with a not_found body for a missing object.
      if (res.status === 404 || (res.status === 400 && /not.?found/i.test(body))) return null;
      throw new Error(`Storage read: HTTP ${res.status}`);
    },
    async put(name, body) {
      let why = "";
      for (let attempt = 0; attempt < 3; attempt++) {
        if (attempt) await new Promise((r) => setTimeout(r, 2_000 * attempt));
        try {
          const res = await http(at(name), { method: "POST", headers: { ...headers, "Content-Type": "application/octet-stream", "x-upsert": "true" }, body: new Uint8Array(body), signal: AbortSignal.timeout(120_000) });
          if (res.ok) return;
          why = `HTTP ${res.status}`;
        } catch (err) {
          why = err instanceof Error ? err.message : String(err);
        }
      }
      throw new Error(`Storage write: ${why}`);
    },
  };
}

/** A local folder, for trial runs and tests. */
export function folderStore(root: string): RawStore {
  return {
    get: (name) => fs.readFile(path.join(root, name)).catch((err: NodeJS.ErrnoException) => (err.code === "ENOENT" ? null : Promise.reject(err))),
    async put(name, body) {
      const file = path.join(root, name);
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, body);
    },
  };
}

/** What identifies a purchase: the same for the price question and the order. */
const IDENTITY = ["dataset", "schema", "start", "end", "stype_in", "limit", "symbols"];

/** Where a purchase is kept: dataset/schema/start day/hash. */
export function rawName(p: URLSearchParams): string {
  const id = IDENTITY.map((k) => `${k}=${p.get(k) ?? ""}`).join("&");
  const safe = (s: string | null) => (s ?? "none").replace(/[^A-Za-z0-9._-]/g, "_");
  return `${safe(p.get("dataset"))}/${safe(p.get("schema"))}/${safe((p.get("start") ?? "").slice(0, 10))}/${crypto.createHash("sha256").update(id).digest("hex").slice(0, 32)}`;
}

const answer = (status: number, body: Buffer | string, headers: Record<string, string> = {}): HttpResponse => {
  const buf = Buffer.from(body as string);
  return { status, headers: { get: (n) => headers[n.toLowerCase()] || null }, arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer, text: async () => buf.toString("utf8") };
};

export type Purchases = { client: DatabentoClient; bought: number; reused: number; refused: boolean; notKept: string[] };

/** The collectors' Databento client with the saving and the limit built in. `maxUsd` caps this run on top of the monthly limit. */
export function paidClient(o: { apiKey: string; db: Db; runId: number; store: RawStore; maxUsd: number; http?: HttpFn; sleep?: (ms: number) => Promise<void> }): Purchases {
  const http: HttpFn = o.http ?? ((url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(300_000) }));
  const prices = new Map<string, number>();
  /** Files looked up already (true: we have it). */
  const kept = new Map<string, Promise<boolean>>();
  const have = (name: string) => {
    if (!kept.has(name)) kept.set(name, o.store.get(`${name}.json`).then((x) => x !== null));
    return kept.get(name)!;
  };

  const out: Purchases = {
    bought: 0,
    reused: 0,
    refused: false,
    notKept: [],
    client: new DatabentoClient({
      apiKey: o.apiKey,
      guard: new SpendGuard(o.maxUsd),
      sleep: o.sleep,
      http: async (url, init) => {
        if (url.endsWith("/metadata.get_cost") && init.body) {
          const name = rawName(new URLSearchParams(init.body));
          if (await have(name)) return answer(200, "0");
          const res = await http(url, init);
          const text = await res.text();
          const price = Number(text);
          if (res.status === 200 && text.trim() && Number.isFinite(price)) prices.set(name, price);
          return answer(res.status, text, { "retry-after": res.headers.get("retry-after") ?? "" });
        }
        if (!url.endsWith("/timeseries.get_range")) return http(url, init);

        const params = new URLSearchParams(init.body ?? "");
        const name = rawName(params);
        if (await have(name)) {
          const about = JSON.parse((await o.store.get(`${name}.json`))!.toString("utf8")) as { status: number; warning: string | null };
          const body = await o.store.get(`${name}.jsonl.zst`);
          if (!body) throw new Error(`the saved file ${name} has no data part`);
          out.reused++;
          return answer(about.status, body, about.warning ? { "x-warning": about.warning } : {});
        }
        const price = prices.get(name);
        // 402 stops the collectors at once: they take it for a billing refusal and ask for nothing more.
        if (price === undefined) return answer(402, "refused here: this request was never priced");
        if (!(await o.db.query(`select falcon.reserve_usd($1, $2) as ok`, [o.runId, price]))[0]!.ok) {
          out.refused = true;
          return answer(402, "refused here: the monthly Databento limit is reached");
        }
        const res = await http(url, init);
        if (res.status < 200 || res.status >= 300) {
          // Databento does not bill an answer with an error. A dropped connection may be billed: that stays reserved.
          await o.db.query(`select falcon.release_usd($1, $2)`, [o.runId, price]);
          return res;
        }
        const body = Buffer.from(await res.arrayBuffer());
        out.bought++;
        const warning = res.headers.get("x-warning");
        const about = { request: Object.fromEntries(params), status: res.status, warning, priceUsd: price, runId: o.runId, savedAt: new Date().toISOString(), bytes: body.length, sha256: crypto.createHash("sha256").update(body).digest("hex") };
        try {
          // The description last: a file without one was not saved whole and is not reused.
          await o.store.put(`${name}.jsonl.zst`, body);
          await o.store.put(`${name}.json`, Buffer.from(JSON.stringify(about)));
          kept.set(name, Promise.resolve(true));
        } catch (err) {
          // The data is paid for: the rows are still saved, and the run ends as failed so somebody looks.
          out.notKept.push(`${name}: ${err instanceof Error ? err.message : String(err)}`);
        }
        return answer(res.status, body, warning ? { "x-warning": warning } : {});
      },
    }),
  };
  return out;
}

/** After a run: a file that could not be kept is an error, even though its rows were saved. */
export function assertKept(p: Purchases): void {
  if (p.notKept.length) throw new Error(`${p.notKept.length} paid file(s) could not be saved: ${p.notKept[0]}`);
}
