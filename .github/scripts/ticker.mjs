// The schedule the Ticker workflow (.github/workflows/ticker.yml) keeps:
// each minute it starts (workflow_dispatch, with the job's GITHUB_TOKEN) the
// workflows whose times match, then near the end of its run it starts its
// own successor, passing the last minute it covered so the handoff loses no
// slot. Times are UTC, written like cron (minute hour day-of-month month
// day-of-week; *, */n, a-b, a-b/n and lists).
//
// Why: GitHub's own cron drops or delays most scheduled runs of this repo
// (2026-12: an hourly job got none in 18 hours, a two-hourly one about one a
// day, daily ones 1 to 21 hours late). A workflow_dispatch started with
// GITHUB_TOKEN does start a run (the one event besides repository_dispatch
// that GITHUB_TOKEN may trigger), so this needs no extra credential.
//
// Every job listed here is idempotent: a second run of a slot (the
// workflow's own cron, kept as a fallback, firing late) costs little or
// nothing. Sightings is not listed: each run pays for model calls.

export const TABLE = [
  { workflow: "news-classify.yml", cron: "7,22,37,52 * * * *" },
  { workflow: "chokepoint-ais.yml", cron: "23 * * * *" },
  { workflow: "news-watch.yml", cron: "17 */2 * * *" },
  { workflow: "power-passengers.yml", cron: "25 */3 * * *" },
  { workflow: "calendar-daily.yml", cron: "15 10 * * *" },
  { workflow: "short-interest.yml", cron: "30 11 9-13,24-28 * *" },
  { workflow: "options-daily.yml", cron: "3 22 * * 1-5" },
  { workflow: "options-daily.yml", cron: "30 1 * * 2-6" },
  { workflow: "options-daily.yml", cron: "30 5 * * 2-6" },
  { workflow: "options-daily.yml", cron: "30 12 * * 1-5" },
];

const MINUTE = 60_000;

function field(spec, value, min, max) {
  return spec.split(",").some((part) => {
    const [range, stepText] = part.split("/");
    const step = stepText ? Number(stepText) : 1;
    let lo = min;
    let hi = max;
    if (range !== "*") {
      const [a, b] = range.split("-").map(Number);
      lo = a;
      hi = b ?? (stepText ? max : a);
    }
    return value >= lo && value <= hi && (value - lo) % step === 0;
  });
}

/** Whether a five-field cron matches the UTC minute `at` (ms). Day of month and day of week must both match. Pure. */
export function cronMatches(cron, at) {
  const d = new Date(at);
  const [mi, h, dom, mon, dow] = cron.trim().split(/\s+/);
  return (
    field(mi, d.getUTCMinutes(), 0, 59) &&
    field(h, d.getUTCHours(), 0, 23) &&
    field(dom, d.getUTCDate(), 1, 31) &&
    field(mon, d.getUTCMonth() + 1, 1, 12) &&
    field(dow, d.getUTCDay(), 0, 6)
  );
}

/** The workflows due in the minutes after `from` up to and including `to` (minute starts, ms), each once. Pure. */
export function dueBetween(from, to, table = TABLE) {
  const due = new Set();
  for (let m = from + MINUTE; m <= to; m += MINUTE) {
    for (const row of table) if (cronMatches(row.cron, m)) due.add(row.workflow);
  }
  return [...due];
}

async function dispatch(workflow, inputs) {
  const repo = process.env.GITHUB_REPOSITORY;
  const url = `${process.env.GITHUB_API_URL ?? "https://api.github.com"}/repos/${repo}/actions/workflows/${workflow}/dispatches`;
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { Authorization: `Bearer ${process.env.GITHUB_TOKEN}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" },
        body: JSON.stringify({ ref: process.env.TICKER_REF || "main", ...(inputs ? { inputs } : {}) }),
        signal: AbortSignal.timeout(20_000),
      });
      if (res.status === 204) return true;
      console.log(`${workflow}: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
    } catch (err) {
      console.log(`${workflow}: ${err instanceof Error ? err.message : String(err)}`);
    }
    await new Promise((r) => setTimeout(r, attempt * 5_000));
  }
  return false;
}

const floorMinute = (t) => Math.floor(t / MINUTE) * MINUTE;

async function main() {
  const runMinutes = Number(process.env.TICKER_RUN_MINUTES) || 340;
  const started = Date.now();
  const now = floorMinute(started);
  // Carry on from the predecessor's last minute (at most 30 minutes back); a fresh start covers from now on.
  const since = Date.parse(process.env.TICKER_SINCE ?? "");
  let covered = Number.isFinite(since) && since < now && since >= now - 30 * MINUTE ? floorMinute(since) : now - MINUTE;
  console.log(`ticker: from ${new Date(covered + MINUTE).toISOString()}, for ${runMinutes} minutes`);
  while (Date.now() - started < runMinutes * MINUTE) {
    const current = floorMinute(Date.now());
    if (current > covered) {
      for (const workflow of dueBetween(covered, current)) {
        const ok = await dispatch(workflow);
        console.log(`${new Date(current).toISOString().slice(0, 16)} ${workflow}: ${ok ? "started" : "::warning::could not start"}`);
      }
      covered = current;
    }
    await new Promise((r) => setTimeout(r, floorMinute(Date.now()) + MINUTE + 2_000 - Date.now()));
  }
  const ok = await dispatch("ticker.yml", { since: new Date(covered).toISOString() });
  console.log(ok ? `ticker: successor started (covered to ${new Date(covered).toISOString()})` : "::error::ticker: could not start the successor; the Ticker cron restarts it");
  if (!ok) process.exit(1);
}

if (process.argv[2] === "run") await main();
