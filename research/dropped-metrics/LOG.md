# Progress log

Times are UTC. Run scripts with `node --experimental-transform-types --no-warnings src/<file>` from this folder, one at a time.

- 2026-12-26: read the repo docs. Plan: sampling frame from the XBRL frames API (public float stated in annual reports), filings from SEC submissions and full-text files, matcher in plain TypeScript.
- 01-frame.ts: 4069 companies whose annual report stated a public float of $300M to $10B for some fiscal year from 2017 on (out/frame.csv).
- Matcher development uses a separate set of 65 random companies (dev-ciks.txt, seed 1001). They are excluded from both pilots and from the main run. No prices were looked at.
- Development set: flags are rare, about one release in 100. The 12-release pilot in the brief leaves only 4 releases per company to judge (8 are history), so it may give a handful of flags. DECISION BEFORE THE PILOT: the pilot reads the last 12 releases as asked, and also every release of the same 20 companies back to 2019. The 70% gate is applied to all flags of the 20 companies together (up to 50, drawn at random if there are more).
- Pilot market value: public float in the latest annual report, $300M to $10B. No price source is touched before the preregistration.
- Matcher for pilot round 1 fixed at 7b9c01b60d8da07f (first 16 of SHA-256 over src/lib/html, metrics, releases, flag). On the development set: about 15 flags in 1502 judged releases.
- Pilot round 1 (seed 20260001): 20 companies, 20 flags (4 of them in the last 12 releases), all read. 4 real drops = 20%. GATE FAILED. 13 parser errors, of which 10 are a preliminary results release taken for the quarterly one; 2 renamed (bookings to orders; a table moved inside the supplement); 1 business sold. See out/pilot1-labels.csv.
- Changes for round 2, all from cases in round 1 and in the development set: a release must carry an income statement and a balance sheet or cash flow table; count words are metrics only next to a counting word or heading; more synonyms (bookings and orders, sold and sale, produced and production); a sale of a business or newly shown discontinued operations blocks flags; flagged metrics are looked up in other 8-Ks of the same days and in the 10-Q or 10-K known by entry.
- Second development batch: 80 more random companies (dev2-ciks.txt, seed 1002). After the changes the three development sets together (165 companies, about 3400 judged releases) give under ten flags. Real drops are rare, so 20 companies alone would give two or three flags and the 70% gate would be decided by chance.
- DECISION BEFORE ROUND 2: the first 20 new companies are drawn and reported as the brief asks, then drawing goes on in the same random order until there are at least 25 flags (at most 600 companies). All flags are read. The gate applies to all of them together; doubtful cases count as not real.
- DECISION BEFORE ROUND 2: if the gate passes, the matcher is frozen as it is, and the round 2 companies are part of the main sample (their filings were read, no price or return was seen). Development and round 1 companies stay out.
- Matcher for round 2: 2883844363fa68bf (first 16 of SHA-256 over src/lib/html, metrics, releases, flag, study).
- Pilot round 2 (seed 20260002): stopped once at company 214 by an HTTP 504 from SEC, restarted from the cache after allowing more retries in src/lib/net.ts (matcher files unchanged, hash checked again by 09-pilot-results.ts). 215 companies, 4931 judged releases, 27 flags, all read. 8 real drops = 29.6%. GATE FAILED. First 20 companies: 2 flags, none real. 12 renamed, 3 parser errors, 2 moved to another document, 2 business sold. Three cases are doubtful; counting them as real gives 40.7%.
- SECOND FAILED ROUND: stopped as the brief says. No preregistration, no prices downloaded, no returns, no events.csv. REPORT.md says what went wrong.
- Never run, so untested on real data: src/04-sample.ts to src/08-test.ts and src/lib/prices.ts, written for the main run while round 2 was downloading. src/lib/flag.ts, returns.ts and stats.ts have unit tests (test/).

## How to reproduce

From this folder, one at a time, each with `node --experimental-transform-types --no-warnings`:

1. `src/01-frame.ts` (sampling frame, out/frame.csv)
2. `src/03-pilot.ts 2 25` (round 2: out/pilot2-flags.csv, out/pilot2-companies.csv, out/pilot2-summary.json). Round 1 ran as `src/03-pilot.ts 1` with the earlier matcher 7b9c01b60d8da07f, which was not kept, so its flags cannot be remade; out/pilot1-flags.csv is the record.
3. `python src/label-pilot2.py` (labels given by reading; out/pilot2-labels.csv)
4. `src/09-pilot-results.ts` (all numbers of the report; out/pilot-results.json)
5. Tests: `--test "test/*.test.ts"`
