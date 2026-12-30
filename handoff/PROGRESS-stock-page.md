# The new stock page and the Falcon Forecast: progress

Task file: `stock-page-v2.md`. Rules: that file, then `features.md`, `C:/Users/zelqd/falcon-worktrees/FT-RULES.md` and `TL-RULES.md`. Nothing is pushed, deployed, bought or applied to the real database. Started 29 December 2026, about 23:15.

## Who does what (branches from `features` ffa4eb3a)

| Part | Branch, worktree | State |
|---|---|---|
| A, the page (without 6) | `stock-page`, falcon-worktrees/tl-main | running |
| A6, "The numbers" | `stock-numbers` 1ccc91d2, falcon-worktrees/tl-fb | done, not merged: waits for A. Then draw `<Numbers readings={numbersOf(pack, place)} />` inside `prices`, and copy the three `numbers.json` from falcon-worktrees/numbers-out into the folders of the same build in apps/web/.data/workflows. New packs have none until the job is on Railway |
| B, the Falcon Forecast | `stock-forecast`, falcon-worktrees/forecast | running |
| C, texts on the other pages (not the company page) | `stock-texts` from `features` 0d4e1c08, falcon-worktrees/ft-b | running |
| D, check | at the end, on `stock-page` | |

`stock-numbers` and `stock-forecast` are merged into `stock-page` when they are ready, and `stock-page` into `features`; then `features-look` in the main folder is moved on (`git -c core.autocrlf=false merge --ff-only features`), so that localhost:3000 shows it.

## What the parts agree on

Both type files are made by both sides with exactly this text (then they merge without a conflict). To change one, tell the orchestrator.

`apps/web/app/app/forecast/types.ts`:

```ts
/** What the page shows of a Falcon Forecast: the locked one, never one that was counted now. */
export type ForecastRow = { name: string; /** As it is written on the page: "$99.4B", "23.7%", "17.1". Null when it is not known. */ last: string | null; low: string; mid: string; high: string; /** "one-time losses left out" */ note?: string };
export type ShownForecast =
  | { none: string }
  | { /** The day whose close it starts from. */ day: string; close: number; months3: number; low: number; mid: number; high: number; /** The day 12 months later. */ until: string; rows: ForecastRow[]; /** One line, numbers only. */ record: string | null };
```

`apps/web/app/app/numbers/types.ts`:

```ts
/** One line of "The numbers". */
export type Reading = {
  name: string;
  /** As it is written: "+7.2%", "43", "0.84x". Null when it is not known. */
  now: string | null;
  /** Its place among all stocks: 0 the lowest, 1 the highest, and in words: "higher than 61 of 100". */
  among: { at: number; words: string } | null;
  /** The middle stock 20 trading days later against similar companies, in percent, and "could be chance", "ahead of the others" or "behind the others". Null with too few cases. */
  later: { percent: number; words: string } | null;
  cases: number;
};
```

- `forecast/read.ts` (part B) has `forecastOf(query, cik): Promise<ShownForecast>`; `numbers/read.ts` (part A6) has `numbersOf(pack, place): Reading[] | null`. Until then the page says "No forecast" and leaves the numbers out.
- `maySeeForecast(user, env)` (part A) is in `lib/auth/price-views.ts`: `FALCON_FORECAST_VIEWS`, `owner` by default, and it needs `maySeePrices` too.
- One heavy thing at a time on this computer (build, whole test run, a count over all stocks): `mkdir C:/Users/zelqd/falcon-worktrees/heavy.lock` first, wait while it is there (at most 10 minutes for somebody else's), `rmdir` after it, also when it failed.

## Decisions

1. The strip with "Test version. Not investment advice." is not in the app any more: the owner had it removed on 29 December. "Stays" in part C is read as: what is there now stays (terms, privacy, agreement). It is not put back.
2. The pack has no high and low, but `falcon.prices` has them. The candles are read from the database on the server, for one stock, when the technical chart is opened, and only with price access.
3. The parts are built at the same time, but merged in the order of the task file, the page first.

4. The Portfolio card (Holdings, Transactions) is a wish of its own and not a part of this task; it is merged into `features` (0d4e1c08) and on localhost.

5. The owner on 30 December: when all of it is finished, push it to GitHub. That is newer than "no push" in the task file. It goes to the branch `features` (origin/features is at 0d4e1c08), not to `main`: a push to `main` starts the deploy, and a deploy was not asked for. Before the push, look through the new commits for secrets and prices again; the repo is public.

6. The numbers: 0 of 74 groups are clear, so today every line says "could be chance"; the wildest tenth is at the edge (-7.5%) and stays so, for day and test were fixed before. A case is one stock and one week. Bonferroni for eight. Officers as none, 1, 2, 3 and more. Method: research/numbers/README.md.

7. The look beside the design (point 7 of the handoff, part D): the page has the design's sizes at 1440. Where they differ, on purpose: the line on the record under the forecast's table, "Dec '23" under the bars, "expected around", and the panel "All events and figures". On a phone the forecast's table has its first column over the others instead of scrolling sideways.
8. What the design does not say, for real data: the square at 3 months stands at its locked price, so the line can have a bend there after the close has moved. A falling forecast has its number under its square. At the bottom or the top of the chart all three numbers stand on one side. The scale never reaches zero. A candle is at most 28 pixels wide. Days more than 330 days old have their year in a card.

## Sentences removed (part C)

Without the company page (part A). "Old words" -> what stands there now. Where nothing follows, it is removed.

**Portfolio, before the first trade**
- "Your line starts with the first trade." -> "No trade yet"
- "No trade yet. A workflow only acts on events that come after it was turned on." -> "No trade yet, waiting for a new event"
- "What you decided on opens at the next market open, if there is room." -> "opens at the next market open if there is room"

**Events**
- "You follow no company, and your workflows hold none now" -> "No followed or held companies"; "Your workflows hold no company now" -> "No held companies"
- "Press Follow on a company's page, in the search at the top or on an event."
- "Switched off now: ..." -> "Off: ..."
- "Falcon could not read which companies you follow or what your workflows hold. Reload ..." and "Falcon could not count in time what your workflows hold, so only companies that you follow are here. ..." -> "Not all here: the followed and held companies could not be read. Reload the page in a moment."
- "Counting what your workflows hold now. This takes a few seconds." -> "Counting"
- "It is the weekend. SEC takes no filings until the next working day." -> "Weekend, no filings"; "It is a holiday. SEC takes no filings today." -> "Holiday, no filings today"
- "Search or pick a date to go further back" -> "Last page" (also on Data)
- In the panel: "Falcon did not keep the text of this filing. Read it at SEC." -> "Text not kept"

**After events like this one (in the panel of an event, and on the company page, which uses the same part)**
- "Companies of a similar size published results 334 times since Jan 2, 2025." -> "Past events: Results, 334 times since Jan 2, 2025" and "Companies: Similar size, under $25 million traded a day"
- "After 20 trading days the middle one was 3.0% behind similar companies, after costs." and "No clear difference to similar companies after 20 trading days." -> the row of 20 days, which has the same words and numbers
- "Percent ahead of similar companies, after costs." -> the table's label "Against similar companies, after costs"
- "Fewer than 30 cases could be counted at companies of a similar size, so these are companies of every size." -> "All sizes, too few of a similar size"; "The size of this company is not known yet, so ..." -> "All sizes, its own not known"
- "Only 12 cases could be counted. That is too few to say what came after them." -> "Cases: 12, too few"
- "How this is counted" with up to seven paragraphs (like a workflow, room for 20, what similar means, how chance is judged) -> "Also in this count", "Costs taken off", "Not counted: Dividends, most companies that failed", "Newest prices"
- The twelve notes on the kinds, such as "Early results and operating numbers are in this count as well." -> a few words, such as "Early results and operating numbers"
- "Falcon reads filings of this kind only since December 2026. That is too short to say what came after them." -> "Too little history, only since December 2026"; the four other reasons in the same way
- "Counting past events..." -> "Counting"

**Buying or shorting by hand, and Your decisions**
- "You expect the price to rise." / "fall." -> "Gains when the price rises" / "falls"
- "Five are a week."
- "One sentence of at least 15 characters. 3 so far." -> "3 of at least 15 characters"; "You see it again when the trade has ended." -> the count of characters
- "from the price it is opened at to the end of a day" -> "from the opening price to a day's close"
- "Falcon does not check this one." -> "Not checked by Falcon"; "Falcon checks it when new data comes and tells you. It does not close the trade." -> "Checked by Falcon, does not close the trade"
- "It opens at the next market open if there is room, and pays the same costs as a workflow's trade. Until that open you can take it back. After that your reason and the time stay as they are." -> "Opens at the next market open, if there is room. Cannot be taken back after that."
- "Saved with your reason. It opens at ... Until then you can take it back." -> "Saved. Opens at ..., if there is room."
- "It is about your reason, not about the money. It cannot be changed later." -> "Cannot be changed later"
- "Falcon asks whether your reason held when its 20 trading days are over." -> "Did your reason hold? Asked after its 20 trading days"
- "The summary comes with 20 finished decisions. You have 1. A decision is finished when ..." -> "Summary after 20 finished and answered decisions, 1 so far"
- "After costs, for each trade. The answers are your own." -> the column "Average result after costs"
- "You took it back on ..., before it was opened. It never was a trade." -> "Taken back on ..., before the open."
- "You see it here when the prices of that day are in."
- "Falcon has no prices of this company now, so this trade cannot be counted." -> "Not counted, no prices of this company now."
- Empty: "Open a company from the search at the top, or an event on the Events page, and press Buy or short. You write down why ..." -> the link "Events"

**Projection record**
- "A good 50% range holds about half of the outcomes, a good 80% range about 8 of 10. Every projection was locked before its outcome was known and never changed: ... The weeks overlap, so they say less than their number suggests." -> "14 weeks since Dec 28, 2026, 1 more missed, overlapping"
- "The simple method takes the last close and how much the stock moved in the last year. Companies that left the market count with their last price. Not known: ..." -> the row "Usual moves" (before: "Simple method") and the column "Left, last price" (before: "Left the market")

**Why did it not buy? (Workflows)**
- "Counting what became of every signal..." -> "Counting"
- "Some signals led to more than one trade, 2 more in all." -> "2 extra trades from the same signals."; "1 more waits for an open to come." -> "1 waiting for an open."
- "The newest 300 are listed. All 404 are counted." -> "Newest 300 of 404"
- "How this is counted" with four paragraphs -> the column "Against the trades, after costs"

**First questions**
- "US companies tell the SEC, the US stock market authority, what happens to them ... Falcon collects this every day." and "A workflow says what to do when something like that happens, and Falcon does it."
- "Three short questions show you how it works. You can skip each of them." -> "Three short questions, then one ready workflow"
- "Choose up to 5, by name or ticker. Falcon then shows you their newest events." and "That is 5. You can follow more later: ..." -> "0 of 5"
- "Falcon shows you one workflow that watches for it." and "The workflow sells after this time."
- The sentences on its past -> the same facts with labels: "Happened", "Last time", "Its trades", "Lost money: 308 of 551", "Worst trade: -43.9%", "Average after costs", "Against similar companies: No clear difference, could be chance"
- "From now on it waits for new events. You see what it does on your Portfolio page. Under Workflows you can look at it, change it or turn it off." -> "Change it or turn it off under Workflows"
- "Under Events you see what companies reported. Under Workflows you say what Falcon should do then." and "Is something wrong, missing or hard to understand? Press Feedback at the bottom of the bar on the left and write it down."

**Workflows**
- Nothing made yet: "Or open a copy of one of these" -> "Examples"
- An empty workflow: "Start with an event, then say what should happen after it." -> "No boxes yet"
- On a phone: "Open it on a larger screen to add, connect or remove boxes." -> "Add and connect boxes on a larger screen"
- Versions: "A change to a workflow that was on starts the next version. The old one keeps its results, and its open trades run to their own end."
- "Its results have to be counted first" (on Turn on) -> "Counting"
- "The newest of 407 trades and 601 other events. All of them are counted." -> "Newest of 407 trades and 601 other events"
- "Nothing new is opened. Open trades run to their own end." -> "Open trades still run."
- "Waits for the next open, which is after the last prices." -> "Waits for the next open."
- "How this is counted": 22 paragraphs -> one list of labels and values (prices, dividends not included, companies that failed, room, assumed costs, what is never traded, limits, similar companies, averages, too few, insiders, buybacks, expected earnings, debt). The list "Where each box gets it" is gone; the boxes with fewer days or no real data are still named.

**Account**
- "You are signed in as X." -> the address; "Read the terms and the privacy page." -> the links "Terms" and "Privacy"
- "At most one in two hours and five a day. The rest waits for the next one. Prices and results stay in Falcon." -> "At most 5 a day"
- "The letter comes on Saturday at 8 in the morning there." -> "Letter on Saturday at 8:00"
- "Saved. You get none of these emails." -> "Saved, all emails off"
- "They only choose the ready workflow that Falcon shows you."

**Testers (owner only)**
- "came back on 3 different days in the last 7" -> "with 3 days of visits in the last 7"
- "Days and times are in UTC. Everything here is deleted after 90 days." -> "UTC, kept 90 days"
- "You, not counted above" -> "You, not counted"; "Has an account and never came" -> "Never came"; "Has no account yet" -> "No account yet"

Nothing to remove: Search, Data, emails (they name companies without a ticker).

**Kept, because it has a legal or safety meaning (the owner decides)**
- Events: "Sorted by fixed rules, not by a person. Some are wrong. Always read the filing."
- After events, and Why did it not buy?: "This is the past. It does not tell what happens next."
- Workflows: "Real end-of-day prices, dividends not included. Past results do not show what happens next."
- Workflows, examples: "An example to learn from, not a recommendation."
- Workflows, from five versions on: "The more versions you try, the more likely one looks good by luck."
- Workflows: "Loss not counted: 3 trades whose company left the market, and what remained is not known."
- Your decisions: "A few trades can be luck, and past results do not show what happens next."
- First questions: "Nothing here is investment advice.", "It shows how Falcon works. It is no advice to buy or sell, and you can turn it off at any time.", "What it did in the past could not be counted right now. It can lose money."
- Analyst: "Analyst is AI and can be wrong."
- Feedback: what is sent with it (account, page, version).
- What cannot be undone: deleting a workflow or the account, closing or taking back a decision, moving old workflows that are on.
- Terms, privacy, the agreement, sign-in and sign-up, the page that stops emails, errors and changes that are not saved: untouched. The words under each email kind stay too: they say what somebody agrees to.
- "Nothing is sent to you and nothing is really traded." in "How this is counted" is now "Real trades: None".

**Also**
- The ticker's style is `.tickerText` in `portfolio.module.css`. The grey box `.ticker` stays there only for the company page (its title and its grey shape): when part A no longer uses it, delete it. In the editor the newest event of a box still says "WENO, Sep 25" on a small white label: that is the legend of the black square, with no name beside it.
- `skipped/SkippedAll.tsx` and `skipped/route.ts` had no caller and are gone. `countAll` in `skipped/count.ts` is now used only by two tests that check the count of all workflows together.

## Still to do
