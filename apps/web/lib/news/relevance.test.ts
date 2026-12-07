import assert from "node:assert/strict";
import test from "node:test";
import { companyAliases, dropMisnamed, firstSentence, headlineKey, isClickbait, isRoundup, misnamedTicker, nameAliases, relevantSymbols } from "./relevance";
import { cleanNewsRows, type NewsRow } from "./store";

const names = new Map([
  ["AMZN", "AMAZON COM INC"],
  ["WMT", "Walmart Inc."],
  ["T", "AT&T INC."],
  ["BAC", "BANK OF AMERICA CORP /DE/"],
  ["IBM", "INTERNATIONAL BUSINESS MACHINES CORP"],
  ["AI", "C3.ai, Inc."],
]);

test("company aliases", () => {
  assert.deepEqual(nameAliases("AMAZON COM INC"), ["amazon"]);
  assert.deepEqual(nameAliases("AT&T INC."), ["at&t"]);
  assert.deepEqual(nameAliases("BANK OF AMERICA CORP /DE/"), ["bank of america"]);
  assert.equal(firstSentence("Amazon said sales rose. SpaceX also launched."), "Amazon said sales rose.");
});

test("an article keeps only the tickers it is about", () => {
  assert.deepEqual(relevantSymbols(["AMZN"], "SpaceX launches 30 more Starlink satellites", "SpaceX said on Friday it launched a batch. Amazon's Kuiper is a rival.", names), []);
  assert.deepEqual(relevantSymbols(["AMZN"], "Sam's Club opens 15 new stores", "The warehouse club, owned by Walmart, plans more.", names), []);
  assert.deepEqual(relevantSymbols(["AMZN", "WMT"], "Walmart CFO expects better years ahead", "Walmart beat and raised again.", names), ["WMT"]);
  assert.deepEqual(relevantSymbols(["AMZN"], "Amazon's AWS signs a new deal", "", names), ["AMZN"]);
  assert.deepEqual(relevantSymbols(["AMZN"], "Retail stocks rise", "Shares of Amazon.com Inc. (NASDAQ:AMZN) rose 2% after the report.", names), ["AMZN"]);
  assert.deepEqual(relevantSymbols(["T"], "AT&T raises its dividend", "", names), ["T"]);
  assert.deepEqual(relevantSymbols(["BAC"], "Bank of America sees a year-end rally", "", names), ["BAC"]);
  assert.deepEqual(relevantSymbols(["IBM"], "IBM shares jump on quantum news", "", names), ["IBM"]);
  // An ordinary-word ticker needs a $ or exchange prefix.
  assert.deepEqual(relevantSymbols(["AI"], "AI stocks sell off as Nvidia slides", "", names), []);
  assert.deepEqual(relevantSymbols(["AI"], "C3.ai beats estimates", "", names), ["AI"]);
  // No known name: kept.
  assert.deepEqual(relevantSymbols(["ZZZZ"], "Something else", "", names), ["ZZZZ"]);
});

test("clickbait and listicle headlines", () => {
  for (const h of [
    "5 Stocks to Buy in 2027",
    "3 Great Robotics Stocks To Own In November 2026",
    "Top 3 Growth Stocks To Watch In November 2026",
    "Should You Buy Nvidia Stock Before Earnings?",
    "Is Bank of America Stock a Buy at 25% Below Its 52-Week High?",
    "The Best AI Stocks to Buy Right Now",
    "This Could Be a Millionaire-Maker Stock",
    "Prediction: This Stock Will Double by 2030",
    "1 No-Brainer Dividend Stock to Buy With $500",
    "Here's Why You Should Retain Doximity Stock in Your Portfolio for Now",
  ]) {
    assert.equal(isClickbait(h), true, h);
  }
  for (const h of [
    "Abeona Therapeutics Acquires Phase 3-Ready APT-1011",
    "Walmart Raises Full-Year Outlook After Strong Quarter",
    "Bank of America Names New CFO",
    "Nvidia Falls 4% as Chip Stocks Slide",
    "Magnificent Seven stocks shed $4 trillion",
    "Why Is Cloudflare Stock Falling on Friday?",
  ]) {
    assert.equal(isClickbait(h), false, h);
  }
});

test("question-style buy and sell teasers", () => {
  for (const h of [
    "Should I Buy DraftKings Stock After Its Fall?",
    "Is It Time To Sell Your Transocean Stock?",
    "Should Investors Hold CSX Stock Despite Its Higher Valuation?",
    "Should Invesco Large Cap Value ETF (PWV) Be on Your Investing Radar?",
    "Should You Still Buy Apple Stock?",
  ]) {
    assert.equal(isClickbait(h), true, h);
  }
  for (const h of ["Should the Fed Cut Rates Again? Powell Weighs In", "CSX Holds Investor Day, Reaffirms Margin Target"]) {
    assert.equal(isClickbait(h), false, h);
  }
});

test("market-mover roundups are dropped", () => {
  for (const h of [
    "Most Active US Stocks by Volume on November 27, 2026",
    "After-Hours Market Movers for Nov. 27, 2026",
    "S&P 500 Gap Movers: Upside and Downside Stocks on November 27, 2026",
    "US Top Gainers and Losers for Nov. 27, 2026 Session",
    "Premarket Movers on Nov. 27: Gainers and Losers",
    "Dow Jones Top Gainers: Amazon, Caterpillar, Cisco Lead Today's US Session",
    "Why Kinetik Shares Are Trading Higher By Over 7%; Here Are 20 Stocks Moving Premarket",
    "Stocks making the biggest moves midday: XP, Newmont, Sandisk & more",
    "New Strong Buy Stocks for November 27th",
  ]) {
    assert.equal(isRoundup(h), true, h);
    assert.equal(isClickbait(h), true, h);
  }
  for (const h of ["Nvidia Shares Move Higher After Earnings", "Caterpillar Gains After Raising Outlook", "Amazon Most Active Buyer of Nuclear Power"]) {
    assert.equal(isRoundup(h), false, h);
  }
});

test("the lead sentence adds tickers only when the headline names none, at most 3", () => {
  const names = new Map([
    ["NVDA", "NVIDIA CORP"],
    ["AMZN", "AMAZON COM INC"],
    ["MSFT", "MICROSOFT CORP"],
    ["GOOGL", "Alphabet Inc."],
    ["GOOG", "Alphabet Inc."],
    ["META", "Meta Platforms, Inc."],
  ]);
  const all = ["AMZN", "GOOG", "GOOGL", "MSFT", "NVDA"];
  assert.deepEqual(
    relevantSymbols(
      all,
      "SpaceX Could Make $50 Billion a Year From AI Data Centers. Nvidia's Biggest Customers Should Pay Attention",
      "Microsoft, Amazon and Alphabet's Google are Nvidia's biggest customers.",
      names,
    ),
    ["NVDA"],
  );
  // No company in the headline: the three the lead names first (output keeps the tag order).
  assert.deepEqual(relevantSymbols([...all, "META"], "Cloud spending keeps climbing", "Meta, Microsoft, Amazon and Alphabet's Google all raised capex.", names), ["AMZN", "MSFT", "META"]);
  assert.deepEqual(relevantSymbols(all, "Cloud spending keeps climbing", "Microsoft raised capex again.", names), ["MSFT"]);
  // Unknown names stay either way.
  assert.deepEqual(relevantSymbols(["NVDA", "AMZN", "ZZZZ"], "Nvidia rallies", "Amazon too.", names), ["NVDA", "ZZZZ"]);
});

test("a unit or brand stands for its parent, and a company name is not a listicle", () => {
  const names = new Map([["GOOGL", "Alphabet Inc."], ["AMZN", "AMAZON COM INC"], ["WMT", "Walmart Inc."], ["FUN", "Six Flags Entertainment Corp"]]);
  assert.deepEqual(relevantSymbols(["GOOGL", "AMZN"], "Waymo recalls 1,200 robotaxis after crashes", "", names), ["GOOGL"]);
  assert.deepEqual(relevantSymbols(["AMZN", "WMT"], "Sam's Club expands same-day delivery", "", names), ["WMT"]);
  assert.deepEqual(relevantSymbols(["AMZN"], "SpaceX launches 30 satellites", "", names), []);
  assert.equal(isClickbait("Six Flags and 4 More Stocks See Action From Activist Investors"), false);
  assert.equal(isClickbait("Three Great Robotics Stocks To Own"), true);
});

test("labelled listicles, income teasers and sponsor plugs", () => {
  for (const h of [
    "Diana Shipping: 3 Key Takeaways for Long-Term Investors",
    "WEX: 3 Key Takeaways for Long-Term Investors",
    "Jensen Is Back: 5 AI Stocks Poised to Soar After Nvidia's Shocking Reversal",
    "A $600,000 Portfolio in Extra Space Storage, Simon Property and Dominion Pays $23,687 a Year in Dividends. Here's What Happens if One Cuts",
    "How Many Shares of Wells Fargo or Bank of America Pay $1,000 a Month in Dividends?",
    "Skip the Doorbusters, Collect the Dividends: $90,000 in Target, Macy's, and Best Buy Pays $2,885 a Year",
    "How to Build Passive Income With REITs",
    "Monthly Income From These Dividend Payers",
    "Wall Street Bulls Look Optimistic About Prologis (PLD): Should You Buy?",
  ]) {
    assert.equal(isClickbait(h), true, h);
  }
  for (const h of [
    "Diana Shipping Reports Third-Quarter Results",
    "Apple Pays Google $20 Billion a Year for Search Default, Court Hears",
    "Nvidia: Revenue Rises 62% on Data Center Demand",
    "Fed Minutes: Officials Split on December Cut",
  ]) {
    assert.equal(isClickbait(h), false, h);
  }
  const hubs = new Map([["HUBS", "HubSpot, Inc."]]);
  const plug = "No more small boy spreadsheets, build your business on the free HubSpot CRM: https://mfmpod.link/hrd For more quality videos subscribe here";
  assert.deepEqual(relevantSymbols(["HUBS"], "Story Of The World's FIRST Self Made Female Billionaire.", plug, hubs), []);
  assert.deepEqual(relevantSymbols(["HUBS"], "Markets wobble", "HubSpot raised its outlook on Tuesday.", hubs), ["HUBS"]);
});

test("read time drops clickbait and repeated headlines, never filings", () => {
  const row = (id: number, headline: string, kind: "news" | "filing" = "news"): NewsRow => ({
    id, kind, symbols: ["X"], headline, summary: "", source: "", url: "", image: "", category: "", publishedAt: "", form: "", items: [], documents: [],
  });
  const out = cleanNewsRows([
    row(1, "New Pacific Announces 2026 AGM Results"),
    row(2, "WEX: 3 Key Takeaways for Long-Term Investors"),
    row(3, "NEW PACIFIC ANNOUNCES  2026 AGM RESULTS"),
    row(4, "8-K: Current report", "filing"),
    row(5, "8-K: Current report", "filing"),
    row(6, "WEX Raises Guidance"),
  ]);
  assert.deepEqual(out.map((r) => r.id), [1, 4, 5, 6]);
  assert.equal(headlineKey("Alvotech’s  Rollout"), "alvotech's rollout");
});

test("comparison, who's-right and what-if teasers", () => {
  for (const h of [
    "Accenture vs. Intuit: Which Technology Stock Is a Better Buy for 2027?",
    "HST or PSA: Which Is the Better Value Stock Right Now?",
    "Better Buy: Nvidia vs. Broadcom",
    "Better Dividend Stock for Retirees: AT&T vs. Sirius XM",
    "Walmart vs. Target: One Has Triple the Dividend, and It's the Better Buy",
    "Walmart and Costco Are Beating the S&P 500 and Nasdaq This Year. Here's the Better Buy for 2027.",
    "AEP or OGE Energy: Only One Gets My Dividend Dollars for the Next 10 Years",
    "Which Gives You More Power Demand, Exelon Or Vistra?",
    "NVDL Vs. NVDX: Choosing The Better Leveraged Nvidia Bet",
    "12 Big Funds Bought Costco Wholesale Last Quarter, While 7 Sold. Who’s Right?",
    "If You Invested $1000 In Walmart Stock 5 Years Ago, You Would Have This Much Today",
    "Here’s How Much You Would Have Made Owning Mastercard Stock In The Last 15 Years",
    "Got $1,400? This 17%-Yielding Dividend Stock Could Pay for Your Netflix Subscription.",
    "Could $5,000 in NuScale Power Stock Set You Up for Life? (Hint: Yes, But There's a Catch)",
    "This Dividend Stock Could Turn a $100,000 Investment Into a $458 Paycheck Every Month",
    "Anthropic Stock Is Now Trading as ANT. Should You Buy Today or Wait?",
  ]) {
    assert.equal(isClickbait(h), true, h);
  }
  for (const h of [
    "AMD Versus NVDA Stock: AMD Is Coming For Nvidia’s AI Crown In 2027, Says Beth Kindig",
    "Merck vs. Pfizer: Court Rules in Keytruda Patent Fight",
    "Which Banks Are Most Exposed to Private Credit?",
    "Walmart Beats Target on Holiday Traffic",
  ]) {
    assert.equal(isClickbait(h), false, h);
  }
});

test("personal-finance stories are dropped, company news that shares their words is not", () => {
  for (const h of [
    "I'm 62 With $1.2 Million Saved. Can I Retire Next Year?",
    "Here's How Much You Need to Retire Comfortably in Every State",
    "My Wife and I Have $800,000 in Our 401(k)s. Are We on Track?",
    "Retirees: Is Now the Time to Ditch S&P 500 Funds?",
    "She Moves $200,000 of Her $900,000 IRA Into a Roth as Morgan Stanley Sees S&P 500 Hitting 8,700",
    "She Picks a Medicare Advantage Plan With Costco’s Name on It, Expecting Familiar Prices to Reach Her Medical Bills",
    "He Lets His Tesla Drive at 93, Trusting the Brand. A $400,000 Crash Judgment Could Reach His Savings",
    "Hold $500,000 of Apple in an IRA and Your Kids Inherit a Tax Bill on Every Dollar",
    "Nvidia's new China threat could reach your 401(k)",
    "When Should You Claim Social Security?",
    "If I Had To Retire Tomorrow, I'd Live Off These 8% Yields",
    "What To Do When You Receive a Student Loan Refinance Offer — The Reddit Solution",
    "Dear Deere Stock Fans, Mark Your Calendars for November 25",
    "‘You Can Tell They’re Lying If Their Mouth Is Moving’: Ramsey Tells Amazon Driver to Settle $24,000 in Debt for Pennies",
    "Amazon may owe you money. Some Arizonans need to act soon",
  ]) {
    assert.equal(isClickbait(h), true, h);
  }
  for (const h of [
    "PHINIA CFO CHRIS GROPP TO RETIRE; GORDON MUIR APPOINTED AS SUCCESSOR",
    "Beachbody Co-Founder And CEO Carl Daikeler Reinstated As Board Chairman; Mark Goldston To Retire November 25",
    "American Express (AXP) Names Sarah Dodds Brown As Legal Chief After Laureen Seeger Retirement",
    "FirstEnergy Corp. Contributes 6,334,459 Common Shares Valued at $299,999,978.24 to Retirement Trust",
    "Weight Watchers Announces Results of Discounted Term Loan Prepayment Solicitation, Retiring $16.3 Million in Debt for $10 Million",
    "Nvidia's $950 billion comeback hides a 2028 retirement test",
    "Roth Capital Maintains Buy on Fluence Energy, Lowers Price Target to $9",
    "UnitedHealth Sinks 14% in a Month on a Medicare Advantage Audit Plan",
    "First Solar Rises as Inflation Reduction Act (IRA) Credits Hold",
    "Needham Maintains Buy on Reddit, Lowers Price Target to $110",
    "Reddit’s Ad Sales Grew 54% as U.S. Daily Users Fell. What’s Doing the Work?",
    "He survived a $10B market cap crash then reinvented his company",
  ]) {
    assert.equal(isClickbait(h), false, h);
  }
});

test("a ticker written as another company's listing does not map to the US company with those letters", () => {
  const listed = new Map([
    ["ROP", "ROPER TECHNOLOGIES INC"],
    ["SHOP", "Shopify Inc."],
    ["MX", "MAGNACHIP SEMICONDUCTOR Corp"],
    ["SQM", "CHEMICAL & MINING CO OF CHILE INC"],
    ["HPQ", "HP INC"],
  ]);
  const roche = "Roche Holding (SWX:ROP) Could Be 53% Below Fair Value As Lupus Approval Lands";
  const lead = "Roche Holding (SWX:ROP) has drawn fresh investor attention after the US FDA approved Gazyva for lupus.";
  // Roche on the Swiss exchange is not ROP (Roper Technologies).
  assert.deepEqual(relevantSymbols(["ROP"], roche, lead, listed), []);
  assert.equal(misnamedTicker(`${roche}\n${lead}`, "ROP", companyAliases("ROP", listed.get("ROP")!)), true);
  assert.deepEqual(dropMisnamed(["ROP", "XYZ"], `${roche}\n${lead}`, listed), ["XYZ"]);
  assert.deepEqual(relevantSymbols(["ROP"], "Roche (ROP) wins approval", "", listed), []);
  // Roper itself, and other ways of writing a US ticker, still count.
  assert.deepEqual(relevantSymbols(["ROP"], "Roper Technologies (NASDAQ:ROP) raises guidance", "", listed), ["ROP"]);
  assert.deepEqual(relevantSymbols(["ROP"], "ROP shares jump after earnings", "", listed), ["ROP"]);
  // The same company on its home exchange is the same company; another company with the letters is not.
  assert.deepEqual(relevantSymbols(["SHOP"], "Shopify (TSX:SHOP) Stock Rises", "", listed), ["SHOP"]);
  assert.deepEqual(relevantSymbols(["MX"], "Earnings Beat Might Change The Case For Investing In Methanex Stock (TSX:MX)", "", listed), []);
  // A US exchange's ticker is the US listing, whatever the name says; a short name that starts the ticker fits.
  assert.deepEqual(relevantSymbols(["SQM"], "Goldman Sachs upgrades Sociedad Quimica Y Minera (NYSE:SQM)", "", listed), ["SQM"]);
  assert.deepEqual(relevantSymbols(["HPQ"], "HP (HPQ) Tops Q4 Earnings and Revenue Estimates", "", listed), ["HPQ"]);
  assert.equal(misnamedTicker("Shopify (TSX:SHOP) Stock Rises", "SHOP", companyAliases("SHOP", "Shopify Inc.")), false);
});

test("a renamed company keeps its ticker under its former or new name", () => {
  const listed = new Map([
    ["FENC", "FENNEC PHARMACEUTICALS INC."],
    ["FOCL", "EDAP TMS SA"],
    ["NN", "NEXTNAV INC."],
    ["ROP", "ROPER TECHNOLOGIES INC"],
    ["MX", "MAGNACHIP SEMICONDUCTOR Corp"],
  ]);
  // Fennec Pharmaceuticals was Adherex Technologies until 2014 (SEC formerNames).
  const fenc = "Wall Street Analysts Predict a 29.13% Upside in Adherex Technologies (FENC): Here's What You Should Know";
  assert.deepEqual(relevantSymbols(["FENC"], fenc, "", listed), ["FENC"]);
  assert.deepEqual(dropMisnamed(["FENC"], fenc, listed), ["FENC"]);
  assert.equal(misnamedTicker("Here's Why Momentum in Adherex Technologies (FENC) Should Keep going", "FENC", companyAliases("FENC", listed.get("FENC")!)), false);
  // NextNav was Spartacus Acquisition Shelf Corp. in 2021.
  const nn = "Wall Street Analysts Predict an 189.62% Upside in Spartacus Acquisition (NN): Here's What You Should Know";
  assert.deepEqual(relevantSymbols(["NN"], nn, "", listed), ["NN"]);
  assert.deepEqual(dropMisnamed(["NN"], nn, listed), ["NN"]);
  // EDAP TMS trades as FOCL under its new name FocalTherics.
  const focl = "FocalTherics (FOCL) Moves to Buy: Rationale Behind the Upgrade";
  assert.deepEqual(relevantSymbols(["FOCL"], focl, "", listed), ["FOCL"]);
  assert.deepEqual(dropMisnamed(["FOCL"], focl, listed), ["FOCL"]);
  // Another company's name or listing is still not these tickers, nor Roper or Magnachip.
  assert.deepEqual(relevantSymbols(["NN"], "Nordic Nanovector (NN) shares fall", "", listed), []);
  assert.deepEqual(dropMisnamed(["ROP"], "Roche Holding (SWX:ROP) Wins FDA Approval", listed), []);
  assert.deepEqual(dropMisnamed(["MX"], "Earnings Beat Might Change The Case For Investing In Methanex Stock (TSX:MX)", listed), []);
});
