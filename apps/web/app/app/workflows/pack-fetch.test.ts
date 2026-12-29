import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { gzipSync } from "node:zlib";
import { packFolder, packKeeper } from "./pack-fetch";

const A = "2026-12-28T06:10:00.000Z";
const B = "2026-12-29T06:10:00.000Z";
const C = "2026-12-30T06:10:00.000Z";
const D = "2026-12-31T06:10:00.000Z";
const HOUR = 3_600_000;

/** A folder with pack A in it, a bucket, and a clock. */
function setUp(mine: string | null = A, patience?: number) {
  const root = mkdtempSync(path.join(os.tmpdir(), "packs-"));
  if (mine) writeFileSync(path.join(root, "pack.json"), JSON.stringify({ built: mine }));
  const bucket = new Map<string, Buffer>();
  const t = { root, bucket, row: undefined as undefined | Awaited<ReturnType<Parameters<typeof packKeeper>[0]["newest"]>>, now: 1e12, fetched: 0, looked: 0, wrong: "", down: false, hold: Promise.resolve() };
  const publish = (built: string) => {
    const files = Object.entries({ "pack.json": JSON.stringify({ built }), "prices.bin": `prices of ${built}` }).map(([name, text]) => {
      const url = `https://bucket.test/${built}/${name}?token=secret`;
      bucket.set(url, gzipSync(text));
      return { name, url, sha256: createHash("sha256").update(text).digest("hex"), bytes: Buffer.byteLength(text) };
    });
    t.row = { built, files };
  };
  const folder = packKeeper({
    root,
    patience,
    now: () => t.now,
    newest: async () => {
      t.looked++;
      if (t.down) throw new Error("connect postgres://user:secret@db failed");
      return t.row;
    },
    check: async (f) => assert.notEqual(JSON.parse(readFileSync(path.join(f, "pack.json"), "utf8")).built, t.wrong, "wrong inside"),
    http: (async (url: string) => {
      t.fetched++;
      await t.hold;
      const body = bucket.get(url);
      return body ? new Response(new Uint8Array(body)) : new Response("no", { status: 404 });
    }) as typeof fetch,
  });
  /** Asks, lets the fetch in the background end, and asks again. */
  const settle = async () => {
    await folder();
    for (let quiet = 0; quiet < 5; quiet = readdirSync(root).some((n) => n.endsWith(".part")) ? 0 : quiet + 1) await new Promise((r) => setTimeout(r, 20));
    return path.basename(await folder());
  };
  return { t, publish, folder, settle, base: path.basename(root) };
}
const name = (built: string) => `pack-${built.replace(/[:.]/g, "-")}`;
/** What was said in the log meanwhile. */
async function logged(work: () => Promise<unknown>): Promise<string> {
  const real = console.error;
  const said: string[] = [];
  console.error = (...a: unknown[]) => void said.push(a.join(" "));
  await work().finally(() => (console.error = real));
  return said.join("\n");
}

test("the first to ask gets the newer pack, which is in a folder of its own", async () => {
  const { t, publish, folder, base } = setUp();
  publish(B);
  const both = await Promise.all([folder(), folder()]);
  assert.deepEqual(both.map((f) => path.basename(f)), [name(B), name(B)]);
  assert.deepEqual([t.looked, t.fetched], [1, 2]);
  assert.equal(readFileSync(path.join(t.root, name(B), "prices.bin"), "utf8"), `prices of ${B}`);
  assert.ok(existsSync(path.join(t.root, "pack.json")), "the old one is still there");
  assert.deepEqual(readdirSync(t.root).filter((n) => n.endsWith(".part")), []);
  assert.notEqual(base, name(B));
});

test("who has waited long enough gets the old pack, and the next one the newer", async () => {
  const { t, publish, folder, settle } = setUp(A, 30);
  publish(B);
  let go = () => {};
  t.hold = new Promise((resolve) => (go = resolve));
  assert.equal(await folder(), t.root);
  go();
  assert.equal(await settle(), name(B));
});

test("it looks every ten minutes at most, and fetches nothing that is not newer", async () => {
  const { t, publish, folder, settle } = setUp(C);
  publish(B);
  await settle();
  for (let i = 0; i < 5; i++) await folder();
  assert.deepEqual([t.looked, t.fetched], [1, 0]);
  t.now += HOUR;
  await settle();
  assert.deepEqual([t.looked, t.fetched], [2, 0]);
});

test("a file that is damaged, missing or not as described leaves the old pack, and no address in the log", async () => {
  for (const spoil of ["damaged", "missing", "described", "database"]) {
    const { t, publish, settle, base } = setUp();
    publish(B);
    const [url] = [...t.bucket.keys()].slice(1);
    if (spoil === "damaged") t.bucket.set(url, gzipSync("prices of nobody at any time at"));
    if (spoil === "missing") t.bucket.delete(url);
    if (spoil === "described") t.wrong = B;
    if (spoil === "database") t.down = true;
    const said = await logged(async () => assert.equal(await settle(), base, spoil));
    assert.match(said, /keeps its data/, spoil);
    assert.doesNotMatch(said, /secret|https|postgres/, spoil);
    assert.deepEqual(readdirSync(t.root), ["pack.json"], spoil);
  }
});

test("one that was not as described is not fetched again, the next one is", async () => {
  const { t, publish, settle, base } = setUp();
  publish(B);
  t.wrong = B;
  await logged(settle);
  const before = t.fetched;
  t.now += HOUR;
  assert.equal(await settle(), base);
  assert.equal(t.fetched, before);
  publish(C);
  t.now += HOUR;
  assert.equal(await settle(), name(C));
});

test("the pack before the newest stays for whoever reads it, older ones go", async () => {
  const { t, publish, settle } = setUp();
  for (const built of [B, C, D]) {
    publish(built);
    t.now += HOUR;
    assert.equal(await settle(), name(built));
  }
  assert.deepEqual(readdirSync(t.root).filter((n) => n !== "pack.json").sort(), [name(C), name(D)]);
});

test("with nothing to read at all it waits for the fetch, however long", async () => {
  const { t, publish, folder } = setUp(null, 1);
  publish(B);
  t.hold = new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(await folder(), path.join(t.root, name(B)));
});

test("names and links that are not as expected are not used", async () => {
  for (const change of [{ name: "../x.json" }, { url: "http://bucket.test/x" }, { bytes: 1e9 }]) {
    const { t, publish, settle, base } = setUp();
    publish(B);
    Object.assign(t.row!.files[0], change);
    await logged(async () => assert.equal(await settle(), base));
    assert.equal(t.fetched, 0);
  }
});

test("a folder that somebody chose, or no database: nothing is looked for", async () => {
  const { FALCON_WORKFLOW_DATA: data, FALCON_READER_DATABASE_URL: url } = process.env;
  const never = async () => assert.fail("read");
  try {
    delete process.env.FALCON_READER_DATABASE_URL;
    assert.equal(await packFolder("here", never), "here");
    process.env.FALCON_READER_DATABASE_URL = "postgres://nobody@127.0.0.1:1/none";
    process.env.FALCON_WORKFLOW_DATA = "chosen";
    assert.equal(await packFolder("chosen", never), "chosen");
  } finally {
    for (const [k, v] of Object.entries({ FALCON_WORKFLOW_DATA: data, FALCON_READER_DATABASE_URL: url })) v === undefined ? delete process.env[k] : (process.env[k] = v);
  }
});
