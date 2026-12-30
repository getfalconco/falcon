import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import zlib from "node:zlib";
import { nyInstant } from "../src/calendar.ts";
import { isKept } from "../src/financials.ts";
import { runPack, type Deps } from "../src/jobs.ts";
import { fetchCache, keepCache, packStore, publishPack, type PackStore } from "../src/pack-store.ts";
import type { Built } from "../src/pack.ts";
import { addCompanies, database, deps, fakeDatabento, memoryStore } from "./helpers.ts";

const DAY = "2026-12-28";
const NOW = nyInstant("2026-12-29", 65);
const folder = () => fs.mkdtempSync(path.join(os.tmpdir(), "store-"));
const whole = Object.fromEntries(["events", "insider", "upcoming", "buyback", "balance"].map((k) => [k, DAY]));

function store(): PackStore & ReturnType<typeof memoryStore> {
  const s = memoryStore();
  return Object.assign(s, { link: async (name: string) => `https://bucket.test/${name}?token=x`, remove: async (names: readonly string[]) => names.forEach((n) => s.files.delete(n)) });
}

/** A database with a price of DAY, a store with a cache in it, and a build that writes what it is told. */
async function setUp(o: { seeded?: boolean } = {}) {
  const { db, owner } = await database();
  await addCompanies(owner, ["AAA"]);
  await owner(`insert into falcon.prices (cik, date, open, high, low, close, volume) values (1, '${DAY}', 10, 10, 10, 10, 1)`);
  const s = store();
  if (o.seeded !== false) {
    const dir = folder();
    fs.writeFileSync(path.join(dir, "seen.txt"), "day 1");
    await keepCache(s, dir);
  }
  const t = { through: { ...whole } as Built["through"], problems: [] as string[], fail: "", n: 0 };
  const build = async ({ out }: { out: string }): Promise<Built> => {
    assert.match(fs.readFileSync(path.join(out, "cache/seen.txt"), "utf8"), /^day 1/);
    fs.appendFileSync(path.join(out, "cache/seen.txt"), "+");
    if (t.fail) throw new Error(t.fail);
    const built = new Date(Date.UTC(2026, 11, 29, 6, t.n++)).toISOString();
    for (const f of ["pack.json", "prices.bin"]) fs.writeFileSync(path.join(out, f), `${f} ${built}`);
    return { built, last: DAY, through: t.through, problems: t.problems };
  };
  const d: Deps = deps(db, fakeDatabento(), { nowMs: NOW, pack: { store: s, build } });
  const runs = () => owner(`select due_for::text as d, status, error from falcon.runs where job = 'pack' order by id`);
  const packs = () => owner(`select last_day::text as day, files from falcon.packs order by built`);
  return { t, d, s, runs, packs, owner };
}

test("the cache comes back as it was, only changes are sent, and what is not needed any more goes", async () => {
  const s = store();
  const [a, b] = [folder(), folder()];
  fs.mkdirSync(path.join(a, "sub"));
  fs.writeFileSync(path.join(a, "one"), "1");
  fs.writeFileSync(path.join(a, "sub/two"), "2");
  fs.writeFileSync(path.join(a, "prices.f64"), "read from the table");
  fs.writeFileSync(path.join(a, "half.part"), "cut off");
  assert.equal(await fetchCache(s, b), false);
  assert.equal((await keepCache(s, a)).files, 2);
  assert.equal(await fetchCache(s, b), true);
  assert.deepEqual([fs.readdirSync(b).sort(), fs.readFileSync(path.join(b, "sub/two"), "utf8")], [["one", "sub"], "2"]);
  fs.writeFileSync(path.join(a, "one"), "changed");
  assert.equal((await keepCache(s, a)).files, 1);
  assert.equal(s.files.size, 3, "two files and the list");
  const [name] = [...s.files.keys()].filter((n) => n.endsWith(".gz"));
  s.files.set(name!, zlib.gzipSync("something else"));
  await assert.rejects(fetchCache(s, folder()), /not whole/);
});

test("the financials' part of a cache is added, and the newer rest in the bucket stays as it is", async () => {
  const s = store();
  const [there, mine] = [folder(), folder()];
  const file = (dir: string, name: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  };
  for (const name of ["filings.ndjson", "balance/notes.json", "balance/statements/2023q1.ndjson"]) file(there, name, "of today");
  await keepCache(s, there);
  for (const name of ["filings.ndjson", "balance/notes.json", "balance/statements/2023q1.ndjson"]) file(mine, name, "of last week");
  for (const name of ["balance/statements/2022q4.ndjson", "balance/figures/2023q1.ndjson"]) file(mine, name, `new ${name}`);
  assert.equal((await keepCache(s, mine, isKept)).files, 2);
  const back = folder();
  await fetchCache(s, back);
  const read = (name: string) => fs.readFileSync(path.join(back, name), "utf8");
  assert.deepEqual(["filings.ndjson", "balance/notes.json", "balance/statements/2023q1.ndjson"].map(read), Array(3).fill("of today"));
  assert.deepEqual(["balance/statements/2022q4.ndjson", "balance/figures/2023q1.ndjson"].map(read), ["new balance/statements/2022q4.ndjson", "new balance/figures/2023q1.ndjson"]);
});

test("a cache that is cut off while it is sent leaves the last one usable", async () => {
  const s = store();
  const dir = folder();
  fs.writeFileSync(path.join(dir, "one"), "1");
  await keepCache(s, dir);
  fs.writeFileSync(path.join(dir, "one"), "changed");
  const put = s.put;
  s.put = async (n, b) => (n === "cache/list.json" ? Promise.reject(new Error("cut off")) : put(n, b));
  await assert.rejects(keepCache(s, dir), /cut off/);
  const back = folder();
  await fetchCache(s, back);
  assert.equal(fs.readFileSync(path.join(back, "one"), "utf8"), "1");
});

test("the newest day is made once, with a link to each file", async () => {
  const { d, s, runs, packs } = await setUp();
  await runPack(d);
  await runPack(d);
  assert.deepEqual(await runs(), [{ d: DAY, status: "ok", error: null }]);
  const [p] = await packs();
  assert.deepEqual([p.day, p.files.map((f: { name: string }) => f.name)], [DAY, ["pack.json", "prices.bin"]]);
  const at = p.files[0].url.slice("https://bucket.test/".length).split("?")[0];
  assert.match(zlib.gunzipSync(s.files.get(at)!).toString(), /^pack\.json 2026/);
});

test("a kind that is behind: the pack is published, the run counts as failed, and the same pack is not sent twice", async () => {
  const { t, d, runs, packs } = await setUp();
  t.through = { ...whole, insider: "2026-12-23", balance: null };
  for (let i = 0; i < 2; i++) await runPack(d);
  assert.equal((await packs()).length, 1);
  assert.deepEqual((await runs()).map((r) => [r.status, r.error]), Array(2).fill(["failed", "insider ends on 2026-12-23; balance is missing"]));
  t.through = whole;
  await runPack(d);
  assert.equal((await packs()).length, 2);
  assert.equal((await runs()).at(-1)!.status, "ok");
});

test("the numbers of all stocks are counted from the finished pack; when they fail, the pack goes out all the same and the run says so", async () => {
  const { d, runs, packs, owner } = await setUp();
  let fail = true;
  d.pack!.numbers = async (dir) => {
    assert.match(fs.readFileSync(path.join(dir, "pack.json"), "utf8"), /^pack\.json 2026/);
    if (fail) throw new Error("too few days");
    fs.writeFileSync(path.join(dir, "numbers.json"), "{}");
    return DAY;
  };
  await runPack(d);
  assert.deepEqual([(await runs()).map((r) => [r.status, r.error]), (await packs()).length], [[["failed", "numbers is missing; numbers: too few days"]], 1]);
  fail = false;
  await runPack(d);
  assert.equal((await runs()).at(-1)!.status, "ok");
  assert.deepEqual((await packs()).at(-1)!.files.map((f: { name: string }) => f.name), ["pack.json", "prices.bin", "numbers.json"]);
  assert.equal((await owner(`select through->>'numbers' as n from falcon.packs order by built desc limit 1`))[0]!.n, DAY);
});

test("a build that fails publishes nothing, but what was read stays; after eight tries it rests until the next day", async () => {
  const { t, d, s, runs, packs } = await setUp();
  t.fail = "the table did not answer";
  for (let i = 0; i < 10; i++) await runPack(d);
  assert.deepEqual([(await runs()).length, (await packs()).length], [8, 0]);
  const back = folder();
  await fetchCache(s, back);
  assert.equal(fs.readFileSync(path.join(back, "seen.txt"), "utf8"), "day 1++++++++");
});

test("without a first pack nothing is built from zero", async () => {
  const { d, s, runs } = await setUp({ seeded: false });
  await runPack(d);
  assert.match((await runs())[0]!.error, /by hand/);
  assert.equal(s.files.size, 0);
});

test("two packs are kept, in the table and in the bucket", async () => {
  const { d, s, packs } = await setUp();
  const dir = folder();
  for (let i = 1; i <= 3; i++) {
    fs.writeFileSync(path.join(dir, "pack.json"), `${i}`);
    await publishPack(d.db, s, dir, { built: `2026-12-0${i}T06:00:00.000Z`, last: `2026-12-0${i}`, through: whole, problems: [] });
  }
  assert.deepEqual((await packs()).map((p) => p.day), ["2026-12-02", "2026-12-03"]);
  assert.deepEqual([...s.files.keys()].filter((n) => n.startsWith("packs/")), ["packs/2026-12-02T06-00-00-000Z/pack.json.gz", "packs/2026-12-03T06-00-00-000Z/pack.json.gz"]);
});

test("a link is asked for one file, and the key is in no address", async () => {
  const asked: Array<[string, string, string]> = [];
  const s = packStore("https://project.test/", "service-secret", (async (url: string, init: RequestInit) => {
    asked.push([init.method!, url, String(init.body)]);
    return new Response(JSON.stringify({ signedURL: "/object/sign/workflow-packs/a.gz?token=t" }));
  }) as typeof fetch);
  assert.equal(await s.link("a.gz", 60), "https://project.test/storage/v1/object/sign/workflow-packs/a.gz?token=t");
  await s.remove(["a.gz"]);
  await s.remove([]);
  assert.deepEqual(asked, [["POST", "https://project.test/storage/v1/object/sign/workflow-packs/a.gz", '{"expiresIn":60}'], ["DELETE", "https://project.test/storage/v1/object/workflow-packs", '{"prefixes":["a.gz"]}']]);
  assert.ok(asked.every(([, url]) => !url.includes("secret")));
});
