# Today brief: three examples from real data

Generated locally on 2026-12-10 with `pnpm --filter engine today-brief -- --replay --no-store --json --at <instant>`: real Supabase data read only (news_processing, the calendar), Yahoo index closes and 5-minute bars for the replayed instant, one claude-haiku-5-5 call each (prompt brief-v1, effort low, thinking off, JSON schema output). Nothing was stored. The final text below is the saved model output assembled by the committed code (no further model calls).

The model writes templates with {placeholders} only; code fills every number and every comparison word (bold below). A section that fails the validator (digits, unknown placeholders, advice or comparison words, more than two sentences, too long) falls back to its code template, marked "template".

Model calls for this work: 6 in all, $0.00509 together (two early prompt iterations, one call that spent its whole budget thinking and returned nothing, then these three final runs). The three below cost $0.00045, $0.00063 and $0.00064.

Each brief carries up to six candidate stories so a reader's holdings can be promoted; a reader without holdings sees the first three (a, b, c). Part d (the portfolio line) is built in the browser per reader and is not part of the shared brief.

## Pre-market (replayed at 2026-12-10 8:45 AM ET)

Pre-market · Updated 8:45 AM ET · source: mixed · 136 words (market line, first three stories, calendar) · 2788 input / 339 output tokens, $0.00045

### Final text

The **S&P 500** **was little changed**, the **Nasdaq-100** **rose 0.6%** and the **Russell 2000** **rose 0.7%** **as of yesterday's close**; the **10-year yield** **fell 7 basis points to 4.94%** and the **VIX** **fell 1.1 points to 20.73**, after **the CPI inflation report** came **out at 8:30 AM ET**.

- [a, template, news:144470046] **Adobe** (ADBE) reported quarterly results; the stock **has not traded since the news**. Also affected: **MSFT (peer) and SAP (peer)**.
- [b, template, news:144469892] **Broadcom** (AVGO) reported quarterly results that **beat expectations**; the stock **has not traded since the news**. Also affected: **GFS (supplier) and NVDA (competitor)**.
- [c, template, news:144470167] **J M Smucker** (SJM) announced a debt financing; the stock **has not traded since the news**. Also affected: **WMT (customer) and KDP (competitor)**.

**Today**

Earnings: **CIEN** before the open (Falcon expects **9.8%**, options imply **12.2%**) and **COST** after the close (Falcon expects **2.4%**, options imply **3.2%**).

Validator notes: story a: more than 35 words; story b: comparison word "higher" (must come from a placeholder); story c: more than 35 words; 136 words (more than 130)

### Raw model output (template)

```json
{
  "market": "The {spx} {spx_move}, the {ndx} {ndx_move} and the {rut} {rut_move} {market_basis}; the {ten_year} {ten_year_move} and the {vix} {vix_move}, after {macro} came {macro_when}.",
  "stories": [
    {
      "id": "a",
      "text": "{a_company} (ADBE) posted record results for its fiscal year and guided next-year revenue to a range with slower recurring revenue growth. The stock {a_reaction}, and {a_also} are also exposed."
    },
    {
      "id": "b",
      "text": "{b_company} (AVGO) reported quarterly revenue and AI semiconductor revenue that {b_vs}, and guided next-quarter revenue higher. The stock {b_reaction}, and {b_also} are also exposed."
    },
    {
      "id": "c",
      "text": "J M Smucker (SJM) announced the results of a tender offer, accepting portions of several senior notes for cash purchase. The stock {c_reaction}, and {c_also} are also exposed."
    }
  ]
}
```

### Facts the model read (digit-free)

```json
{
  "edition": "Pre-market",
  "market": {
    "basis": "{market_basis}",
    "all_indexes": "{indexes_direction}",
    "indexes": [
      {
        "name": "{spx}",
        "move": "{spx_move}",
        "direction": "flat"
      },
      {
        "name": "{ndx}",
        "move": "{ndx_move}",
        "direction": "up"
      },
      {
        "name": "{rut}",
        "move": "{rut_move}",
        "direction": "up"
      }
    ],
    "ten_year": {
      "name": "{ten_year}",
      "move": "{ten_year_move}",
      "direction": "down"
    },
    "vix": {
      "name": "{vix}",
      "move": "{vix_move}",
      "direction": "down"
    }
  },
  "macro_release": {
    "name": "{macro}",
    "when": "{macro_when}",
    "status": "released",
    "result": null,
    "compared_with": null
  },
  "market_placeholders": {
    "{market_basis}": "as of yesterday's close",
    "{spx}": "S&P [number]",
    "{spx_move}": "was little changed",
    "{ndx}": "Nasdaq-[number]",
    "{ndx_move}": "rose [number]",
    "{rut}": "Russell [number]",
    "{rut_move}": "rose [number]",
    "{indexes_direction}": "were mixed",
    "{ten_year}": "[number]-year yield",
    "{ten_year_move}": "fell [number] basis points to [number]",
    "{vix}": "VIX",
    "{vix_move}": "fell [number] points to [number]",
    "{macro}": "the CPI inflation report",
    "{macro_when}": "out at [number]:[number] AM ET"
  },
  "quiet_day": false,
  "stories": [
    {
      "id": "a",
      "company": "{a_company}",
      "ticker": "ADBE",
      "event_type": "earnings result",
      "headline": "Adobe Closes FY[number] With Record Revenue and Operating Cash Flow",
      "what_happened": "Adobe posted record FY[number] results and guided FY[number] revenue to [number] to [number] with slower ARR growth.",
      "against_expectations": null,
      "market_reaction": "{a_reaction}",
      "also_affected": "{a_also}",
      "placeholders": {
        "{a_company}": "Adobe",
        "{a_reaction}": "has not traded since the news",
        "{a_also}": "MSFT (peer) and SAP (peer)"
      }
    },
    {
      "id": "b",
      "company": "{b_company}",
      "ticker": "AVGO",
      "event_type": "earnings result",
      "headline": "Broadcom Inc. Announces Fourth Quarter and Fiscal Year [number] Financial Results and Quarterly Dividend",
      "what_happened": "Q[number] revenue of [number] and AI semiconductor revenue of [number] topped guidance; Q[number] revenue guided to [number].",
      "against_expectations": "{b_vs}",
      "market_reaction": "{b_reaction}",
      "also_affected": "{b_also}",
      "placeholders": {
        "{b_company}": "Broadcom",
        "{b_vs}": "beat expectations",
        "{b_reaction}": "has not traded since the news",
        "{b_also}": "GFS (supplier) and NVDA (competitor)"
      }
    },
    {
      "id": "c",
      "company": "{c_company}",
      "ticker": "SJM",
      "event_type": "debt financing",
      "headline": "How Raised Earnings Guidance Will Impact Smucker Stock Investors",
      "what_happened": "Smucker announced tender offer results, accepting portions of its [number], [number], [number] and [number] senior notes for cash purchase.",
      "against_expectations": null,
      "market_reaction": "{c_reaction}",
      "also_affected": "{c_also}",
      "placeholders": {
        "{c_company}": "J M Smucker",
        "{c_reaction}": "has not traded since the news",
        "{c_also}": "WMT (customer) and KDP (competitor)"
      }
    }
  ]
}
```

### Facts object (stored with the brief; placeholder values filled by code)

```json
{
  "v": 1,
  "promptVersion": "brief-v1",
  "edition": "premarket",
  "editionLabel": "Pre-market",
  "key": "premarket:2026-12-10",
  "asOf": "2026-12-10T13:45:00.000Z",
  "market": {
    "basis": "previous_close",
    "asOfMs": 1796850000000,
    "indexes": {
      "spx": {
        "level": 7258.06982421875,
        "changePct": 0.013638351555922412
      },
      "ndx": {
        "level": 26852.439453125,
        "changePct": 0.603410496439083
      },
      "rut": {
        "level": 2734.860107421875,
        "changePct": 0.6762446117430709
      }
    },
    "tenYear": {
      "level": 4.936999797821045,
      "changeBp": -6.700038909912109
    },
    "vix": {
      "level": 20.729999542236328,
      "change": -1.1000003814697266
    },
    "source": "Yahoo Finance chart",
    "label": "as of yesterday's close"
  },
  "macro": {
    "id": "macro:cpi:2026-12-10",
    "name": "CPI inflation report",
    "release": "cpi",
    "date": "2026-12-10",
    "atMs": 1796909400000,
    "timeLabel": "8:30 AM ET",
    "actual": null,
    "consensus": null,
    "prior": null,
    "unit": "",
    "released": true,
    "comparison": null
  },
  "stories": [
    {
      "storyId": "news:144470046",
      "members": [
        "news:144470986",
        "news:144470988",
        "news:144470043",
        "filing:1079634326000177",
        "news:144470044",
        "news:144470016",
        "news:144470046",
        "news:144470820",
        "news:144470989",
        "news:144473414",
        "news:144476576",
        "news:144500105",
        "news:144479802",
        "news:144500106"
      ],
      "ticker": "ADBE",
      "company": "Adobe",
      "eventType": "earnings_result",
      "eventAt": "2026-12-09T21:05:00.000Z",
      "headline": "Adobe Closes FY26 With Record Revenue and Operating Cash Flow",
      "whatIsNew": "Adobe posted record FY26 results and guided FY27 revenue to $27.90 billion to $28.10 billion with slower ARR growth.",
      "verdict": "no_expectation",
      "move": null,
      "traded": false,
      "ripple": null,
      "tickers": [
        "ADBE",
        "DOCU",
        "ADSK",
        "BRZE",
        "DBX",
        "ORCL",
        "MSFT",
        "SAP",
        "KRC",
        "ANT",
        "PLTR",
        "CRWD",
        "SHOP"
      ],
      "tier": 2,
      "score": 0.015,
      "id": "a"
    },
    {
      "storyId": "news:144469892",
      "members": [
        "news:144469890",
        "news:144469892",
        "filing:1173016826000089",
        "news:144469887",
        "news:144469888",
        "news:144470550",
        "news:144470817",
        "news:144476415",
        "news:144476418",
        "news:144476416",
        "news:144499949",
        "news:144499947",
        "news:144499948"
      ],
      "ticker": "AVGO",
      "company": "Broadcom",
      "eventType": "earnings_result",
      "eventAt": "2026-12-09T21:15:00.000Z",
      "headline": "Broadcom Inc. Announces Fourth Quarter and Fiscal Year 2026 Financial Results and Quarterly Dividend",
      "whatIsNew": "Q4 revenue of $35.4 billion and AI semiconductor revenue of $22.3 billion topped guidance; Q1 revenue guided to $38.7 billion.",
      "verdict": "above",
      "move": null,
      "traded": false,
      "ripple": null,
      "tickers": [
        "AVGO",
        "TSM",
        "AMKR",
        "ASX",
        "NVDA",
        "AMD",
        "INTC",
        "HPE",
        "FTNT",
        "SYNA",
        "GFS",
        "SKHY",
        "MU"
      ],
      "tier": 2,
      "score": 0.015,
      "id": "b"
    },
    {
      "storyId": "news:144470167",
      "members": [
        "news:144470167"
      ],
      "ticker": "SJM",
      "company": "J M Smucker",
      "eventType": "debt_financing",
      "eventAt": "2026-12-09T21:12:59.000Z",
      "headline": "How Raised Earnings Guidance Will Impact Smucker Stock Investors",
      "whatIsNew": "Smucker announced tender offer results, accepting portions of its 2050, 2045, 2035 and 2030 senior notes for cash purchase.",
      "verdict": "no_expectation",
      "move": null,
      "traded": false,
      "ripple": null,
      "tickers": [
        "SJM",
        "WMT",
        "KDP"
      ],
      "tier": 2,
      "score": 0.015,
      "id": "c"
    }
  ],
  "quiet": false,
  "next": {
    "heading": "Today",
    "multiDay": false,
    "earnings": [
      {
        "ticker": "CIEN",
        "date": "2026-12-10",
        "time": "before_open",
        "falcon": 0.09828468172666523,
        "options": 0.12191029357686524
      },
      {
        "ticker": "COST",
        "date": "2026-12-10",
        "time": "after_close",
        "falcon": 0.023714161776160834,
        "options": 0.032094404548889476
      }
    ],
    "earningsMore": false,
    "macro": [],
    "lockups": [],
    "index": []
  },
  "tickerStories": [
    {
      "ticker": "VRA",
      "storyId": "filing:1162828026078294",
      "headline": "VRA 8-K: Results of Operations. VERA BRADLEY ANNOUNCES THIRD QUARTER FISCAL YEAR 2027 RESULTS"
    },
    {
      "ticker": "BRKH",
      "storyId": "news:8878998",
      "headline": "Burtech Acquisition Corp. II (Nasdaq: BRKH) and Lia Invest, LLC (To Be Renamed Power Upp Holdings, LLC) Announce a Definitive Merger Agreement to Create Power Upp Inc."
    },
    {
      "ticker": "LVWR",
      "storyId": "filing:1189879526000141",
      "headline": "LVWR 8-K: Entry into a Material Agreement; Bankruptcy or Receivership; Acceleration of a Financial Obligation. LiveWire Group Commences Voluntary Chapter 11 Cases to Conduct Court-Supervised Sale Process"
    },
    {
      "ticker": "HOFT",
      "storyId": "filing:1117184326007985",
      "headline": "HOFT 8-K: Results of Operations. Hooker Furnishings Reports Fourth Consecutive Profitable Quarter"
    },
    {
      "ticker": "BIRK",
      "storyId": "news:144500370",
      "headline": "BIRKENSTOCK REPORTS FISCAL 2026 RESULTS; REVENUE GROWTH OF 15% IN CONSTANT CURRENCY (12% REPORTED) AND ADJUSTED EBITDA OF EUR 728 MILLION, AHEAD OF GUIDANCE; SETS FISCAL 2027 TARGETS"
    },
    {
      "ticker": "DLTH",
      "storyId": "news:144499033",
      "headline": "Duluth Holdings Inc. Announces Third Quarter 2026 Financial Results"
    },
    {
      "ticker": "CRVO",
      "storyId": "news:144500180",
      "headline": "CervoMed Announces Positive Topline Results from an Exploratory Phase 2a Clinical Trial of Neflamapimod in Recovery from Acute Ischemic Stroke"
    },
    {
      "ticker": "CORZ",
      "storyId": "news:144481445",
      "headline": "Core Scientific Stock Turns To AI Data Centers With $1.125b Bridge Loan"
    },
    {
      "ticker": "RIVN",
      "storyId": "news:144480697",
      "headline": "Rivian Automotive Plans Driverless Uber Launch in 2028, Hands-Free Rollout Next Week"
    },
    {
      "ticker": "BMY",
      "storyId": "news:8877331",
      "headline": "Bristol Myers Squibb reportedly close to $2B acquisition of blood cancer biotech"
    },
    {
      "ticker": "META",
      "storyId": "news:144476420",
      "headline": "Meta Faces UK Antitrust Probe Over Alleged Restrictions on Rival AI Assistants in WhatsApp"
    },
    {
      "ticker": "DLR",
      "storyId": "news:144476647",
      "headline": "NEXTDC shares surge as board says Goodman-led stake undervalues company"
    },
    {
      "ticker": "IMMP",
      "storyId": "news:144473660",
      "headline": "Immutep Announces Final Overall Survival Results Reinforcing the Potential of Chemo-Free Therapy in First-Line PD-L1 Negative Head and Neck Cancer"
    },
    {
      "ticker": "CVX",
      "storyId": "news:144473161",
      "headline": "Chevron Plans to Hold Its Permian Output Flat Through the 2030s"
    },
    {
      "ticker": "BRT",
      "storyId": "news:144472615",
      "headline": "BRT Apartments Corp. Announces Quarterly Dividend, Stock Repurchase Program Replenishment, and Dividend Reinvestment Plan Suspension"
    },
    {
      "ticker": "PNW",
      "storyId": "news:144471362",
      "headline": "Pinnacle West Declares Quarterly Dividend"
    },
    {
      "ticker": "UPLD",
      "storyId": "filing:1150515526000089",
      "headline": "UPLD 8-K: Delisting or Listing Rule Notice. Upland Software Announces Intent to Voluntarily Delist Common Stock from Nasdaq and Intends to Seek Quotation on the OTCQB Market"
    },
    {
      "ticker": "RUBI",
      "storyId": "filing:1117184326007980",
      "headline": "RUBI 6-K: Report of a Foreign Issuer. Rubico Inc. Announces Pricing of $3.0 Million Underwritten Offering"
    },
    {
      "ticker": "BMA",
      "storyId": "filing:1110465926135996",
      "headline": "BMA 6-K: Report of a Foreign Issuer. REPORT OF FOREIGN PRIVATE ISSUER"
    },
    {
      "ticker": "IMA",
      "storyId": "filing:1119312526492219",
      "headline": "IMA 8-K: Other Events (ImageneBio, Inc.)"
    },
    {
      "ticker": "EXOD",
      "storyId": "filing:1119312526492213",
      "headline": "EXOD 8-K: Director or Officer Change (Exodus Movement, Inc.)"
    },
    {
      "ticker": "INTC",
      "storyId": "news:144470921",
      "headline": "Intel Sees AI CPU Demand Surge, but Supply Constraints Threaten 2027 Growth"
    },
    {
      "ticker": "MU",
      "storyId": "news:144470872",
      "headline": "Stock Market Today, Dec. 9: Micron Jumps as CHIPS Act Buyback Restriction Expires"
    },
    {
      "ticker": "WFG",
      "storyId": "filing:1119312526492199",
      "headline": "WFG 6-K: Report of a Foreign Issuer. WEST FRASER ANNOUNCES 2027 GUIDANCE AND DECLARES DIVIDEND"
    },
    {
      "ticker": "MWH",
      "storyId": "filing:1119312526492198",
      "headline": "MWH 424B4: Final Prospectus for an Offering (SOLV Energy, Inc.)"
    },
    {
      "ticker": "PRQR",
      "storyId": "filing:1110465926135984",
      "headline": "PRQR 6-K: Report of a Foreign Issuer. ProQR Announces Positive Full Phase 1 Results for AX-0810 and Additional Preclinical Proof of Concept for AX-0811 in Cholestatic Disease"
    },
    {
      "ticker": "TOPP",
      "storyId": "filing:1121390026128077",
      "headline": "TOPP 8-K: Entry into a Material Agreement (Toppoint Holdings Inc.)"
    },
    {
      "ticker": "CUBI",
      "storyId": "news:144476205",
      "headline": "Customers Bancorp Authorizes New $50 Million Common Stock Repurchase Plan"
    },
    {
      "ticker": "HAYW",
      "storyId": "news:144474821",
      "headline": "Hayward Completes Acquisition of HydroWorx, Expanding Commercial Pool Portfolio into Hydrotherapy and Aquatic Rehabilitation"
    },
    {
      "ticker": "NVDA",
      "storyId": "news:144469851",
      "headline": "Nvidia files delayed 10-Q revealing 'multiple securities lawsuits' related to CEO Jensen Huang and Megaspeed"
    },
    {
      "ticker": "TFSL",
      "storyId": "filing:1138166826000052",
      "headline": "TFSL 8-K: Director or Officer Change (TFS Financial CORP)"
    },
    {
      "ticker": "WQEY",
      "storyId": "filing:1121390026128073",
      "headline": "WQEY 6-K: Report of a Foreign Issuer. WISeQey Announces SEALSQ’s Long-Term Purchase, License and Development Agreements with Texas Instruments"
    },
    {
      "ticker": "LAES",
      "storyId": "filing:1121390026128070",
      "headline": "LAES 6-K: Report of a Foreign Issuer. SEALSQ Signs Long-Term Purchase, License and Development Agreements with Texas Instruments"
    },
    {
      "ticker": "CTOR",
      "storyId": "filing:1121390026128067",
      "headline": "CTOR 8-K: Entry into a Material Agreement; New Debt or Financial Obligation; Unregistered Sale of Equity Securities; Other Events. Citius Oncology Announces $7.0 Million in Concurrent Registered Direct Offering Priced At-The-Market Under Nasdaq Rules and Amended Credit Facility"
    },
    {
      "ticker": "SDEV",
      "storyId": "filing:1143774926039264",
      "headline": "SDEV 8-K: Charter or Bylaw Amendment; Other Events. Stablecoin Development Corporation Announces $15 Million Share Repurchase Program"
    },
    {
      "ticker": "ASPN",
      "storyId": "filing:1119312526492142",
      "headline": "ASPN 424B5: Prospectus Supplement for an Offering (ASPEN AEROGELS INC)"
    },
    {
      "ticker": "BGSF",
      "storyId": "filing:1147490326000107",
      "headline": "BGSF 8-K: Director or Officer Change. BGSF Announces Resignation of Co-Chief Executive Officer"
    },
    {
      "ticker": "ACRV",
      "storyId": "filing:1119312526492133",
      "headline": "ACRV 8-K: Regulation FD Disclosure; Other Events. ACR-368 Interim Analysis of Phase 2 Without Patient Selection Did Not Meet Clinical Bar; Company Refocusing Resources Towards Wholly Owned Clinical Programs"
    },
    {
      "ticker": "FJET",
      "storyId": "filing:1106299326006459",
      "headline": "FJET 8-K: Director or Officer Change (Starfighters Space, Inc.)"
    },
    {
      "ticker": "BRLT",
      "storyId": "filing:1162828026078184",
      "headline": "BRLT 8-K: Other Events (Brilliant Earth Group, Inc.)"
    },
    {
      "ticker": "NXTC",
      "storyId": "filing:1110465926135964",
      "headline": "NXTC 8-K: Shareholder Vote Results; Other Events (NextCure, Inc.)"
    },
    {
      "ticker": "CJMB",
      "storyId": "filing:1149315226056027",
      "headline": "CJMB 8-K: Delisting or Listing Rule Notice (CALLAN JMB INC.)"
    },
    {
      "ticker": "SPWR",
      "storyId": "filing:1121390026128051",
      "headline": "SPWR 8-K: Entry into a Material Agreement; Unregistered Sale of Equity Securities (SunPower Inc.)"
    },
    {
      "ticker": "WFF",
      "storyId": "filing:1121390026128052",
      "headline": "WFF 6-K: Report of a Foreign Issuer. WF Holding Limited Announces $8 Million Registered Direct Offering"
    },
    {
      "ticker": "HFBL",
      "storyId": "news:144471715",
      "headline": "Home Federal Bancorp, Inc. of Louisiana Announces Approval of Stock Repurchase Program"
    },
    {
      "ticker": "RCL",
      "storyId": "news:144470052",
      "headline": "Royal Caribbean Group Declares Dividend"
    },
    {
      "ticker": "STE",
      "storyId": "news:144470107",
      "headline": "STERIS Completes the Acquisition of Xodus Medical"
    },
    {
      "ticker": "MEI",
      "storyId": "news:144475915",
      "headline": "Methode Electronics, Inc. Reports Fiscal 2027 Second Quarter Financial Results"
    },
    {
      "ticker": "WMT",
      "storyId": "news:144478595",
      "headline": "Walmart (WMT) Backs $500 Million Energy Deal And Adds Real Time Bank Payments"
    },
    {
      "ticker": "CZZL",
      "storyId": "filing:1110465926135960",
      "headline": "CZZL 6-K: Report of a Foreign Issuer. Cizzle Brands Corporation Announces Three-Year Exclusive Quebec"
    },
    {
      "ticker": "KEQU",
      "storyId": "filing:1005552926000042",
      "headline": "KEQU 8-K: Results of Operations. Kewaunee Scientific Reports"
    },
    {
      "ticker": "DNTH",
      "storyId": "news:144474674",
      "headline": "Dianthus Therapeutics, Inc. Announces Proposed $300 Million Underwritten Public Offering"
    },
    {
      "ticker": "ALMS",
      "storyId": "filing:1110465926135956",
      "headline": "ALMS 8-K: Director or Officer Change. Alumis Announces U.S. NDA Submission for Envudeucitinib in Moderate-to-Severe Plaque Psoriasis and Strategic Reorganization"
    },
    {
      "ticker": "BV",
      "storyId": "filing:1110465926135952",
      "headline": "BV 8-K: Entry into a Material Agreement (BrightView Holdings, Inc.)"
    },
    {
      "ticker": "KKR",
      "storyId": "filing:1114036126047536",
      "headline": "KKR 8-K: Other Events (KKR & Co. Inc.)"
    },
    {
      "ticker": "PPBT",
      "storyId": "filing:1121390026128042",
      "headline": "PPBT 6-K: Report of a Foreign Issuer. Purple Biotech Announces Pricing of 3.25 Million Public Offering"
    },
    {
      "ticker": "OMEX",
      "storyId": "news:8875874",
      "headline": "American Ocean Minerals Corporation and Odyssey Marine Exploration Complete Merger, Creating U.S.-Based Deep-Sea Critical Minerals Platform"
    },
    {
      "ticker": "AVGO",
      "storyId": "news:144469892",
      "headline": "Broadcom Inc. Announces Fourth Quarter and Fiscal Year 2026 Financial Results and Quarterly Dividend"
    },
    {
      "ticker": "DLHC",
      "storyId": "news:144476435",
      "headline": "DLH Reports Fiscal 2026 Fourth Quarter Results"
    },
    {
      "ticker": "SJM",
      "storyId": "news:144470167",
      "headline": "How Raised Earnings Guidance Will Impact Smucker Stock Investors"
    },
    {
      "ticker": "LTH",
      "storyId": "filing:1119312526492052",
      "headline": "LTH 8-K: Other Events (Life Time Group Holdings, Inc.)"
    },
    {
      "ticker": "HP",
      "storyId": "filing:1004676526000066",
      "headline": "HP 8-K: Other Events (Helmerich & Payne, Inc.)"
    },
    {
      "ticker": "MBX",
      "storyId": "news:144474851",
      "headline": "MBX Biosciences Announces Proposed Public Offering of $400 Million of Common Stock"
    },
    {
      "ticker": "BLND",
      "storyId": "filing:1185574726000077",
      "headline": "BLND 8-K: Delisting or Listing Rule Notice. Blend Receives Continued Listing Standard Notice from NYSE"
    },
    {
      "ticker": "FEIM",
      "storyId": "news:144473668",
      "headline": "Frequency Electronics: Fiscal Q2 Earnings Snapshot"
    },
    {
      "ticker": "SKIL",
      "storyId": "filing:1143774926039244",
      "headline": "SKIL 8-K: Results of Operations. Skillsoft Reports Financial Results for the Third Quarter of Fiscal 2027"
    },
    {
      "ticker": "LIFE",
      "storyId": "news:144476813",
      "headline": "Ethos Set to Join the Russell 3000® Index"
    },
    {
      "ticker": "SBRA",
      "storyId": "filing:1149229826000035",
      "headline": "SBRA 8-K: Entry into a Material Agreement; New Debt or Financial Obligation; Other Events. Sabra Health Care REIT, Inc., Renews and Extends its Credit Facility"
    },
    {
      "ticker": "CRWV",
      "storyId": "filing:1176962826000490",
      "headline": "CRWV 8-K: Other Events. CoreWeave Announces the Pricing of a $3.0 Billion Equity Offering"
    },
    {
      "ticker": "NUS",
      "storyId": "filing:1114036126047532",
      "headline": "NUS 8-K: Entry into a Material Agreement (NU SKIN ENTERPRISES, INC.)"
    },
    {
      "ticker": "POLA",
      "storyId": "filing:1149315226055998",
      "headline": "POLA 8-K: Delisting or Listing Rule Notice (Polar Power, Inc.)"
    },
    {
      "ticker": "SNTG",
      "storyId": "filing:1121390026128028",
      "headline": "SNTG 6-K: Report of a Foreign Issuer. Sentage Holdings Inc. Announces Unaudited Financial Results for the First Six Months of Fiscal Year 2026"
    },
    {
      "ticker": "OXM",
      "storyId": "news:144472736",
      "headline": "Oxford: Owner of Tommy Bahama, Lilly Pulitzer and Johnny Was Reports Third Quarter Results"
    },
    {
      "ticker": "MTN",
      "storyId": "news:144470282",
      "headline": "Vail Resorts Reports First Quarter Fiscal 2027 and Season Pass Sales Results, Reaffirms Fiscal 2027 Guidance and Announces 2027 Capital Plan"
    },
    {
      "ticker": "ADBE",
      "storyId": "news:144470046",
      "headline": "Adobe Closes FY26 With Record Revenue and Operating Cash Flow"
    },
    {
      "ticker": "JACK",
      "storyId": "news:144477538",
      "headline": "Jack in the Box Inc. Reports Fourth Quarter and Full-Year 2026 Earnings"
    },
    {
      "ticker": "CULP",
      "storyId": "news:144473659",
      "headline": "Culp Announces Second Quarter Fiscal 2027 Results"
    },
    {
      "ticker": "SPWH",
      "storyId": "news:144475194",
      "headline": "Sportsman’s Warehouse Holdings, Inc. Announces Third Quarter 2026 Financial Results"
    },
    {
      "ticker": "DAKT",
      "storyId": "news:144472434",
      "headline": "Daktronics, Inc. Announces Fiscal 2027 Second Quarter Results"
    },
    {
      "ticker": "CORT",
      "storyId": "news:144470272",
      "headline": "Corcept Appoints Joshua Murray as Chief Financial Officer"
    },
    {
      "ticker": "ATEN",
      "storyId": "filing:1119312526492023",
      "headline": "ATEN 8-K: Entry into a Material Agreement; Other Events. A10 Networks Announces Pricing of $100.0 Million Offering of Common Stock"
    },
    {
      "ticker": "HUBC",
      "storyId": "filing:1121390026128019",
      "headline": "HUBC 6-K: Report of a Foreign Issuer. HUB Cyber Security Announces It Will No Longer Pursue Transaction With Evofem; Retains Evofem Notes as It Evaluates Paths to Return Value to Shareholders"
    },
    {
      "ticker": "AGNC",
      "storyId": "news:144470244",
      "headline": "AGNC Investment Corp. Declares Monthly Common Stock Dividend of $0.12 per Common Share for December 2026"
    },
    {
      "ticker": "PROK",
      "storyId": "news:144473335",
      "headline": "ProKidney Announces Proposed Public Offering of Class A Common Stock and Concurrent Registered Direct Offering"
    },
    {
      "ticker": "PHM",
      "storyId": "news:144469994",
      "headline": "In Wobbly Industry, These Three Homebuilders Show Better Foundations"
    },
    {
      "ticker": "ASYS",
      "storyId": "news:144471972",
      "headline": "Amtech Systems Reports Fiscal 2026 Fourth Quarter Financial Results"
    }
  ],
  "values": {
    "market_basis": "as of yesterday's close",
    "spx": "S&P 500",
    "spx_move": "was little changed",
    "ndx": "Nasdaq-100",
    "ndx_move": "rose 0.6%",
    "rut": "Russell 2000",
    "rut_move": "rose 0.7%",
    "indexes_direction": "were mixed",
    "ten_year": "10-year yield",
    "ten_year_move": "fell 7 basis points to 4.94%",
    "vix": "VIX",
    "vix_move": "fell 1.1 points to 20.73",
    "macro": "the CPI inflation report",
    "macro_when": "out at 8:30 AM ET",
    "a_company": "Adobe",
    "a_reaction": "has not traded since the news",
    "a_also": "MSFT (peer) and SAP (peer)",
    "b_company": "Broadcom",
    "b_vs": "beat expectations",
    "b_reaction": "has not traded since the news",
    "b_also": "GFS (supplier) and NVDA (competitor)",
    "c_company": "J M Smucker",
    "c_reaction": "has not traded since the news",
    "c_also": "WMT (customer) and KDP (competitor)"
  },
  "notes": []
}
```

## Market open (replayed at 2026-12-10 11:30 AM ET)

Market open · Updated 11:30 AM ET · source: mixed · 147 words (market line, first three stories, calendar) · 3667 input / 527 output tokens, $0.00063

### Final text

The **S&P 500** **fell 1.8%**, the **Nasdaq-100** **fell 1.8%** and the **Russell 2000** **fell 2.0%** **as of 11:30 AM ET**; the **10-year yield** **was unchanged at 4.94%** and the **VIX** **rose 2.8 points to 23.53**, after **the CPI inflation report** came **out at 8:30 AM ET**.

- [a, model, news:144503263] **Ciena** (CIEN) posted results that **matched expectations** and gave a mixed quarterly outlook. The stock **underperformed its sector by 8.8%**, and **LITE (peer) and FN (peer)** are also exposed.
- [b, model, news:144469892] **Broadcom** (AVGO) reported quarterly revenue and AI semiconductor revenue that **beat expectations**. The stock **outperformed its sector by 6.3%**, and **GFS (supplier) and NVDA (competitor)** are also exposed.
- [c, model, news:144470872] **Micron Technology** (MU) saw its CHIPS Act buyback restriction expire, freeing it to execute a repurchase authorization. The stock **outperformed its sector by 3.3%**, and **LRCX (supplier) and RMBS (supplier)** are also exposed.
- (candidate) [d, model, news:144470921] **Intel** (INTC) said supply constraints will limit data center CPU shipments in the first half of the year. The stock **underperformed its sector by 2.7%**, and **TSM (supplier) and AMAT (supplier)** are also exposed.
- (candidate) [e, model, news:144476420] **Meta Platforms** (META) faces a UK competition probe over restrictions on rival AI assistants in WhatsApp. The stock **outperformed its sector by 2.4%**, and **GOOGL (supplier) and NBIS (supplier)** are also exposed.
- (candidate) [f, template, news:144469994] **Pultegroup** (PHM) got an analyst rating change; the stock **underperformed its sector by 2.1%**. Also affected: **DHI (peer) and NVR (peer)**.

**Rest of today**

Earnings: **COST** after the close (Falcon expects **2.4%**, options imply **3.2%**).

Validator notes: story f: advice language "buy"; 147 words (more than 130)

### Raw model output (template)

```json
{
  "market": "The {spx} {spx_move}, the {ndx} {ndx_move} and the {rut} {rut_move} {market_basis}; the {ten_year} {ten_year_move} and the {vix} {vix_move}, after {macro} came {macro_when}.",
  "stories": [
    {
      "id": "a",
      "text": "{a_company} (CIEN) posted results that {a_vs} and gave a mixed quarterly outlook. The stock {a_reaction}, and {a_also} are also exposed."
    },
    {
      "id": "b",
      "text": "{b_company} (AVGO) reported quarterly revenue and AI semiconductor revenue that {b_vs}. The stock {b_reaction}, and {b_also} are also exposed."
    },
    {
      "id": "c",
      "text": "{c_company} (MU) saw its CHIPS Act buyback restriction expire, freeing it to execute a repurchase authorization. The stock {c_reaction}, and {c_also} are also exposed."
    },
    {
      "id": "d",
      "text": "{d_company} (INTC) said supply constraints will limit data center CPU shipments in the first half of the year. The stock {d_reaction}, and {d_also} are also exposed."
    },
    {
      "id": "e",
      "text": "{e_company} (META) faces a UK competition probe over restrictions on rival AI assistants in WhatsApp. The stock {e_reaction}, and {e_also} are also exposed."
    },
    {
      "id": "f",
      "text": "Citi upgraded {f_company} (PHM) to buy in a mixed review of homebuilders. The stock {f_reaction}, and {f_also} are also exposed."
    }
  ]
}
```

### Facts the model read (digit-free)

```json
{
  "edition": "Market open",
  "market": {
    "basis": "{market_basis}",
    "all_indexes": "{indexes_direction}",
    "indexes": [
      {
        "name": "{spx}",
        "move": "{spx_move}",
        "direction": "down"
      },
      {
        "name": "{ndx}",
        "move": "{ndx_move}",
        "direction": "down"
      },
      {
        "name": "{rut}",
        "move": "{rut_move}",
        "direction": "down"
      }
    ],
    "ten_year": {
      "name": "{ten_year}",
      "move": "{ten_year_move}",
      "direction": "flat"
    },
    "vix": {
      "name": "{vix}",
      "move": "{vix_move}",
      "direction": "up"
    }
  },
  "macro_release": {
    "name": "{macro}",
    "when": "{macro_when}",
    "status": "released",
    "result": null,
    "compared_with": null
  },
  "market_placeholders": {
    "{market_basis}": "as of [number]:[number] AM ET",
    "{spx}": "S&P [number]",
    "{spx_move}": "fell [number]",
    "{ndx}": "Nasdaq-[number]",
    "{ndx_move}": "fell [number]",
    "{rut}": "Russell [number]",
    "{rut_move}": "fell [number]",
    "{indexes_direction}": "fell",
    "{ten_year}": "[number]-year yield",
    "{ten_year_move}": "was unchanged at [number]",
    "{vix}": "VIX",
    "{vix_move}": "rose [number] points to [number]",
    "{macro}": "the CPI inflation report",
    "{macro_when}": "out at [number]:[number] AM ET"
  },
  "quiet_day": false,
  "stories": [
    {
      "id": "a",
      "company": "{a_company}",
      "ticker": "CIEN",
      "event_type": "earnings result",
      "headline": "Ciena Q[number] Adj. EPS [number] Misses [number] Estimate, Sales [number] Beat [number] Estimate",
      "what_happened": "Ciena posted Q[number] adjusted EPS of [number] on sales of [number], up from [number] EPS a year earlier.",
      "against_expectations": "{a_vs}",
      "market_reaction": "{a_reaction}",
      "also_affected": "{a_also}",
      "placeholders": {
        "{a_company}": "Ciena",
        "{a_vs}": "matched expectations",
        "{a_reaction}": "underperformed its sector by [number]",
        "{a_also}": "LITE (peer) and FN (peer)"
      }
    },
    {
      "id": "b",
      "company": "{b_company}",
      "ticker": "AVGO",
      "event_type": "earnings result",
      "headline": "Broadcom Inc. Announces Fourth Quarter and Fiscal Year [number] Financial Results and Quarterly Dividend",
      "what_happened": "Q[number] revenue of [number] and AI semiconductor revenue of [number] topped guidance; Q[number] revenue guided to [number].",
      "against_expectations": "{b_vs}",
      "market_reaction": "{b_reaction}",
      "also_affected": "{b_also}",
      "placeholders": {
        "{b_company}": "Broadcom",
        "{b_vs}": "beat expectations",
        "{b_reaction}": "outperformed its sector by [number]",
        "{b_also}": "GFS (supplier) and NVDA (competitor)"
      }
    },
    {
      "id": "c",
      "company": "{c_company}",
      "ticker": "MU",
      "event_type": "buyback dividend",
      "headline": "Stock Market Today, Dec. [number]: Micron Jumps as CHIPS Act Buyback Restriction Expires",
      "what_happened": "Micron's CHIPS Act buyback restriction expired Dec. [number], freeing it to execute a repurchase authorization of more than [number].",
      "against_expectations": null,
      "market_reaction": "{c_reaction}",
      "also_affected": "{c_also}",
      "placeholders": {
        "{c_company}": "Micron Technology",
        "{c_reaction}": "outperformed its sector by [number]",
        "{c_also}": "LRCX (supplier) and RMBS (supplier)"
      }
    },
    {
      "id": "d",
      "company": "{d_company}",
      "ticker": "INTC",
      "event_type": "other",
      "headline": "Intel Sees AI CPU Demand Surge, but Supply Constraints Threaten [number] Growth",
      "what_happened": "Intel says supply constraints will limit data center CPU shipments in the first half of [number], with added capacity in the second half.",
      "against_expectations": null,
      "market_reaction": "{d_reaction}",
      "also_affected": "{d_also}",
      "placeholders": {
        "{d_company}": "Intel",
        "{d_reaction}": "underperformed its sector by [number]",
        "{d_also}": "TSM (supplier) and AMAT (supplier)"
      }
    },
    {
      "id": "e",
      "company": "{e_company}",
      "ticker": "META",
      "event_type": "regulatory or legal",
      "headline": "Meta Faces UK Antitrust Probe Over Alleged Restrictions on Rival AI Assistants in WhatsApp",
      "what_happened": "The UK CMA opened a Competition Act probe into Meta and proposed interim measures letting rival AI agents operate on WhatsApp.",
      "against_expectations": null,
      "market_reaction": "{e_reaction}",
      "also_affected": "{e_also}",
      "placeholders": {
        "{e_company}": "Meta Platforms",
        "{e_reaction}": "outperformed its sector by [number]",
        "{e_also}": "GOOGL (supplier) and NBIS (supplier)"
      }
    },
    {
      "id": "f",
      "company": "{f_company}",
      "ticker": "PHM",
      "event_type": "analyst rating",
      "headline": "In Wobbly Industry, These Three Homebuilders Show Better Foundations",
      "what_happened": "Citi upgraded PulteGroup to buy from neutral in a mixed review of homebuilders.",
      "against_expectations": null,
      "market_reaction": "{f_reaction}",
      "also_affected": "{f_also}",
      "placeholders": {
        "{f_company}": "Pultegroup",
        "{f_reaction}": "underperformed its sector by [number]",
        "{f_also}": "DHI (peer) and NVR (peer)"
      }
    }
  ]
}
```

### Facts object (stored with the brief; placeholder values filled by code)

```json
{
  "v": 1,
  "promptVersion": "brief-v1",
  "edition": "open",
  "editionLabel": "Market open",
  "key": "open:2026-12-10",
  "asOf": "2026-12-10T16:30:00.000Z",
  "market": {
    "basis": "live",
    "asOfMs": 1796920200000,
    "indexes": {
      "spx": {
        "level": 7130.56982421875,
        "changePct": -1.7566653819526157
      },
      "ndx": {
        "level": 26381.0546875,
        "changePct": -1.7554634708249583
      },
      "rut": {
        "level": 2679.0400390625,
        "changePct": -2.041057537381541
      }
    },
    "tenYear": {
      "level": 4.936999797821045,
      "changeBp": 0
    },
    "vix": {
      "level": 23.530000686645508,
      "change": 2.8000011444091797
    },
    "source": "Yahoo Finance chart",
    "label": "as of 11:30 AM ET"
  },
  "macro": {
    "id": "macro:cpi:2026-12-10",
    "name": "CPI inflation report",
    "release": "cpi",
    "date": "2026-12-10",
    "atMs": 1796909400000,
    "timeLabel": "8:30 AM ET",
    "actual": null,
    "consensus": null,
    "prior": null,
    "unit": "",
    "released": true,
    "comparison": null
  },
  "stories": [
    {
      "storyId": "news:144503263",
      "members": [
        "news:144503275",
        "news:144503276",
        "news:144501714",
        "news:144503263",
        "news:144503277",
        "news:144503280",
        "news:144505620"
      ],
      "ticker": "CIEN",
      "company": "Ciena",
      "eventType": "earnings_result",
      "eventAt": "2026-12-10T08:03:32.000Z",
      "headline": "Ciena Q4 Adj. EPS $1.89 Misses $2.09 Estimate, Sales $1.798B Beat $1.759B Estimate",
      "whatIsNew": "Ciena posted Q4 adjusted EPS of $1.89 on sales of $1.798B, up from $0.91 EPS a year earlier.",
      "verdict": "in_line",
      "move": -0.08760111625572486,
      "traded": true,
      "ripple": {
        "ticker": "QCOM",
        "move": -0.01949325408307445
      },
      "tickers": [
        "CIEN",
        "LITE",
        "FN",
        "CLS",
        "T",
        "CSCO",
        "NOK",
        "ERIC",
        "ANET",
        "QCOM",
        "MSI",
        "UI",
        "FFIV"
      ],
      "tier": 2,
      "score": 0.08760111625572486,
      "id": "a"
    },
    {
      "storyId": "news:144469892",
      "members": [
        "news:144469890",
        "news:144469892",
        "filing:1173016826000089",
        "news:144469887",
        "news:144469888",
        "news:144470550",
        "news:144470817",
        "news:144476415",
        "news:144476418",
        "news:144476416",
        "news:144499949",
        "news:144499947",
        "news:144499948",
        "news:144502805",
        "news:144505142"
      ],
      "ticker": "AVGO",
      "company": "Broadcom",
      "eventType": "earnings_result",
      "eventAt": "2026-12-09T21:15:00.000Z",
      "headline": "Broadcom Inc. Announces Fourth Quarter and Fiscal Year 2026 Financial Results and Quarterly Dividend",
      "whatIsNew": "Q4 revenue of $35.4 billion and AI semiconductor revenue of $22.3 billion topped guidance; Q1 revenue guided to $38.7 billion.",
      "verdict": "above",
      "move": 0.06328186333567165,
      "traded": true,
      "ripple": null,
      "tickers": [
        "AVGO",
        "TSM",
        "AMKR",
        "ASX",
        "NVDA",
        "AMD",
        "INTC",
        "HPE",
        "FTNT",
        "SYNA",
        "GFS",
        "SKHY",
        "MU"
      ],
      "tier": 2,
      "score": 0.06328186333567165,
      "id": "b"
    },
    {
      "storyId": "news:144470872",
      "members": [
        "news:144470872"
      ],
      "ticker": "MU",
      "company": "Micron Technology",
      "eventType": "buyback_dividend",
      "eventAt": "2026-12-09T22:09:41.000Z",
      "headline": "Stock Market Today, Dec. 9: Micron Jumps as CHIPS Act Buyback Restriction Expires",
      "whatIsNew": "Micron's CHIPS Act buyback restriction expired Dec. 9, freeing it to execute a repurchase authorization of more than $35 billion.",
      "verdict": "no_expectation",
      "move": 0.032876395216680954,
      "traded": true,
      "ripple": null,
      "tickers": [
        "MU",
        "SKHY",
        "FTNT",
        "LRCX",
        "NVDA",
        "RMBS",
        "PENG",
        "AMAT",
        "TSM",
        "AVGO",
        "DELL",
        "HPE",
        "NTAP"
      ],
      "tier": 2,
      "score": 0.032876395216680954,
      "id": "c"
    },
    {
      "storyId": "news:144470921",
      "members": [
        "news:144470921"
      ],
      "ticker": "INTC",
      "company": "Intel",
      "eventType": "other",
      "eventAt": "2026-12-09T22:12:35.000Z",
      "headline": "Intel Sees AI CPU Demand Surge, but Supply Constraints Threaten 2027 Growth",
      "whatIsNew": "Intel says supply constraints will limit data center CPU shipments in the first half of 2027, with added capacity in the second half.",
      "verdict": "no_expectation",
      "move": -0.027158080408273055,
      "traded": true,
      "ripple": null,
      "tickers": [
        "INTC",
        "MSFT",
        "ORCL",
        "TSM",
        "AMAT",
        "LRCX",
        "KLAC",
        "FORM",
        "HPE",
        "MU",
        "SKHY",
        "NVDA",
        "AVGO",
        "ASML",
        "FTNT"
      ],
      "tier": 2,
      "score": 0.027158080408273055,
      "id": "d"
    },
    {
      "storyId": "news:144476420",
      "members": [
        "news:144476420"
      ],
      "ticker": "META",
      "company": "Meta Platforms",
      "eventType": "regulatory_or_legal",
      "eventAt": "2026-12-10T01:34:02.000Z",
      "headline": "Meta Faces UK Antitrust Probe Over Alleged Restrictions on Rival AI Assistants in WhatsApp",
      "whatIsNew": "The UK CMA opened a Competition Act probe into Meta and proposed interim measures letting rival AI agents operate on WhatsApp.",
      "verdict": "no_expectation",
      "move": 0.02432383362670476,
      "traded": true,
      "ripple": null,
      "tickers": [
        "META",
        "GOOGL",
        "GOOG",
        "NBIS",
        "MTCH",
        "AAPL",
        "CEG",
        "APP",
        "ZM",
        "SPCX",
        "BSP",
        "BIDU",
        "TEM"
      ],
      "tier": 2,
      "score": 0.02432383362670476,
      "id": "e"
    },
    {
      "storyId": "news:144469994",
      "members": [
        "news:144469994"
      ],
      "ticker": "PHM",
      "company": "Pultegroup",
      "eventType": "analyst_rating",
      "eventAt": "2026-12-09T21:00:18.000Z",
      "headline": "In Wobbly Industry, These Three Homebuilders Show Better Foundations",
      "whatIsNew": "Citi upgraded PulteGroup to buy from neutral in a mixed review of homebuilders.",
      "verdict": "no_expectation",
      "move": -0.021091808665516187,
      "traded": true,
      "ripple": null,
      "tickers": [
        "PHM",
        "DHI",
        "NVR",
        "TOL",
        "MTH",
        "KBH",
        "MHO",
        "GRBK",
        "ECG"
      ],
      "tier": 2,
      "score": 0.021091808665516187,
      "id": "f"
    }
  ],
  "quiet": false,
  "next": {
    "heading": "Rest of today",
    "multiDay": false,
    "earnings": [
      {
        "ticker": "COST",
        "date": "2026-12-10",
        "time": "after_close",
        "falcon": 0.023714161776160834,
        "options": 0.032094404548889476
      }
    ],
    "earningsMore": false,
    "macro": [],
    "lockups": [],
    "index": []
  },
  "tickerStories": [
    {
      "ticker": "PBFS",
      "storyId": "filing:1110465926136118",
      "headline": "PBFS 8-K: Entry into a Material Agreement. Ladies and Gentlemen:"
    },
    {
      "ticker": "RNAQ",
      "storyId": "filing:1110465926136116",
      "headline": "RNAQ 8-K: Entry into a Material Agreement; Unregistered Sale of Equity Securities. Epicrispr Biotechnologies and Rainier Acquisition Corporation Announce Business Combination Agreement to Create a Leading Publicly Traded Epigenetic Medicines Company"
    },
    {
      "ticker": "ORA",
      "storyId": "filing:1121390026128164",
      "headline": "ORA 8-K: Entry into a Material Agreement; Other Events. Ormat Technologies Contact:"
    },
    {
      "ticker": "WLDS",
      "storyId": "filing:1121390026128162",
      "headline": "WLDS 6-K: Report of a Foreign Issuer. Wearable Devices Announces Co-Founder and CEO Asher Dahan to Step Down, Appoints Eli Zamir as New CEO"
    },
    {
      "ticker": "RENT",
      "storyId": "news:144501985",
      "headline": "Rent the Runway, Inc. Announces Third Quarter 2026 Results"
    },
    {
      "ticker": "ACIU",
      "storyId": "news:144501107",
      "headline": "AC Immune Announces Exclusive Global Licensing Agreement with Kiniksa Pharmaceuticals for NLRP3 Inhibitor Portfolio"
    },
    {
      "ticker": "BRKH",
      "storyId": "news:8878998",
      "headline": "Burtech Acquisition Corp. II (Nasdaq: BRKH) and Lia Invest, LLC (To Be Renamed Power Upp Holdings, LLC) Announce a Definitive Merger Agreement to Create Power Upp Inc."
    },
    {
      "ticker": "LOVE",
      "storyId": "news:144501912",
      "headline": "The Lovesac Company Reports Third Quarter Fiscal 2027 Financial Results"
    },
    {
      "ticker": "LVWR",
      "storyId": "filing:1189879526000141",
      "headline": "LVWR 8-K: Entry into a Material Agreement; Bankruptcy or Receivership; Acceleration of a Financial Obligation. LiveWire Group Commences Voluntary Chapter 11 Cases to Conduct Court-Supervised Sale Process"
    },
    {
      "ticker": "HOFT",
      "storyId": "filing:1117184326007985",
      "headline": "HOFT 8-K: Results of Operations. Hooker Furnishings Reports Fourth Consecutive Profitable Quarter"
    },
    {
      "ticker": "BIRK",
      "storyId": "news:144500370",
      "headline": "BIRKENSTOCK REPORTS FISCAL 2026 RESULTS; REVENUE GROWTH OF 15% IN CONSTANT CURRENCY (12% REPORTED) AND ADJUSTED EBITDA OF EUR 728 MILLION, AHEAD OF GUIDANCE; SETS FISCAL 2027 TARGETS"
    },
    {
      "ticker": "DLTH",
      "storyId": "news:144499033",
      "headline": "Duluth Holdings Inc. Announces Third Quarter 2026 Financial Results"
    },
    {
      "ticker": "AEP",
      "storyId": "news:144502469",
      "headline": "Ladenburg Thalmann Downgrades American Electric Power to Neutral, Announces $126 Price Target"
    },
    {
      "ticker": "CIEN",
      "storyId": "news:144503263",
      "headline": "Ciena Q4 Adj. EPS $1.89 Misses $2.09 Estimate, Sales $1.798B Beat $1.759B Estimate"
    },
    {
      "ticker": "VRA",
      "storyId": "news:144502268",
      "headline": "Vera Bradley Announces Third Quarter Fiscal Year 2027 Results"
    },
    {
      "ticker": "CRVO",
      "storyId": "news:144500180",
      "headline": "CervoMed Announces Positive Topline Results from an Exploratory Phase 2a Clinical Trial of Neflamapimod in Recovery from Acute Ischemic Stroke"
    },
    {
      "ticker": "CORZ",
      "storyId": "news:144481445",
      "headline": "Core Scientific Stock Turns To AI Data Centers With $1.125b Bridge Loan"
    },
    {
      "ticker": "RIVN",
      "storyId": "news:144480697",
      "headline": "Rivian Automotive Plans Driverless Uber Launch in 2028, Hands-Free Rollout Next Week"
    },
    {
      "ticker": "BMY",
      "storyId": "news:8877331",
      "headline": "Bristol Myers Squibb reportedly close to $2B acquisition of blood cancer biotech"
    },
    {
      "ticker": "META",
      "storyId": "news:144476420",
      "headline": "Meta Faces UK Antitrust Probe Over Alleged Restrictions on Rival AI Assistants in WhatsApp"
    },
    {
      "ticker": "DLR",
      "storyId": "news:144476647",
      "headline": "NEXTDC shares surge as board says Goodman-led stake undervalues company"
    },
    {
      "ticker": "WDFC",
      "storyId": "news:144475068",
      "headline": "WD-40 Company Increases Quarterly Dividend and Schedules First Quarter 2027 Earnings Conference Call"
    },
    {
      "ticker": "IMMP",
      "storyId": "news:144473660",
      "headline": "Immutep Announces Final Overall Survival Results Reinforcing the Potential of Chemo-Free Therapy in First-Line PD-L1 Negative Head and Neck Cancer"
    },
    {
      "ticker": "CVX",
      "storyId": "news:144473161",
      "headline": "Chevron Plans to Hold Its Permian Output Flat Through the 2030s"
    },
    {
      "ticker": "BRT",
      "storyId": "news:144472615",
      "headline": "BRT Apartments Corp. Announces Quarterly Dividend, Stock Repurchase Program Replenishment, and Dividend Reinvestment Plan Suspension"
    },
    {
      "ticker": "PNW",
      "storyId": "news:144471362",
      "headline": "Pinnacle West Declares Quarterly Dividend"
    },
    {
      "ticker": "UPLD",
      "storyId": "filing:1150515526000089",
      "headline": "UPLD 8-K: Delisting or Listing Rule Notice. Upland Software Announces Intent to Voluntarily Delist Common Stock from Nasdaq and Intends to Seek Quotation on the OTCQB Market"
    },
    {
      "ticker": "RUBI",
      "storyId": "filing:1117184326007980",
      "headline": "RUBI 6-K: Report of a Foreign Issuer. Rubico Inc. Announces Pricing of $3.0 Million Underwritten Offering"
    },
    {
      "ticker": "BMA",
      "storyId": "filing:1110465926135996",
      "headline": "BMA 6-K: Report of a Foreign Issuer. REPORT OF FOREIGN PRIVATE ISSUER"
    },
    {
      "ticker": "IMA",
      "storyId": "filing:1119312526492219",
      "headline": "IMA 8-K: Other Events (ImageneBio, Inc.)"
    },
    {
      "ticker": "EXOD",
      "storyId": "filing:1119312526492213",
      "headline": "EXOD 8-K: Director or Officer Change (Exodus Movement, Inc.)"
    },
    {
      "ticker": "INTC",
      "storyId": "news:144470921",
      "headline": "Intel Sees AI CPU Demand Surge, but Supply Constraints Threaten 2027 Growth"
    },
    {
      "ticker": "MU",
      "storyId": "news:144470872",
      "headline": "Stock Market Today, Dec. 9: Micron Jumps as CHIPS Act Buyback Restriction Expires"
    },
    {
      "ticker": "WFG",
      "storyId": "filing:1119312526492199",
      "headline": "WFG 6-K: Report of a Foreign Issuer. WEST FRASER ANNOUNCES 2027 GUIDANCE AND DECLARES DIVIDEND"
    },
    {
      "ticker": "MWH",
      "storyId": "filing:1119312526492198",
      "headline": "MWH 424B4: Final Prospectus for an Offering (SOLV Energy, Inc.)"
    },
    {
      "ticker": "PRQR",
      "storyId": "filing:1110465926135984",
      "headline": "PRQR 6-K: Report of a Foreign Issuer. ProQR Announces Positive Full Phase 1 Results for AX-0810 and Additional Preclinical Proof of Concept for AX-0811 in Cholestatic Disease"
    },
    {
      "ticker": "TOPP",
      "storyId": "filing:1121390026128077",
      "headline": "TOPP 8-K: Entry into a Material Agreement (Toppoint Holdings Inc.)"
    },
    {
      "ticker": "CUBI",
      "storyId": "news:144476205",
      "headline": "Customers Bancorp Authorizes New $50 Million Common Stock Repurchase Plan"
    },
    {
      "ticker": "HAYW",
      "storyId": "news:144474821",
      "headline": "Hayward Completes Acquisition of HydroWorx, Expanding Commercial Pool Portfolio into Hydrotherapy and Aquatic Rehabilitation"
    },
    {
      "ticker": "NVDA",
      "storyId": "news:144469851",
      "headline": "Nvidia files delayed 10-Q revealing 'multiple securities lawsuits' related to CEO Jensen Huang and Megaspeed"
    },
    {
      "ticker": "TFSL",
      "storyId": "filing:1138166826000052",
      "headline": "TFSL 8-K: Director or Officer Change (TFS Financial CORP)"
    },
    {
      "ticker": "WQEY",
      "storyId": "filing:1121390026128073",
      "headline": "WQEY 6-K: Report of a Foreign Issuer. WISeQey Announces SEALSQ’s Long-Term Purchase, License and Development Agreements with Texas Instruments"
    },
    {
      "ticker": "LAES",
      "storyId": "filing:1121390026128070",
      "headline": "LAES 6-K: Report of a Foreign Issuer. SEALSQ Signs Long-Term Purchase, License and Development Agreements with Texas Instruments"
    },
    {
      "ticker": "CTOR",
      "storyId": "filing:1121390026128067",
      "headline": "CTOR 8-K: Entry into a Material Agreement; New Debt or Financial Obligation; Unregistered Sale of Equity Securities; Other Events. Citius Oncology Announces $7.0 Million in Concurrent Registered Direct Offering Priced At-The-Market Under Nasdaq Rules and Amended Credit Facility"
    },
    {
      "ticker": "SDEV",
      "storyId": "filing:1143774926039264",
      "headline": "SDEV 8-K: Charter or Bylaw Amendment; Other Events. Stablecoin Development Corporation Announces $15 Million Share Repurchase Program"
    },
    {
      "ticker": "ASPN",
      "storyId": "filing:1119312526492142",
      "headline": "ASPN 424B5: Prospectus Supplement for an Offering (ASPEN AEROGELS INC)"
    },
    {
      "ticker": "BGSF",
      "storyId": "filing:1147490326000107",
      "headline": "BGSF 8-K: Director or Officer Change. BGSF Announces Resignation of Co-Chief Executive Officer"
    },
    {
      "ticker": "ACRV",
      "storyId": "filing:1119312526492133",
      "headline": "ACRV 8-K: Regulation FD Disclosure; Other Events. ACR-368 Interim Analysis of Phase 2 Without Patient Selection Did Not Meet Clinical Bar; Company Refocusing Resources Towards Wholly Owned Clinical Programs"
    },
    {
      "ticker": "FJET",
      "storyId": "filing:1106299326006459",
      "headline": "FJET 8-K: Director or Officer Change (Starfighters Space, Inc.)"
    },
    {
      "ticker": "BRLT",
      "storyId": "filing:1162828026078184",
      "headline": "BRLT 8-K: Other Events (Brilliant Earth Group, Inc.)"
    },
    {
      "ticker": "NXTC",
      "storyId": "filing:1110465926135964",
      "headline": "NXTC 8-K: Shareholder Vote Results; Other Events (NextCure, Inc.)"
    },
    {
      "ticker": "CJMB",
      "storyId": "filing:1149315226056027",
      "headline": "CJMB 8-K: Delisting or Listing Rule Notice (CALLAN JMB INC.)"
    },
    {
      "ticker": "SPWR",
      "storyId": "filing:1121390026128051",
      "headline": "SPWR 8-K: Entry into a Material Agreement; Unregistered Sale of Equity Securities (SunPower Inc.)"
    },
    {
      "ticker": "WFF",
      "storyId": "filing:1121390026128052",
      "headline": "WFF 6-K: Report of a Foreign Issuer. WF Holding Limited Announces $8 Million Registered Direct Offering"
    },
    {
      "ticker": "HFBL",
      "storyId": "news:144471715",
      "headline": "Home Federal Bancorp, Inc. of Louisiana Announces Approval of Stock Repurchase Program"
    },
    {
      "ticker": "RCL",
      "storyId": "news:144470052",
      "headline": "Royal Caribbean Group Declares Dividend"
    },
    {
      "ticker": "STE",
      "storyId": "news:144470107",
      "headline": "STERIS Completes the Acquisition of Xodus Medical"
    },
    {
      "ticker": "MEI",
      "storyId": "news:144475915",
      "headline": "Methode Electronics, Inc. Reports Fiscal 2027 Second Quarter Financial Results"
    },
    {
      "ticker": "WMT",
      "storyId": "news:144478595",
      "headline": "Walmart (WMT) Backs $500 Million Energy Deal And Adds Real Time Bank Payments"
    },
    {
      "ticker": "CZZL",
      "storyId": "filing:1110465926135960",
      "headline": "CZZL 6-K: Report of a Foreign Issuer. Cizzle Brands Corporation Announces Three-Year Exclusive Quebec"
    },
    {
      "ticker": "KEQU",
      "storyId": "filing:1005552926000042",
      "headline": "KEQU 8-K: Results of Operations. Kewaunee Scientific Reports"
    },
    {
      "ticker": "DNTH",
      "storyId": "news:144474674",
      "headline": "Dianthus Therapeutics, Inc. Announces Proposed $300 Million Underwritten Public Offering"
    },
    {
      "ticker": "ALMS",
      "storyId": "filing:1110465926135956",
      "headline": "ALMS 8-K: Director or Officer Change. Alumis Announces U.S. NDA Submission for Envudeucitinib in Moderate-to-Severe Plaque Psoriasis and Strategic Reorganization"
    },
    {
      "ticker": "BV",
      "storyId": "filing:1110465926135952",
      "headline": "BV 8-K: Entry into a Material Agreement (BrightView Holdings, Inc.)"
    },
    {
      "ticker": "KKR",
      "storyId": "filing:1114036126047536",
      "headline": "KKR 8-K: Other Events (KKR & Co. Inc.)"
    },
    {
      "ticker": "PPBT",
      "storyId": "filing:1121390026128042",
      "headline": "PPBT 6-K: Report of a Foreign Issuer. Purple Biotech Announces Pricing of 3.25 Million Public Offering"
    },
    {
      "ticker": "OMEX",
      "storyId": "news:8875874",
      "headline": "American Ocean Minerals Corporation and Odyssey Marine Exploration Complete Merger, Creating U.S.-Based Deep-Sea Critical Minerals Platform"
    },
    {
      "ticker": "AVGO",
      "storyId": "news:144469892",
      "headline": "Broadcom Inc. Announces Fourth Quarter and Fiscal Year 2026 Financial Results and Quarterly Dividend"
    },
    {
      "ticker": "DLHC",
      "storyId": "news:144476435",
      "headline": "DLH Reports Fiscal 2026 Fourth Quarter Results"
    },
    {
      "ticker": "SJM",
      "storyId": "news:144470167",
      "headline": "How Raised Earnings Guidance Will Impact Smucker Stock Investors"
    },
    {
      "ticker": "LTH",
      "storyId": "filing:1119312526492052",
      "headline": "LTH 8-K: Other Events (Life Time Group Holdings, Inc.)"
    },
    {
      "ticker": "HP",
      "storyId": "filing:1004676526000066",
      "headline": "HP 8-K: Other Events (Helmerich & Payne, Inc.)"
    },
    {
      "ticker": "MBX",
      "storyId": "news:144474851",
      "headline": "MBX Biosciences Announces Proposed Public Offering of $400 Million of Common Stock"
    },
    {
      "ticker": "BLND",
      "storyId": "filing:1185574726000077",
      "headline": "BLND 8-K: Delisting or Listing Rule Notice. Blend Receives Continued Listing Standard Notice from NYSE"
    },
    {
      "ticker": "FEIM",
      "storyId": "news:144473668",
      "headline": "Frequency Electronics: Fiscal Q2 Earnings Snapshot"
    },
    {
      "ticker": "SKIL",
      "storyId": "filing:1143774926039244",
      "headline": "SKIL 8-K: Results of Operations. Skillsoft Reports Financial Results for the Third Quarter of Fiscal 2027"
    },
    {
      "ticker": "LIFE",
      "storyId": "news:144476813",
      "headline": "Ethos Set to Join the Russell 3000® Index"
    },
    {
      "ticker": "SBRA",
      "storyId": "filing:1149229826000035",
      "headline": "SBRA 8-K: Entry into a Material Agreement; New Debt or Financial Obligation; Other Events. Sabra Health Care REIT, Inc., Renews and Extends its Credit Facility"
    },
    {
      "ticker": "CRWV",
      "storyId": "filing:1176962826000490",
      "headline": "CRWV 8-K: Other Events. CoreWeave Announces the Pricing of a $3.0 Billion Equity Offering"
    },
    {
      "ticker": "NUS",
      "storyId": "filing:1114036126047532",
      "headline": "NUS 8-K: Entry into a Material Agreement (NU SKIN ENTERPRISES, INC.)"
    },
    {
      "ticker": "POLA",
      "storyId": "filing:1149315226055998",
      "headline": "POLA 8-K: Delisting or Listing Rule Notice (Polar Power, Inc.)"
    },
    {
      "ticker": "SNTG",
      "storyId": "filing:1121390026128028",
      "headline": "SNTG 6-K: Report of a Foreign Issuer. Sentage Holdings Inc. Announces Unaudited Financial Results for the First Six Months of Fiscal Year 2026"
    },
    {
      "ticker": "OXM",
      "storyId": "news:144472736",
      "headline": "Oxford: Owner of Tommy Bahama, Lilly Pulitzer and Johnny Was Reports Third Quarter Results"
    },
    {
      "ticker": "MTN",
      "storyId": "news:144470282",
      "headline": "Vail Resorts Reports First Quarter Fiscal 2027 and Season Pass Sales Results, Reaffirms Fiscal 2027 Guidance and Announces 2027 Capital Plan"
    },
    {
      "ticker": "ADBE",
      "storyId": "news:144470046",
      "headline": "Adobe Closes FY26 With Record Revenue and Operating Cash Flow"
    },
    {
      "ticker": "JACK",
      "storyId": "news:144477538",
      "headline": "Jack in the Box Inc. Reports Fourth Quarter and Full-Year 2026 Earnings"
    },
    {
      "ticker": "CULP",
      "storyId": "news:144473659",
      "headline": "Culp Announces Second Quarter Fiscal 2027 Results"
    },
    {
      "ticker": "SPWH",
      "storyId": "news:144475194",
      "headline": "Sportsman’s Warehouse Holdings, Inc. Announces Third Quarter 2026 Financial Results"
    },
    {
      "ticker": "DAKT",
      "storyId": "news:144472434",
      "headline": "Daktronics, Inc. Announces Fiscal 2027 Second Quarter Results"
    },
    {
      "ticker": "CORT",
      "storyId": "news:144470272",
      "headline": "Corcept Appoints Joshua Murray as Chief Financial Officer"
    },
    {
      "ticker": "ALGS",
      "storyId": "news:144472130",
      "headline": "Aligos Therapeutics Announces Strategic Prioritization of its Clinical HBV Portfolio Including Pevifoscorvir Sodium and ALG-170675"
    },
    {
      "ticker": "ATEN",
      "storyId": "filing:1119312526492023",
      "headline": "ATEN 8-K: Entry into a Material Agreement; Other Events. A10 Networks Announces Pricing of $100.0 Million Offering of Common Stock"
    },
    {
      "ticker": "HUBC",
      "storyId": "filing:1121390026128019",
      "headline": "HUBC 6-K: Report of a Foreign Issuer. HUB Cyber Security Announces It Will No Longer Pursue Transaction With Evofem; Retains Evofem Notes as It Evaluates Paths to Return Value to Shareholders"
    },
    {
      "ticker": "AGNC",
      "storyId": "news:144470244",
      "headline": "AGNC Investment Corp. Declares Monthly Common Stock Dividend of $0.12 per Common Share for December 2026"
    },
    {
      "ticker": "PROK",
      "storyId": "news:144473335",
      "headline": "ProKidney Announces Proposed Public Offering of Class A Common Stock and Concurrent Registered Direct Offering"
    },
    {
      "ticker": "PHM",
      "storyId": "news:144469994",
      "headline": "In Wobbly Industry, These Three Homebuilders Show Better Foundations"
    },
    {
      "ticker": "ASYS",
      "storyId": "news:144471972",
      "headline": "Amtech Systems Reports Fiscal 2026 Fourth Quarter Financial Results"
    }
  ],
  "values": {
    "market_basis": "as of 11:30 AM ET",
    "spx": "S&P 500",
    "spx_move": "fell 1.8%",
    "ndx": "Nasdaq-100",
    "ndx_move": "fell 1.8%",
    "rut": "Russell 2000",
    "rut_move": "fell 2.0%",
    "indexes_direction": "fell",
    "ten_year": "10-year yield",
    "ten_year_move": "was unchanged at 4.94%",
    "vix": "VIX",
    "vix_move": "rose 2.8 points to 23.53",
    "macro": "the CPI inflation report",
    "macro_when": "out at 8:30 AM ET",
    "a_company": "Ciena",
    "a_vs": "matched expectations",
    "a_reaction": "underperformed its sector by 8.8%",
    "a_also": "LITE (peer) and FN (peer)",
    "b_company": "Broadcom",
    "b_vs": "beat expectations",
    "b_reaction": "outperformed its sector by 6.3%",
    "b_also": "GFS (supplier) and NVDA (competitor)",
    "c_company": "Micron Technology",
    "c_reaction": "outperformed its sector by 3.3%",
    "c_also": "LRCX (supplier) and RMBS (supplier)",
    "d_company": "Intel",
    "d_reaction": "underperformed its sector by 2.7%",
    "d_also": "TSM (supplier) and AMAT (supplier)",
    "e_company": "Meta Platforms",
    "e_reaction": "outperformed its sector by 2.4%",
    "e_also": "GOOGL (supplier) and NBIS (supplier)",
    "f_company": "Pultegroup",
    "f_reaction": "underperformed its sector by 2.1%",
    "f_also": "DHI (peer) and NVR (peer)"
  },
  "notes": []
}
```

## After the close (replayed at 2026-12-09 4:30 PM ET)

After the close · Updated 4:30 PM ET · source: mixed · 167 words (market line, first three stories, calendar) · 3682 input / 545 output tokens, $0.00064

### Final text

The **S&P 500** **was little changed**, the **Nasdaq-100** **rose 0.6%** and the **Russell 2000** **rose 0.7%** **at the close**; the **10-year yield** **fell 7 basis points to 4.94%** and the **VIX** **fell 1.1 points to 20.73**, after **the FOMC rate decision** came **out at 2:00 PM ET**.

- [a, model, news:144468721] **Micron Technology** (MU) said buybacks under its expanded authorization can start in December, combining programmatic and opportunistic repurchases. The stock **outperformed its sector by 8.4%**, and **LRCX (supplier) and RMBS (supplier)** are also exposed.
- [b, model, filing:1119312526491035] **Synopsys** (SNPS) reported record quarterly revenue, a larger backlog and fiscal targets that **beat expectations**. The stock **outperformed its sector by 8.1%**, and **CDNS (competitor) and PLTR (peer)** are also exposed.
- [c, template, news:144424369] **Lululemon athletica** (LULU) reported quarterly results that **were mixed against expectations**; the stock **outperformed its sector by 4.1%**. Also affected: **NKE (competitor) and UAA (peer)**.
- (candidate) [d, model, news:144431214] **Robinhood Markets** (HOOD) launched crypto perpetual futures for eligible U.S. customers, weeks after introducing the product at its summit. The stock **outperformed its sector by 6.0%**, and **MORN (supplier) and BULL (competitor)** are also exposed.
- (candidate) [e, model, news:144461594] **Super Micro Computer** (SMCI) said it blocked Megaspeed and is not charged or a target of the investigation. The stock **outperformed its sector by 6.0%**, and **SNDK (supplier) and WDC (supplier)** are also exposed.
- (candidate) [f, template, news:144464707] **Pultegroup** (PHM) got an analyst rating change; the stock **outperformed its sector by 4.0%**. Also affected: **DHI (peer) and NVR (peer)**.

**Tomorrow**

Earnings: **CIEN** before the open (Falcon expects **9.8%**, options imply **12.2%**) and **COST** after the close (Falcon expects **2.4%**, options imply **3.2%**).

Macro: CPI inflation report at **8:30 AM ET**.

Validator notes: story c: more than 35 words; story f: advice language "Buy"; 167 words (more than 130)

### Raw model output (template)

```json
{
  "market": "The {spx} {spx_move}, the {ndx} {ndx_move} and the {rut} {rut_move} {market_basis}; the {ten_year} {ten_year_move} and the {vix} {vix_move}, after {macro} came {macro_when}.",
  "stories": [
    {
      "id": "a",
      "text": "{a_company} (MU) said buybacks under its expanded authorization can start in December, combining programmatic and opportunistic repurchases. The stock {a_reaction}, and {a_also} are also exposed."
    },
    {
      "id": "b",
      "text": "{b_company} (SNPS) reported record quarterly revenue, a larger backlog and fiscal targets that {b_vs}. The stock {b_reaction}, and {b_also} are also exposed."
    },
    {
      "id": "c",
      "text": "{c_company} (LULU) reported a quarter that {c_vs}, cut its full-year outlook and said it will exit footwear. The stock {c_reaction}, and {c_also} are also exposed."
    },
    {
      "id": "d",
      "text": "{d_company} (HOOD) launched crypto perpetual futures for eligible U.S. customers, weeks after introducing the product at its summit. The stock {d_reaction}, and {d_also} are also exposed."
    },
    {
      "id": "e",
      "text": "{e_company} (SMCI) said it blocked Megaspeed and is not charged or a target of the investigation. The stock {e_reaction}, and {e_also} are also exposed."
    },
    {
      "id": "f",
      "text": "Citigroup upgraded {f_company} (PHM) to Buy and raised its price target. The stock {f_reaction}, and {f_also} are also exposed."
    }
  ]
}
```

### Facts the model read (digit-free)

```json
{
  "edition": "After the close",
  "market": {
    "basis": "{market_basis}",
    "all_indexes": "{indexes_direction}",
    "indexes": [
      {
        "name": "{spx}",
        "move": "{spx_move}",
        "direction": "flat"
      },
      {
        "name": "{ndx}",
        "move": "{ndx_move}",
        "direction": "up"
      },
      {
        "name": "{rut}",
        "move": "{rut_move}",
        "direction": "up"
      }
    ],
    "ten_year": {
      "name": "{ten_year}",
      "move": "{ten_year_move}",
      "direction": "down"
    },
    "vix": {
      "name": "{vix}",
      "move": "{vix_move}",
      "direction": "down"
    }
  },
  "macro_release": {
    "name": "{macro}",
    "when": "{macro_when}",
    "status": "released",
    "result": null,
    "compared_with": null
  },
  "market_placeholders": {
    "{market_basis}": "at the close",
    "{spx}": "S&P [number]",
    "{spx_move}": "was little changed",
    "{ndx}": "Nasdaq-[number]",
    "{ndx_move}": "rose [number]",
    "{rut}": "Russell [number]",
    "{rut_move}": "rose [number]",
    "{indexes_direction}": "were mixed",
    "{ten_year}": "[number]-year yield",
    "{ten_year_move}": "fell [number] basis points to [number]",
    "{vix}": "VIX",
    "{vix_move}": "fell [number] points to [number]",
    "{macro}": "the FOMC rate decision",
    "{macro_when}": "out at [number]:[number] PM ET"
  },
  "quiet_day": false,
  "stories": [
    {
      "id": "a",
      "company": "{a_company}",
      "ticker": "MU",
      "event_type": "buyback dividend",
      "headline": "Micron's Expanded Buyback Can Start on Dec. [number]. Here's What I Think of the Stock Now.",
      "what_happened": "Buybacks under the [number] authorization can start Dec. [number], combining programmatic and opportunistic repurchases, per the CFO.",
      "against_expectations": null,
      "market_reaction": "{a_reaction}",
      "also_affected": "{a_also}",
      "placeholders": {
        "{a_company}": "Micron Technology",
        "{a_reaction}": "outperformed its sector by [number]",
        "{a_also}": "LRCX (supplier) and RMBS (supplier)"
      }
    },
    {
      "id": "b",
      "company": "{b_company}",
      "ticker": "SNPS",
      "event_type": "earnings result",
      "headline": "SNPS [number]-K: Results of Operations. Synopsys Posts Financial Results for Fourth Quarter and Fiscal Year [number]",
      "what_happened": "Record Q[number] revenue of [number], backlog up more than [number] to about [number], and fiscal [number] targets issued.",
      "against_expectations": "{b_vs}",
      "market_reaction": "{b_reaction}",
      "also_affected": "{b_also}",
      "placeholders": {
        "{b_company}": "Synopsys",
        "{b_vs}": "beat expectations",
        "{b_reaction}": "outperformed its sector by [number]",
        "{b_also}": "CDNS (competitor) and PLTR (peer)"
      }
    },
    {
      "id": "c",
      "company": "{c_company}",
      "ticker": "LULU",
      "event_type": "earnings result",
      "headline": "lululemon athletica inc. Reports Third Quarter Fiscal [number] Results; Announces Plan to Exit Footwear Category",
      "what_happened": "Q[number] beat company guidance, but full-year outlook was lowered and lululemon will exit footwear in the first half of [number].",
      "against_expectations": "{c_vs}",
      "market_reaction": "{c_reaction}",
      "also_affected": "{c_also}",
      "placeholders": {
        "{c_company}": "lululemon athletica",
        "{c_vs}": "were mixed against expectations",
        "{c_reaction}": "outperformed its sector by [number]",
        "{c_also}": "NKE (competitor) and UAA (peer)"
      }
    },
    {
      "id": "d",
      "company": "{d_company}",
      "ticker": "HOOD",
      "event_type": "product launch",
      "headline": "Robinhood Brings Crypto Perpetual Futures To US Users With Up To [number]X Bitcoin And Ethereum Leverage Limit",
      "what_happened": "Robinhood launched crypto perpetual futures for eligible U.S. customers, about [number] weeks after introducing the product at its HOOD Summit.",
      "against_expectations": null,
      "market_reaction": "{d_reaction}",
      "also_affected": "{d_also}",
      "placeholders": {
        "{d_company}": "Robinhood Markets",
        "{d_reaction}": "outperformed its sector by [number]",
        "{d_also}": "MORN (supplier) and BULL (competitor)"
      }
    },
    {
      "id": "e",
      "company": "{e_company}",
      "ticker": "SMCI",
      "event_type": "regulatory or legal",
      "headline": "Super Micro Stock Rises After Firm Says It Blocked Megaspeed",
      "what_happened": "Super Micro says it blocked Megaspeed in February [number], has not been charged and is not a target of the investigation.",
      "against_expectations": null,
      "market_reaction": "{e_reaction}",
      "also_affected": "{e_also}",
      "placeholders": {
        "{e_company}": "Super Micro Computer",
        "{e_reaction}": "outperformed its sector by [number]",
        "{e_also}": "SNDK (supplier) and WDC (supplier)"
      }
    },
    {
      "id": "f",
      "company": "{f_company}",
      "ticker": "PHM",
      "event_type": "analyst rating",
      "headline": "Citigroup Upgrades PulteGroup to Buy, Raises Price Target to [number]",
      "what_happened": "Citigroup moved PulteGroup from Neutral to Buy and lifted its price target to [number] from [number].",
      "against_expectations": null,
      "market_reaction": "{f_reaction}",
      "also_affected": "{f_also}",
      "placeholders": {
        "{f_company}": "Pultegroup",
        "{f_reaction}": "outperformed its sector by [number]",
        "{f_also}": "DHI (peer) and NVR (peer)"
      }
    }
  ]
}
```

### Facts object (stored with the brief; placeholder values filled by code)

```json
{
  "v": 1,
  "promptVersion": "brief-v1",
  "edition": "afterclose",
  "editionLabel": "After the close",
  "key": "afterclose:2026-12-09",
  "asOf": "2026-12-09T21:30:00.000Z",
  "market": {
    "basis": "close",
    "asOfMs": 1796850000000,
    "indexes": {
      "spx": {
        "level": 7258.06982421875,
        "changePct": 0.013638351555922412
      },
      "ndx": {
        "level": 26852.439453125,
        "changePct": 0.603410496439083
      },
      "rut": {
        "level": 2734.860107421875,
        "changePct": 0.6762446117430709
      }
    },
    "tenYear": {
      "level": 4.936999797821045,
      "changeBp": -6.700038909912109
    },
    "vix": {
      "level": 20.729999542236328,
      "change": -1.1000003814697266
    },
    "source": "Yahoo Finance chart",
    "label": "at the close"
  },
  "macro": {
    "id": "macro:fomc:2026-12-09",
    "name": "FOMC rate decision, with projections",
    "release": "fomc",
    "date": "2026-12-09",
    "atMs": 1796842800000,
    "timeLabel": "2:00 PM ET",
    "actual": null,
    "consensus": null,
    "prior": null,
    "unit": "",
    "released": true,
    "comparison": null
  },
  "stories": [
    {
      "storyId": "news:144468721",
      "members": [
        "news:144468715",
        "news:144468721"
      ],
      "ticker": "MU",
      "company": "Micron Technology",
      "eventType": "buyback_dividend",
      "eventAt": "2026-12-09T18:05:01.000Z",
      "headline": "Micron's Expanded Buyback Can Start on Dec. 9. Here's What I Think of the Stock Now.",
      "whatIsNew": "Buybacks under the $35.16 billion authorization can start Dec. 9, combining programmatic and opportunistic repurchases, per the CFO.",
      "verdict": "no_expectation",
      "move": 0.08410478643820729,
      "traded": true,
      "ripple": null,
      "tickers": [
        "MU",
        "SKHY",
        "FTNT",
        "LRCX",
        "NVDA",
        "RMBS",
        "PENG",
        "AMAT",
        "TSM",
        "AVGO",
        "DELL",
        "HPE",
        "NTAP"
      ],
      "tier": 2,
      "score": 0.08410478643820729,
      "id": "a"
    },
    {
      "storyId": "filing:1119312526491035",
      "members": [
        "news:144424267",
        "filing:1119312526491035",
        "news:144424266",
        "news:144462714",
        "news:144429242",
        "news:144463632",
        "news:144431206",
        "news:144466461",
        "news:144466460",
        "news:144466444",
        "news:144431207",
        "news:144424760",
        "news:144468828",
        "news:144468826",
        "news:144425296"
      ],
      "ticker": "SNPS",
      "company": "Synopsys",
      "eventType": "earnings_result",
      "eventAt": "2026-12-08T21:19:16.000Z",
      "headline": "SNPS 8-K: Results of Operations. Synopsys Posts Financial Results for Fourth Quarter and Fiscal Year 2026",
      "whatIsNew": "Record Q4 revenue of $2.612 billion, backlog up more than $3 billion to about $14 billion, and fiscal 2027 targets issued.",
      "verdict": "above",
      "move": 0.08110051999327528,
      "traded": true,
      "ripple": {
        "ticker": "CRM",
        "move": -0.04873316672812611
      },
      "tickers": [
        "SNPS",
        "CDNS",
        "MSFT",
        "AMBA",
        "KRC",
        "FROG",
        "ANT",
        "PLTR",
        "ORCL",
        "CRWD",
        "SAP",
        "SHOP",
        "CRM"
      ],
      "tier": 2,
      "score": 0.08110051999327528,
      "id": "b"
    },
    {
      "storyId": "news:144424369",
      "members": [
        "news:144462793",
        "news:144424365",
        "news:144424369",
        "filing:1139718726000149",
        "news:144424366",
        "news:144424362",
        "news:144456908",
        "news:144425382",
        "news:144429973",
        "news:144429974",
        "news:144429978",
        "news:144464185",
        "news:144467940",
        "news:144467937",
        "news:144466643",
        "news:144467936",
        "news:144466538",
        "news:144466641",
        "news:144466622",
        "news:144462790",
        "news:144465501",
        "news:144462789",
        "news:144462791",
        "news:144465510",
        "news:144425560",
        "news:144425561",
        "news:144468983",
        "news:144425567",
        "news:144425053",
        "news:144424311"
      ],
      "ticker": "LULU",
      "company": "lululemon athletica",
      "eventType": "earnings_result",
      "eventAt": "2026-12-08T21:05:00.000Z",
      "headline": "lululemon athletica inc. Reports Third Quarter Fiscal 2026 Results; Announces Plan to Exit Footwear Category",
      "whatIsNew": "Q3 beat company guidance, but full-year outlook was lowered and lululemon will exit footwear in the first half of 2027.",
      "verdict": "mixed",
      "move": 0.040716795763071634,
      "traded": true,
      "ripple": {
        "ticker": "UAA",
        "move": 0.07108352564578524
      },
      "tickers": [
        "LULU",
        "NKE",
        "ONON",
        "AS",
        "PTON",
        "UAA",
        "UA",
        "COLM",
        "LEVI",
        "GIL",
        "FIGS",
        "ZGN",
        "CRI"
      ],
      "tier": 2,
      "score": 0.07108352564578524,
      "id": "c"
    },
    {
      "storyId": "news:144431214",
      "members": [
        "news:144431214"
      ],
      "ticker": "HOOD",
      "company": "Robinhood Markets",
      "eventType": "product_launch",
      "eventAt": "2026-12-09T03:45:39.000Z",
      "headline": "Robinhood Brings Crypto Perpetual Futures To US Users With Up To 10X Bitcoin And Ethereum Leverage Limit",
      "whatIsNew": "Robinhood launched crypto perpetual futures for eligible U.S. customers, about 10 weeks after introducing the product at its HOOD Summit.",
      "verdict": "no_expectation",
      "move": 0.06026462626312434,
      "traded": true,
      "ripple": null,
      "tickers": [
        "HOOD",
        "BULL",
        "IBKR",
        "SCHW",
        "MORN",
        "GEN",
        "MS",
        "GS",
        "BLK",
        "RJF",
        "NMR",
        "VIRT"
      ],
      "tier": 2,
      "score": 0.06026462626312434,
      "id": "d"
    },
    {
      "storyId": "news:144461594",
      "members": [
        "news:144461594"
      ],
      "ticker": "SMCI",
      "company": "Super Micro Computer",
      "eventType": "regulatory_or_legal",
      "eventAt": "2026-12-09T11:34:41.000Z",
      "headline": "Super Micro Stock Rises After Firm Says It Blocked Megaspeed",
      "whatIsNew": "Super Micro says it blocked Megaspeed in February 2025, has not been charged and is not a target of the investigation.",
      "verdict": "no_expectation",
      "move": 0.06021383039005013,
      "traded": true,
      "ripple": null,
      "tickers": [
        "SMCI",
        "DELL",
        "HPE",
        "NTNX",
        "RBRK",
        "INGM",
        "SNDK",
        "WDC",
        "STX",
        "AAPL",
        "IBM",
        "P",
        "MU"
      ],
      "tier": 2,
      "score": 0.06021383039005013,
      "id": "e"
    },
    {
      "storyId": "news:144464707",
      "members": [
        "news:144464707"
      ],
      "ticker": "PHM",
      "company": "Pultegroup",
      "eventType": "analyst_rating",
      "eventAt": "2026-12-09T08:53:29.000Z",
      "headline": "Citigroup Upgrades PulteGroup to Buy, Raises Price Target to $161",
      "whatIsNew": "Citigroup moved PulteGroup from Neutral to Buy and lifted its price target to $161 from $127.",
      "verdict": "no_expectation",
      "move": 0.0395038102523082,
      "traded": true,
      "ripple": null,
      "tickers": [
        "PHM",
        "DHI",
        "NVR",
        "TOL",
        "MTH",
        "KBH",
        "MHO",
        "GRBK",
        "ECG"
      ],
      "tier": 2,
      "score": 0.0395038102523082,
      "id": "f"
    }
  ],
  "quiet": false,
  "next": {
    "heading": "Tomorrow",
    "multiDay": false,
    "earnings": [
      {
        "ticker": "CIEN",
        "date": "2026-12-10",
        "time": "before_open",
        "falcon": 0.09828468172666523,
        "options": 0.12191029357686524
      },
      {
        "ticker": "COST",
        "date": "2026-12-10",
        "time": "after_close",
        "falcon": 0.023714161776160834,
        "options": 0.032094404548889476
      }
    ],
    "earningsMore": false,
    "macro": [
      {
        "name": "CPI inflation report",
        "date": "2026-12-10",
        "timeLabel": "8:30 AM ET"
      }
    ],
    "lockups": [],
    "index": []
  },
  "tickerStories": [
    {
      "ticker": "ALMS",
      "storyId": "filing:1110465926135956",
      "headline": "ALMS 8-K: Director or Officer Change. Alumis Announces U.S. NDA Submission for Envudeucitinib in Moderate-to-Severe Plaque Psoriasis and Strategic Reorganization"
    },
    {
      "ticker": "AVGO",
      "storyId": "filing:1173016826000089",
      "headline": "AVGO 8-K: Results of Operations; Other Events. Broadcom Inc. Announces Fourth Quarter and Fiscal Year 2026 Financial Results and Quarterly Dividend"
    },
    {
      "ticker": "FEIM",
      "storyId": "filing:1118518526005898",
      "headline": "FEIM 8-K: Results of Operations. Frequency Electronics, Inc. Announces Second Quarter Of Fiscal Year 2027 Financial Results"
    },
    {
      "ticker": "BV",
      "storyId": "filing:1110465926135952",
      "headline": "BV 8-K: Entry into a Material Agreement (BrightView Holdings, Inc.)"
    },
    {
      "ticker": "CORT",
      "storyId": "filing:1119312526492071",
      "headline": "CORT 8-K: Director or Officer Change. Corcept Appoints Joshua Murray as Chief Financial Officer"
    },
    {
      "ticker": "KKR",
      "storyId": "filing:1114036126047536",
      "headline": "KKR 8-K: Other Events (KKR & Co. Inc.)"
    },
    {
      "ticker": "CULP",
      "storyId": "filing:1119312526492065",
      "headline": "CULP 8-K: Results of Operations. CULP ANNOUNCES SECOND QUARTER FISCAL 2027 RESULTS"
    },
    {
      "ticker": "SPWH",
      "storyId": "filing:1119312526492051",
      "headline": "SPWH 8-K: Results of Operations. Sportsman’s Warehouse Holdings, Inc. Announces"
    },
    {
      "ticker": "HP",
      "storyId": "filing:1004676526000066",
      "headline": "HP 8-K: Other Events (Helmerich & Payne, Inc.)"
    },
    {
      "ticker": "PROK",
      "storyId": "filing:1119312526492050",
      "headline": "PROK 424B5: Prospectus Supplement for an Offering (PROKIDNEY CORP.)"
    },
    {
      "ticker": "JACK",
      "storyId": "filing:1080788226000109",
      "headline": "JACK 8-K: Results of Operations. Jack in the Box Inc. Reports Fourth Quarter and Full-Year 2026 Earnings"
    },
    {
      "ticker": "BLND",
      "storyId": "filing:1185574726000077",
      "headline": "BLND 8-K: Delisting or Listing Rule Notice. Blend Receives Continued Listing Standard Notice from NYSE"
    },
    {
      "ticker": "OXM",
      "storyId": "filing:1007528826000106",
      "headline": "OXM 8-K: Results of Operations. Oxford: Owner of Tommy Bahama, Lilly Pulitzer and Johnny Was Reports Third Quarter Results"
    },
    {
      "ticker": "SKIL",
      "storyId": "filing:1143774926039244",
      "headline": "SKIL 8-K: Results of Operations. Skillsoft Reports Financial Results for the Third Quarter of Fiscal 2027"
    },
    {
      "ticker": "DAKT",
      "storyId": "filing:1162828026078138",
      "headline": "DAKT 8-K: Results of Operations. Daktronics, Inc. Announces Fiscal 2027 Second Quarter Results"
    },
    {
      "ticker": "ADBE",
      "storyId": "filing:1079634326000177",
      "headline": "ADBE 8-K: Results of Operations. Adobe Closes FY26 With Record Revenue and Operating Cash Flow"
    },
    {
      "ticker": "SBRA",
      "storyId": "filing:1149229826000035",
      "headline": "SBRA 8-K: Entry into a Material Agreement; New Debt or Financial Obligation; Other Events. Sabra Health Care REIT, Inc., Renews and Extends its Credit Facility"
    },
    {
      "ticker": "CRWV",
      "storyId": "filing:1176962826000490",
      "headline": "CRWV 8-K: Other Events. CoreWeave Announces the Pricing of a $3.0 Billion Equity Offering"
    },
    {
      "ticker": "POLA",
      "storyId": "filing:1149315226055998",
      "headline": "POLA 8-K: Delisting or Listing Rule Notice (Polar Power, Inc.)"
    },
    {
      "ticker": "SNTG",
      "storyId": "filing:1121390026128028",
      "headline": "SNTG 6-K: Report of a Foreign Issuer. Sentage Holdings Inc. Announces Unaudited Financial Results for the First Six Months of Fiscal Year 2026"
    },
    {
      "ticker": "ASYS",
      "storyId": "filing:1072050026000014",
      "headline": "ASYS 8-K: Results of Operations; Other Events. Amtech Systems Reports Fiscal 2026 Fourth Quarter Financial Results"
    },
    {
      "ticker": "ATEN",
      "storyId": "filing:1119312526492023",
      "headline": "ATEN 8-K: Entry into a Material Agreement; Other Events. A10 Networks Announces Pricing of $100.0 Million Offering of Common Stock"
    },
    {
      "ticker": "UAMY",
      "storyId": "filing:1110465926135907",
      "headline": "UAMY 8-K: Regulation FD Disclosure. Fourth Quarter 2026 Antimony Production Guidance"
    },
    {
      "ticker": "WFC",
      "storyId": "news:144468762",
      "headline": "Wells Fargo Stocks Move Higher as Scharf Trims Buybacks, Calls Cyber Top Risk"
    },
    {
      "ticker": "JPM",
      "storyId": "news:144468710",
      "headline": "JPMorgan Chase & Co. Raises 2027 Expense Outlook to $117 Billion as Investment Plans Grow"
    },
    {
      "ticker": "MU",
      "storyId": "news:144468721",
      "headline": "Micron's Expanded Buyback Can Start on Dec. 9. Here's What I Think of the Stock Now."
    },
    {
      "ticker": "PEP",
      "storyId": "news:144468769",
      "headline": "PepsiCo overhauls U.S. leadership and halts supply chain integration - CNBC"
    },
    {
      "ticker": "BTI",
      "storyId": "filing:1095015726001335",
      "headline": "BTI 6-K: Report of a Foreign Issuer. British American Tobacco p.l.c. (the “Company”)"
    },
    {
      "ticker": "SEIC",
      "storyId": "filing:1035089426000065",
      "headline": "SEIC 8-K: Other Events (SEI INVESTMENTS CO)"
    },
    {
      "ticker": "AMOD",
      "storyId": "filing:1149315226055968",
      "headline": "AMOD 8-K: Entry into a Material Agreement; Completion of an Acquisition or Disposition; Acceleration of a Financial Obligation; Director or Officer Change; Other Events (ALPHA MODUS HOLDINGS, INC.)"
    },
    {
      "ticker": "LAD",
      "storyId": "news:144468080",
      "headline": "America’s Largest Car Dealership Group Agrees to Pay $4.2 Million Over Alleged Hidden Markups"
    },
    {
      "ticker": "RUBI",
      "storyId": "filing:1117184326007969",
      "headline": "RUBI 424B5: Prospectus Supplement for an Offering (Rubico Inc.)"
    },
    {
      "ticker": "NUS",
      "storyId": "filing:1114036126047473",
      "headline": "NUS 8-K: Other Events. Investment Group Led by Sandlot Partners and Including Nu Skin Founders to Acquire Nu Skin Enterprises"
    },
    {
      "ticker": "NFLX",
      "storyId": "news:144466233",
      "headline": "Netflix (NFLX) Loses Deal, Replaces Chair And Cuts 1,000 Jobs"
    },
    {
      "ticker": "DRMA",
      "storyId": "filing:1149315226055965",
      "headline": "DRMA 8-K: Delisting or Listing Rule Notice (Dermata Therapeutics, Inc.)"
    },
    {
      "ticker": "RPID",
      "storyId": "filing:1119312526491621",
      "headline": "RPID SC TO-T/A: Amended Tender Offer (RAPID MICRO BIOSYSTEMS, INC.)"
    },
    {
      "ticker": "AAPL",
      "storyId": "news:144465957",
      "headline": "Apple pushes back against a massive $2 billion regulatory blow"
    },
    {
      "ticker": "HUBC",
      "storyId": "news:8874699",
      "headline": "HUB Cyber Security to change name to Republic Strategic Metals after acquiring Brazilian Transition Metals; shares soar"
    },
    {
      "ticker": "GPC",
      "storyId": "news:144465058",
      "headline": "Genuine Parts Company Announces Motion Spin-Off Targets and Early February 2027 Separation Timeline"
    },
    {
      "ticker": "CAN",
      "storyId": "filing:1110465926135797",
      "headline": "CAN 6-K: Report of a Foreign Issuer. Canaan Inc. Provides Business Update and Reaffirms Commitment to Share Repurchases"
    },
    {
      "ticker": "NEE",
      "storyId": "news:144467745",
      "headline": "NextEra, Dominion reach agreement with South Carolina stakeholders on $66.8B merger"
    },
    {
      "ticker": "RAVE",
      "storyId": "filing:1114036126047465",
      "headline": "RAVE 8-K: Director or Officer Change (RAVE RESTAURANT GROUP, INC.)"
    },
    {
      "ticker": "ARXS",
      "storyId": "filing:1095010326019021",
      "headline": "ARXS 8-K: Other Events. Arxis Announces Pricing of Upsized Secondary Public Offering"
    },
    {
      "ticker": "SIF",
      "storyId": "filing:1162828026078034",
      "headline": "SIF 8-K: Results of Operations. SIFCO Industries, Inc. (\"SIFCO\") Announces"
    },
    {
      "ticker": "WAVE",
      "storyId": "filing:1121390026127871",
      "headline": "WAVE 6-K: Report of a Foreign Issuer. Eco Wave Power Receives Letter of Intent from Kosrae Utility Authority to Explore Up to 329 MW of Wave Energy Capacity in Micronesia"
    },
    {
      "ticker": "PPIH",
      "storyId": "filing:1143774926039193",
      "headline": "PPIH 8-K: Results of Operations. Perma-Pipe International Holdings, Inc. Announces Third Quarter 2026 Financial Results"
    },
    {
      "ticker": "TRBG",
      "storyId": "filing:1121390026127867",
      "headline": "TRBG 6-K: Report of a Foreign Issuer. TurboGen Announces Leadership Transition to Support Shift to Industrial Manufacturing and Installations in the U.S. and Europe"
    },
    {
      "ticker": "WFF",
      "storyId": "filing:1121390026127865",
      "headline": "WFF 424B5: Prospectus Supplement for an Offering (WF Holding Ltd)"
    },
    {
      "ticker": "LSAK",
      "storyId": "filing:1106299326006450",
      "headline": "LSAK 8-K: Entry into a Material Agreement; New Debt or Financial Obligation. Lesaka Amends Senior Financing Arrangements to Support Strategic Growth Initiatives"
    },
    {
      "ticker": "AIOS",
      "storyId": "filing:1121390026127860",
      "headline": "AIOS 13D: Better Way Holdings Limited reports a stake of 5% or more (71.02%)"
    },
    {
      "ticker": "MTN",
      "storyId": "news:144464553",
      "headline": "Vail Resorts Board of Directors Issues Statement on Greg Meyer Decision to Support Vail Resorts Director Nominees"
    },
    {
      "ticker": "PPBT",
      "storyId": "filing:1121390026127856",
      "headline": "PPBT 424B4: Final Prospectus for an Offering (PURPLE BIOTECH LTD.)"
    },
    {
      "ticker": "DEO",
      "storyId": "news:144462918",
      "headline": "Diageo plc announces change to its Board of Directors"
    },
    {
      "ticker": "BBTX",
      "storyId": "filing:1162828026078023",
      "headline": "BBTX 8-K: Results of Operations. Bambusa Therapeutics Reports Third Quarter 2026 Financial Results and Business Updates"
    },
    {
      "ticker": "ACTG",
      "storyId": "filing:1093454926000053",
      "headline": "ACTG 8-K: Other Events. Acacia Research Corporation Announces $10 Million Stock Repurchase Program"
    },
    {
      "ticker": "VAC",
      "storyId": "filing:1152435826000044",
      "headline": "VAC 8-K: Regulation FD Disclosure. Marriott Vacations Worldwide Raises 2026 Guidance and Unveils Next Chapter of Growth and Long-Term Financial Outlook at Investor Day"
    },
    {
      "ticker": "SHO",
      "storyId": "filing:1129581026000011",
      "headline": "SHO 8-K: Regulation FD Disclosure. COMPANY PRESENTATION December 2026"
    },
    {
      "ticker": "PETS",
      "storyId": "filing:1121390026127852",
      "headline": "PETS 13D/A: SilverCape Investments Limited amends its stake filing (11.6%)"
    },
    {
      "ticker": "TFC",
      "storyId": "news:144466503",
      "headline": "Truist aims to exit $7.5B insurance finance business"
    },
    {
      "ticker": "BZ",
      "storyId": "filing:1110465926135765",
      "headline": "BZ 6-K: Report of a Foreign Issuer. KANZHUN LIMITED Announces Pricing of US$495 Million Convertible Senior Notes and US$180 Million Concurrent Delta Repurchase"
    },
    {
      "ticker": "CE",
      "storyId": "news:144462919",
      "headline": "Celanese Corporation Introduces five-year CAGR Targets of More Than 10% for Free Cash Flow and More Than 15% for Adjusted Earnings Per Share"
    },
    {
      "ticker": "WLFC",
      "storyId": "filing:1101816426000096",
      "headline": "WLFC 8-K: Entry into a Material Agreement. Lynn Mailliard Kohler"
    },
    {
      "ticker": "CYPH",
      "storyId": "filing:1110465926135755",
      "headline": "CYPH 8-K: Charter or Bylaw Amendment. Cypherpunk Technologies Announces Reverse Stock Split To Broaden Investor Access"
    },
    {
      "ticker": "AUID",
      "storyId": "filing:1121390026127845",
      "headline": "AUID 8-K: Entry into a Material Agreement; Unregistered Sale of Equity Securities; Change to Shareholder Rights; Charter or Bylaw Amendment; Other Events (authID Inc.)"
    },
    {
      "ticker": "ALDX",
      "storyId": "filing:1119312526491550",
      "headline": "ALDX 8-K: Other Events (Aldeyra Therapeutics, Inc.)"
    },
    {
      "ticker": "SLXN",
      "storyId": "filing:1117891326005603",
      "headline": "SLXN 8-K: Entry into a Material Agreement; Unregistered Sale of Equity Securities (Silexion Therapeutics Corp)"
    },
    {
      "ticker": "ANTA",
      "storyId": "filing:1117184326007965",
      "headline": "ANTA 6-K: Report of a Foreign Issuer. Antalpha Reports Third Quarter 2026 Results"
    },
    {
      "ticker": "ZCMD",
      "storyId": "filing:1121390026127843",
      "headline": "ZCMD 6-K: Report of a Foreign Issuer. Zhongchao Inc. Announces Pricing of $3 Million Registered Offering"
    },
    {
      "ticker": "ROIV",
      "storyId": "news:144462805",
      "headline": "Roivant Provides Key Updates at 2026 Investor Day, Including Early Positive Data from PHactor Study, Completed Enrollment of Graves’ Disease Program for IMVT-1402, and Path to 6+ New Launches by End of 2030"
    },
    {
      "ticker": "J",
      "storyId": "news:144462781",
      "headline": "Jacobs to design, build and operate new wastewater treatment facility in Oregon"
    },
    {
      "ticker": "SMCI",
      "storyId": "news:144461594",
      "headline": "Super Micro Stock Rises After Firm Says It Blocked Megaspeed"
    },
    {
      "ticker": "UBER",
      "storyId": "news:144461810",
      "headline": "Arete Downgrades Uber, Lyft To ‘Sell,’ Warns Of Autonomous Vehicle Disruption —What Investors Need To Know"
    },
    {
      "ticker": "HAFN",
      "storyId": "filing:1114036126047440",
      "headline": "HAFN 6-K: Report of a Foreign Issuer. HAFNIA LIMITED: Updated key information relating to dividend for the third quarter 2026"
    },
    {
      "ticker": "BA",
      "storyId": "news:144461143",
      "headline": "Boeing Prepares to Cut 2,500 Commercial Aircraft Jobs as 737 Production Challenges Continue"
    },
    {
      "ticker": "TIGO",
      "storyId": "filing:1095010326019020",
      "headline": "TIGO 6-K: Report of a Foreign Issuer. REPORT OF FOREIGN PRIVATE ISSUER"
    },
    {
      "ticker": "SPOT",
      "storyId": "filing:1114036126047437",
      "headline": "SPOT 6-K: Report of a Foreign Issuer. REPORT OF FOREIGN PRIVATE ISSUER"
    },
    {
      "ticker": "VESI",
      "storyId": "filing:1182912626013251",
      "headline": "VESI 8-K: Entry into a Material Agreement (Vesicor Therapeutics Holdings, Inc.)"
    },
    {
      "ticker": "ICLR",
      "storyId": "news:144465775",
      "headline": "Wells Fargo Initiates Coverage On Icon with Equal-Weight Rating, Announces Price Target of $220"
    },
    {
      "ticker": "SPCX",
      "storyId": "news:144460160",
      "headline": "Pentagon to Buy $13 Billion Worth of Satellite Services -- And SpaceX Could Take 96% of It"
    },
    {
      "ticker": "GH",
      "storyId": "news:144465738",
      "headline": "Wells Fargo Initiates Coverage On Guardant Health with Overweight Rating, Announces Price Target of $230"
    },
    {
      "ticker": "FTRE",
      "storyId": "news:144465297",
      "headline": "Wells Fargo Initiates Coverage On Fortrea Holdings with Overweight Rating, Announces Price Target of $30"
    },
    {
      "ticker": "ENSG",
      "storyId": "news:144465762",
      "headline": "The Ensign Group To Acquire 38 Texas Skilled Nursing Facilities With 4,538 Beds, Expected To Close March 1, 2027"
    },
    {
      "ticker": "LDOS",
      "storyId": "news:144465780",
      "headline": "Leidos To Deliver 40+ Sea Dart Unmanned Undersea Vehicles To The U.S. Navy Through Multiple Contracts , Including $22M Award From Defense Logistics Agency"
    },
    {
      "ticker": "CODX",
      "storyId": "news:144465321",
      "headline": "EXCLUSIVE: Co-Diagnostics Joint Venture Receives Indian Regulatory Clearance for Tuberculosis Test"
    },
    {
      "ticker": "TMO",
      "storyId": "news:144465445",
      "headline": "Wells Fargo Initiates Coverage On Thermo Fisher Scientific with Overweight Rating, Announces Price Target of $850"
    },
    {
      "ticker": "GENI",
      "storyId": "news:144464510",
      "headline": "Wedbush Initiates Coverage On Genius Sports with Neutral Rating, Announces Price Target of $6.25"
    },
    {
      "ticker": "RGEN",
      "storyId": "news:144464936",
      "headline": "Wells Fargo Initiates Coverage On Repligen with Overweight Rating, Announces Price Target of $220"
    },
    {
      "ticker": "FFAI",
      "storyId": "news:144464028",
      "headline": "Faraday Future Says It Already Requested Nasdaq Hearing And Is Executing Plan To Regain Compliance With Listing Standards; Company Believes It Can Execute On That Plan Accordingly; Schedules Special Meeting For December 15 To Consider Reverse Stock Split Of Up To 1-For-80"
    },
    {
      "ticker": "WST",
      "storyId": "news:144465644",
      "headline": "Wells Fargo Initiates Coverage On West Pharmaceutical Servs with Overweight Rating, Announces Price Target of $450"
    },
    {
      "ticker": "PDSB",
      "storyId": "news:144463616",
      "headline": "PDS Biotechnology Submits FDA Registrational Phase 3 Clinical Trial Protocol For PDS0301 In Patients With Metastatic Colorectal Cancer With Liver Metastases; Submission Triggers Second Tranche Of Previously Disclosed PIPE Financing"
    },
    {
      "ticker": "OESX",
      "storyId": "news:144464069",
      "headline": "Orion Energy Systems Secures Multimillion-Dollar LED Lighting Engagement Covering Up To 1,000 U.S. Facilities For Fortune 50 Company"
    },
    {
      "ticker": "SM",
      "storyId": "news:144464689",
      "headline": "JP Morgan Downgrades SM Energy to Neutral, Lowers Price Target to $37"
    },
    {
      "ticker": "ETR",
      "storyId": "news:144463301",
      "headline": "Keybanc Maintains Overweight on Entergy, Raises Price Target to $121"
    },
    {
      "ticker": "MDAI",
      "storyId": "news:144464481",
      "headline": "Spectral AI Receives First Commercial Purchase Order For Its DeepView AI System From The University Medical Center Of New Orleans Burn Center"
    },
    {
      "ticker": "INVH",
      "storyId": "news:144465467",
      "headline": "Wells Fargo Downgrades Invitation Homes to Equal-Weight, Lowers Price Target to $29"
    },
    {
      "ticker": "GEHC",
      "storyId": "news:144465244",
      "headline": "Citigroup Downgrades GE HealthCare Techs to Sell, Maintains Price Target to $79"
    },
    {
      "ticker": "AXP",
      "storyId": "news:144454284",
      "headline": "American Express CEO Targets Mid-Teens EPS Growth in 2027 Despite Headwinds"
    },
    {
      "ticker": "DBX",
      "storyId": "news:144463345",
      "headline": "Citizens Initiates Coverage On Dropbox with Market Perform Rating"
    },
    {
      "ticker": "OSUR",
      "storyId": "news:144463456",
      "headline": "OraSure Technologies ~7.1% Shareholder Islet Management Issues Letter To Board Expressing Serious Concerns With Leadership And Direction; Lists Requests To Help Unlock Shareholder Value"
    },
    {
      "ticker": "FIS",
      "storyId": "news:144464795",
      "headline": "JP Morgan Downgrades Fidelity National Info to Underweight, Lowers Price Target to $30"
    },
    {
      "ticker": "MRCY",
      "storyId": "news:144464536",
      "headline": "Mercury Systems Receives Multiple Contract Awards From L3Harris Technologies For Guidance Modules To Enhance Performance Of U.S. Army Precision Munitions; Company's Total Bookings For Effector Programs Are $245M In 2026 To Date"
    },
    {
      "ticker": "CLYD",
      "storyId": "news:144464471",
      "headline": "Clywedog Therapeutics Announces Phase 1 Data Showing Dose-Dependent Reduction In Gluten-Related Symptoms And Inflammatory Markers With VTP-1000"
    },
    {
      "ticker": "OPNW",
      "storyId": "news:144465496",
      "headline": "OpenWorld, BeyondAI Sign Binding IP-Backed Financing Term Sheet To Advance Strategic Partnership"
    },
    {
      "ticker": "INNV",
      "storyId": "news:144465623",
      "headline": "InnovAge Board Approves $25 Million Share Repurchase Program"
    },
    {
      "ticker": "CNR",
      "storyId": "news:144463503",
      "headline": "UBS Upgrades Core Natural Resources to Buy, Raises Price Target to $102"
    },
    {
      "ticker": "PHM",
      "storyId": "news:144464707",
      "headline": "Citigroup Upgrades PulteGroup to Buy, Raises Price Target to $161"
    },
    {
      "ticker": "ZBH",
      "storyId": "news:144463435",
      "headline": "Citigroup Upgrades Zimmer Biomet Holdings to Buy, Raises Price Target to $126"
    },
    {
      "ticker": "CZZL",
      "storyId": "news:144464000",
      "headline": "Cizzle Brands Signs Three-Year Exclusive Distribution Agreement With Geloso Group To Expand CWENCH Hydration In Quebec"
    },
    {
      "ticker": "COO",
      "storyId": "news:144464769",
      "headline": "Citigroup Upgrades Cooper Companies to Buy, Raises Price Target to $72"
    },
    {
      "ticker": "IMUX",
      "storyId": "news:144463439",
      "headline": "Wolfe Research Downgrades Immunic to Peer Perform"
    },
    {
      "ticker": "ADP",
      "storyId": "news:144464900",
      "headline": "JP Morgan Upgrades Automatic Data Processing to Neutral, Raises Price Target to $335"
    },
    {
      "ticker": "PNW",
      "storyId": "news:144465702",
      "headline": "Keybanc Upgrades Pinnacle West Capital to Overweight, Announces $113 Price Target"
    },
    {
      "ticker": "ORCL",
      "storyId": "news:144464647",
      "headline": "Truist Securities Initiates Coverage On Oracle with Buy Rating, Announces Price Target of $150"
    },
    {
      "ticker": "CLX",
      "storyId": "news:144464910",
      "headline": "Barclays Upgrades Clorox to Equal-Weight, Raises Price Target to $112"
    },
    {
      "ticker": "QMLS",
      "storyId": "news:144465296",
      "headline": "QumulusAI Enters Five-Year, 0.5 MW Colocation Agreement For Critical IT Load In Northeast U.S., Bringing Total Footprint To 16.3 MW"
    },
    {
      "ticker": "MAS",
      "storyId": "news:144464497",
      "headline": "Truist Securities Downgrades Masco to Hold, Lowers Price Target to $80"
    },
    {
      "ticker": "APO",
      "storyId": "news:144464694",
      "headline": "Apollo Appoints Scott Kleinman As Vice Chair of AGM And Chair Of AAM’s Equity Business, Effective January 1"
    },
    {
      "ticker": "HURA",
      "storyId": "news:144464621",
      "headline": "TuHURA Biosciences Initiates Phase 1b Trial Of TBS-2025, VISTA Inhibiting Antibody, For Treatment Of mutNPM1 Relapsed/Refractory Acute Myeloid Leukemia"
    },
    {
      "ticker": "CGNT",
      "storyId": "news:144464476",
      "headline": "Cognyte Software Q3 Adj. EPS $0.18 Beats $0.11 Estimate, Sales $113.301M Beat $112.734M Estimate"
    },
    {
      "ticker": "FDXF",
      "storyId": "news:144463469",
      "headline": "Morgan Stanley Initiates Coverage On FedEx Freight Hldg Co with Equal-Weight Rating, Announces Price Target of $110"
    },
    {
      "ticker": "HRL",
      "storyId": "news:144463590",
      "headline": "Goldman Sachs Downgrades Hormel Foods to Neutral, Lowers Price Target to $21"
    },
    {
      "ticker": "CPB",
      "storyId": "news:144465745",
      "headline": "The Campbell's Q1 Adj. EPS $0.45 Beats $0.41 Estimate, Sales $2.643B Beat $2.567B Estimate"
    },
    {
      "ticker": "NGEN",
      "storyId": "news:144465018",
      "headline": "NervGen To Join Russell 3000, Russell 2000 And Russell Microcap Indexes Effective Dec. 11"
    },
    {
      "ticker": "GE",
      "storyId": "news:144464015",
      "headline": "Evercore ISI Group Initiates Coverage On GE Aerospace with Outperform Rating, Announces Price Target of $390"
    },
    {
      "ticker": "CHWY",
      "storyId": "news:144464983",
      "headline": "Chewy Q3 Adj. EPS $0.39 Beats $0.29 Estimate, Sales $3.375B Beat $3.350B Estimate"
    },
    {
      "ticker": "MBX",
      "storyId": "news:144463523",
      "headline": "MBX Biosciences Says MBX 4291 Demonstrated Robust Weight Loss, Achieving Mean Weight Reductions Of Up To 10.6% At 12 Weeks"
    },
    {
      "ticker": "CRI",
      "storyId": "news:144463306",
      "headline": "BMO Capital Downgrades Carter's to Market Perform, Lowers Price Target to $30"
    },
    {
      "ticker": "DNTH",
      "storyId": "news:144464013",
      "headline": "Dianthus Therapeutics Announces Top-line Data From Phase 2 MoMeNtum Trial Evaluating Claseprubart In Adults With Multifocal Motor Neuropathy With Statistically Significant And Clinically Meaningful Improvements Across Key Efficacy Endpoints"
    },
    {
      "ticker": "CEG",
      "storyId": "news:144463257",
      "headline": "Constellation Appoints Daniel Eggers As President And COO, Effective Jan. 1, 2027"
    },
    {
      "ticker": "PLAB",
      "storyId": "news:144464230",
      "headline": "Photronics Q4 Adj. EPS $0.55 Beats $0.48 Estimate, Sales $220.330M Beat $216.940M Estimate"
    },
    {
      "ticker": "PHVS",
      "storyId": "news:144463255",
      "headline": "Pharvaris Publishes Long-Term Phase 2 Data Showing Sustained Reduction In HAE Attacks With Deucrictibant Over 34 Months"
    },
    {
      "ticker": "JILL",
      "storyId": "news:144465647",
      "headline": "J.Jill Q3 Adj. EPS $0.67 Misses $0.72 Estimate, Sales $150.984M Miss $157.560M Estimate"
    },
    {
      "ticker": "DSGX",
      "storyId": "news:144464263",
      "headline": "Descartes Systems Group Receives TSX Approval For Normal Course Issuer Bid To Repurchase Up To 8.53M Shares"
    },
    {
      "ticker": "NUR",
      "storyId": "news:144464624",
      "headline": "HC Wainwright & Co. Initiates Coverage On Nuran Wireless with Buy Rating, Announces Price Target of $1.5"
    },
    {
      "ticker": "HUT",
      "storyId": "news:144465287",
      "headline": "HC Wainwright & Co. Assumes Hut 8 at Buy, Announces Price Target of $120"
    },
    {
      "ticker": "FDX",
      "storyId": "news:144461838",
      "headline": "FedEx Freight: Good First Report, Now Show Me 2027"
    },
    {
      "ticker": "EFXT",
      "storyId": "news:144465707",
      "headline": "Enerflex Receives TSX Normal Course Issuer Bid Approval For Up To 12,156,146 Shares, Or ~10% Of Public Float"
    },
    {
      "ticker": "GRRR",
      "storyId": "news:144441133",
      "headline": "GRRR Stock In Focus: Gorilla Technology Reportedly Seeks $1.7B For Nvidia Chips, India AI Rollout"
    },
    {
      "ticker": "VSAT",
      "storyId": "news:144445048",
      "headline": "Space42 and Viasat Incorporate Equatys"
    },
    {
      "ticker": "META",
      "storyId": "news:144467647",
      "headline": "UK’s Competition Authority Is Investigating Meta For Blocking Rival AI Bots"
    },
    {
      "ticker": "RIVN",
      "storyId": "news:144466324",
      "headline": "Rivian unveils Uber robotaxi, begins rollout of point-to-point driving technology"
    },
    {
      "ticker": "SLB",
      "storyId": "news:144436380",
      "headline": "SLB Wins Contracts for Chevron’s Venezuela Oil Drilling Expansion"
    },
    {
      "ticker": "EPM",
      "storyId": "news:144463290",
      "headline": "Evolution Petroleum Authorizes $10 Million Share Repurchase Program Through 2028, Completes $2.1 Million New Mexico Farmout"
    },
    {
      "ticker": "IONS",
      "storyId": "news:144465337",
      "headline": "Ionis Pharmaceuticals, Otsuka Report Additional Phase 3 Ulefnersen Results In FUS-ALS, Showing 72% Reduction In Risk Of Disease Progression-Related Events"
    },
    {
      "ticker": "PEGA",
      "storyId": "news:144465146",
      "headline": "Pegasystems Raises Quarterly Dividend To $0.04/Share From $0.03, Payable January 15, 2027"
    },
    {
      "ticker": "PMT",
      "storyId": "news:144463471",
      "headline": "PennyMac Mortgage Investment Trust Cuts Q4 Dividend To $0.30/Share From $0.40, Payable January 22, 2027"
    },
    {
      "ticker": "TSLA",
      "storyId": "news:144464246",
      "headline": "Tesla Stock Risks 26% Drop as Analyst Says SpaceX Merger Collapse Removes ‘Blanketed' Valuation Support, Resumes Sell Rating"
    },
    {
      "ticker": "C",
      "storyId": "news:144432971",
      "headline": "Citigroup Sees 2026 Returns Above 11% as Restructuring Gains Traction"
    },
    {
      "ticker": "HOOD",
      "storyId": "news:144431214",
      "headline": "Robinhood Brings Crypto Perpetual Futures To US Users With Up To 10X Bitcoin And Ethereum Leverage Limit"
    },
    {
      "ticker": "CRCL",
      "storyId": "news:144432975",
      "headline": "Circle Internet Group (CRCL) Will See USDC Accepted As Futures Margin December 21"
    },
    {
      "ticker": "ORC",
      "storyId": "news:144431061",
      "headline": "Orchid Island Capital, Inc. Declares December 2026 Monthly Dividend of $0.10 Per Share and Reports RMBS Portfolio Characteristics"
    },
    {
      "ticker": "SUPA",
      "storyId": "filing:1119312526491340",
      "headline": "SUPA 13D: Metaplanet Holdings, Inc. reports a stake of 5% or more (99.1%)"
    },
    {
      "ticker": "D",
      "storyId": "filing:1119312526491306",
      "headline": "D 8-K: Regulation FD Disclosure; Other Events (DOMINION ENERGY, INC)"
    },
    {
      "ticker": "NWG",
      "storyId": "news:144463577",
      "headline": "'NatWest to shift £8.5bn in pensions obligations to Rothesay in record deal' - FT"
    },
    {
      "ticker": "MWH",
      "storyId": "news:144447329",
      "headline": "SOLV Energy Announces Pricing of Public Offering of Class A Common Stock"
    },
    {
      "ticker": "NVDA",
      "storyId": "news:144429227",
      "headline": "S&P 500, Nasdaq, Dow Stage Mild Comeback As Investors Brace For Fed Decision — NVDA, ANT, TSLA, LULU In Focus"
    },
    {
      "ticker": "MTB",
      "storyId": "news:144429042",
      "headline": "M&T Bank Corporation Projects 4Q26 Net Interest Income of $1.83 to $1.85 billion"
    },
    {
      "ticker": "ACHR",
      "storyId": "filing:1119312526491269",
      "headline": "ACHR 13D: The Boeing Company reports a stake of 5% or more (19.8%)"
    },
    {
      "ticker": "SONY",
      "storyId": "news:144427475",
      "headline": "Sony struggles to meet customer demand for a popular product"
    },
    {
      "ticker": "OLP",
      "storyId": "news:144426706",
      "headline": "ONE LIBERTY PROPERTIES DECLARES 136TH CONSECUTIVE QUARTERLY DIVIDEND AND ANNOUNCES REPLENISHMENT OF STOCK REPURCHASE PROGRAM"
    },
    {
      "ticker": "HTFL",
      "storyId": "news:144425131",
      "headline": "Cleerly Sues Heartflow For False Advertising and Anticompetitive Conduct"
    },
    {
      "ticker": "UPLD",
      "storyId": "news:144426684",
      "headline": "Upland Software Announces Intent to Voluntarily Delist Common Stock from Nasdaq and Intends to Seek Quotation on the OTCQB Market"
    },
    {
      "ticker": "NU",
      "storyId": "news:144426307",
      "headline": "Nu Holdings stock rises on $2B share repurchase program launch"
    },
    {
      "ticker": "SANG",
      "storyId": "filing:1110465926135653",
      "headline": "SANG 6-K: Report of a Foreign Issuer. Sangoma Technologies Corporation Obtains Shareholder Approval for Plan of Arrangement with BRC Group Holdings, Inc"
    },
    {
      "ticker": "BKD",
      "storyId": "news:144428027",
      "headline": "Brookdale Senior Living stock falls after November occupancy disappoints"
    },
    {
      "ticker": "MOD",
      "storyId": "news:144427052",
      "headline": "Modexus Solutions and Samsung Announce Definitive Agreement for Samsung to Acquire Modexus for $267.35 Per Share in Cash"
    },
    {
      "ticker": "SOLV",
      "storyId": "news:144464917",
      "headline": "SOLV Energy Prices 10M-Share Public Offering At $27/Share; Selling Stockholders To Sell 5.24M Shares"
    },
    {
      "ticker": "RIO",
      "storyId": "news:144425306",
      "headline": "Rio Tinto announces $2.75 billion streaming agreement with Franco-Nevada"
    },
    {
      "ticker": "FNV",
      "storyId": "filing:1110465926135643",
      "headline": "FNV 6-K: Report of a Foreign Issuer. Toronto, December 8, 2026"
    },
    {
      "ticker": "VEEA",
      "storyId": "filing:1121390026127742",
      "headline": "VEEA 8-K: Entry into a Material Agreement; New Debt or Financial Obligation; Unregistered Sale of Equity Securities. Veea and NovaGen Longevity Sign Definitive Share Exchange Agreement"
    },
    {
      "ticker": "CVM",
      "storyId": "filing:1165495426010445",
      "headline": "CVM 8-K: Entry into a Material Agreement; Other Events. Vienna, Va. 22182 USA"
    },
    {
      "ticker": "RKLB",
      "storyId": "news:144425640",
      "headline": "NASA Selects Rocket Lab to Build, Launch and Operate GDC Spacecraft, First Step Toward Pioneering Heliophysics Constellation"
    },
    {
      "ticker": "JNJ",
      "storyId": "news:144425088",
      "headline": "Johnson & Johnson Targets $100 Billion in Drug Sales by 2032, Double-Digit Growth in 2029"
    },
    {
      "ticker": "LTH",
      "storyId": "filing:1119312526491104",
      "headline": "LTH 424B5: Prospectus Supplement for an Offering (Life Time Group Holdings, Inc.)"
    },
    {
      "ticker": "ORA",
      "storyId": "filing:1121390026127723",
      "headline": "ORA 424B5: Prospectus Supplement for an Offering (ORMAT TECHNOLOGIES, INC.)"
    },
    {
      "ticker": "BY",
      "storyId": "news:144428594",
      "headline": "Byline Bancorp, Inc. Announces Approval of New Stock Repurchase Program"
    },
    {
      "ticker": "SRTM",
      "storyId": "filing:1143774926039155",
      "headline": "SRTM S-1: Registration Statement for an Offering (Stratum Holdings Corp.)"
    },
    {
      "ticker": "IVA",
      "storyId": "filing:1117184326007960",
      "headline": "IVA 6-K: Report of a Foreign Issuer. Inventiva Provides Update on Phase 3 NATiV3 Clinical Trial of Lanifibranor in MASH"
    },
    {
      "ticker": "LSTR",
      "storyId": "news:144467746",
      "headline": "Landstar Hikes Dividend and Buyback Limit, Revises Capital Policy"
    },
    {
      "ticker": "GTE",
      "storyId": "news:144440075",
      "headline": "Maurel & Prom: Receipt of Regulatory Approvals in Colombia and Ecuador for the Acquisition of Gran Tierra’s Assets"
    },
    {
      "ticker": "YQ",
      "storyId": "news:144426973",
      "headline": "17 Education & Technology Group Inc. Announces Third Quarter 2026 Unaudited Financial Results"
    },
    {
      "ticker": "AKAN",
      "storyId": "news:144429348",
      "headline": "Akanda Corp. Announces Closing of $12.0 Million Underwritten Public Offering of Series A Convertible Voting Preferred Shares"
    },
    {
      "ticker": "MIRA",
      "storyId": "news:144428083",
      "headline": "Impulse Space Awarded Contribution to NASA’s Geospace Dynamics Constellation Mission"
    },
    {
      "ticker": "BNED",
      "storyId": "filing:1163411726000124",
      "headline": "BNED 8-K: Results of Operations. Barnes & Noble Education Reports Fiscal 2027 Second Quarter Financial Results"
    },
    {
      "ticker": "DSS",
      "storyId": "filing:1149315226055874",
      "headline": "DSS 8-K: Entry into a Material Agreement; New Debt or Financial Obligation; Unregistered Sale of Equity Securities (DSS, INC.)"
    },
    {
      "ticker": "AMAT",
      "storyId": "news:144424166",
      "headline": "46% Upside for Applied Materials? New Street Thinks So, and Here’s How"
    },
    {
      "ticker": "APLD",
      "storyId": "news:144428377",
      "headline": "Applied Digital Announces Pricing of $1.49 Billion of Senior Secured Notes to Fund a data center at Delta Forge 1"
    },
    {
      "ticker": "GME",
      "storyId": "news:144424434",
      "headline": "GameStop Discloses Third Quarter 2026 Results"
    },
    {
      "ticker": "TFII",
      "storyId": "filing:1119312526491059",
      "headline": "TFII 6-K: Report of a Foreign Issuer. TFI International Announces First-Time Investment-Grade Credit Ratings"
    },
    {
      "ticker": "BIVI",
      "storyId": "filing:1152013826000564",
      "headline": "BIVI 8-K: Other Events. BioVie Authorizes Stock"
    },
    {
      "ticker": "TRON",
      "storyId": "filing:1149315226055864",
      "headline": "TRON 13D/A: Bravemorning Limited amends its stake filing (59.6%)"
    },
    {
      "ticker": "CASY",
      "storyId": "filing:1072695826000093",
      "headline": "CASY 8-K: Results of Operations. One SE Convenience Blvd"
    },
    {
      "ticker": "VERU",
      "storyId": "filing:1143774926039143",
      "headline": "VERU 8-K: Results of Operations. Veru Reports Fiscal Year 2026 Financial Results and Clinical Program Progress"
    },
    {
      "ticker": "AMST",
      "storyId": "filing:1121390026127690",
      "headline": "AMST 8-K: Delisting or Listing Rule Notice (Amesite Inc.)"
    },
    {
      "ticker": "SXTC",
      "storyId": "filing:1121390026127693",
      "headline": "SXTC 6-K: Report of a Foreign Issuer. China SXT Pharmaceuticals Inc. Announces $5 Million Registered Direct Offering"
    },
    {
      "ticker": "HII",
      "storyId": "filing:1150158526000063",
      "headline": "HII 8-K: Director or Officer Change (HUNTINGTON INGALLS INDUSTRIES, INC.)"
    },
    {
      "ticker": "ARQT",
      "storyId": "filing:1162828026077937",
      "headline": "ARQT 8-K: Other Events (Arcutis Biotherapeutics, Inc.)"
    },
    {
      "ticker": "SNPS",
      "storyId": "filing:1119312526491035",
      "headline": "SNPS 8-K: Results of Operations. Synopsys Posts Financial Results for Fourth Quarter and Fiscal Year 2026"
    },
    {
      "ticker": "BR",
      "storyId": "news:144429045",
      "headline": "Broadridge Financial Solutions, Inc. Targets Fiscal Year 2027-2029 Growth and Raises Fiscal Year 2027 Guidance"
    },
    {
      "ticker": "BMY",
      "storyId": "news:144424208",
      "headline": "Bristol Myers Squibb Announces Dividend Increase"
    },
    {
      "ticker": "SNAL",
      "storyId": "filing:1149315226055856",
      "headline": "SNAL 8-K: Other Events (Snail, Inc.)"
    },
    {
      "ticker": "MIND",
      "storyId": "news:144424758",
      "headline": "Mind Technology Inc (NASDAQ:MIND) Q3 Revenue and EPS Miss Consensus, Yet Shares Rise After Hours"
    },
    {
      "ticker": "DHC",
      "storyId": "news:144426467",
      "headline": "Diversified Healthcare Trust Announces $50 Million Share Repurchase Program"
    },
    {
      "ticker": "LAMR",
      "storyId": "news:144424424",
      "headline": "Lamar Advertising Company Announces Cash Dividends on Common Stock"
    },
    {
      "ticker": "MAA",
      "storyId": "news:144424342",
      "headline": "MAA Announces Increase to Quarterly Common Dividend"
    },
    {
      "ticker": "ALXO",
      "storyId": "filing:1119312526491027",
      "headline": "ALXO 424B5: Prospectus Supplement for an Offering (ALX ONCOLOGY HOLDINGS INC)"
    },
    {
      "ticker": "INTC",
      "storyId": "news:144424156",
      "headline": "Intel Sees PC Weakness Into 2027 as Server Demand Outruns Supply"
    },
    {
      "ticker": "FLR",
      "storyId": "news:144424447",
      "headline": "Fluor Awarded Engineering and Procurement Contract for Carbon Capture Project with Federated Co-operatives Limited in Canada"
    },
    {
      "ticker": "TXT",
      "storyId": "filing:1110465926135585",
      "headline": "TXT 8-K: Director or Officer Change. Lisa Atherton, Textron’s Chief Executive Officer,"
    },
    {
      "ticker": "NXL",
      "storyId": "filing:1182912626013243",
      "headline": "NXL S-1: Registration Statement for an Offering (Nexalin Technology, Inc.)"
    },
    {
      "ticker": "AMD",
      "storyId": "filing:1000248826000223",
      "headline": "AMD 8-K: Director or Officer Change (ADVANCED MICRO DEVICES INC)"
    },
    {
      "ticker": "NXST",
      "storyId": "news:144424450",
      "headline": "Anson Funds takes stake in Nexstar, urges M&A and AI board refresh - Bloomberg"
    },
    {
      "ticker": "LCID",
      "storyId": "filing:1162828026077925",
      "headline": "LCID 8-K: New Debt or Financial Obligation (Lucid Group, Inc.)"
    },
    {
      "ticker": "GURE",
      "storyId": "filing:1149315226055849",
      "headline": "GURE 8-K: Other Events (GULF RESOURCES, INC.)"
    },
    {
      "ticker": "ZETA",
      "storyId": "filing:1119312526491004",
      "headline": "ZETA 8-K: Unregistered Sale of Equity Securities; Other Events. Zeta Global Completes Acquisition of Tealium"
    },
    {
      "ticker": "AADX",
      "storyId": "news:144424878",
      "headline": "Applied Aerospace & Defense, Inc. Appoints Lawrence Larry Barisciano as Chief Operating Officer"
    },
    {
      "ticker": "LULU",
      "storyId": "news:144424369",
      "headline": "lululemon athletica inc. Reports Third Quarter Fiscal 2026 Results; Announces Plan to Exit Footwear Category"
    },
    {
      "ticker": "WOOF",
      "storyId": "news:144428283",
      "headline": "Petco Reports Third Quarter 2026 Results"
    },
    {
      "ticker": "BRZE",
      "storyId": "news:144428240",
      "headline": "Braze Reports Fiscal Third Quarter 2027 Results"
    },
    {
      "ticker": "NAVN",
      "storyId": "news:144428102",
      "headline": "Navan (NAVN) Q3 Earnings and Revenues Surpass Estimates"
    },
    {
      "ticker": "GLOO",
      "storyId": "news:144428453",
      "headline": "Gloo Holdings, Inc. Reports Third Quarter 2026 Financial Results"
    },
    {
      "ticker": "MAMA",
      "storyId": "news:144426796",
      "headline": "Mama’s Creations Reports Third Quarter Fiscal 2027 Financial Results"
    },
    {
      "ticker": "KMI",
      "storyId": "news:144467825",
      "headline": "Kinder Morgan Sees 4% Adjusted Growth in 2027 as Gas Project Backlog Hits Record"
    },
    {
      "ticker": "AVAV",
      "storyId": "news:144424480",
      "headline": "AeroVironment surges 10% on earnings beat and raised guidance"
    },
    {
      "ticker": "ASPN",
      "storyId": "news:144429313",
      "headline": "Aspen Aerogels stock drops after launching public stock offering"
    }
  ],
  "values": {
    "market_basis": "at the close",
    "spx": "S&P 500",
    "spx_move": "was little changed",
    "ndx": "Nasdaq-100",
    "ndx_move": "rose 0.6%",
    "rut": "Russell 2000",
    "rut_move": "rose 0.7%",
    "indexes_direction": "were mixed",
    "ten_year": "10-year yield",
    "ten_year_move": "fell 7 basis points to 4.94%",
    "vix": "VIX",
    "vix_move": "fell 1.1 points to 20.73",
    "macro": "the FOMC rate decision",
    "macro_when": "out at 2:00 PM ET",
    "a_company": "Micron Technology",
    "a_reaction": "outperformed its sector by 8.4%",
    "a_also": "LRCX (supplier) and RMBS (supplier)",
    "b_company": "Synopsys",
    "b_vs": "beat expectations",
    "b_reaction": "outperformed its sector by 8.1%",
    "b_also": "CDNS (competitor) and PLTR (peer)",
    "c_company": "lululemon athletica",
    "c_vs": "were mixed against expectations",
    "c_reaction": "outperformed its sector by 4.1%",
    "c_also": "NKE (competitor) and UAA (peer)",
    "d_company": "Robinhood Markets",
    "d_reaction": "outperformed its sector by 6.0%",
    "d_also": "MORN (supplier) and BULL (competitor)",
    "e_company": "Super Micro Computer",
    "e_reaction": "outperformed its sector by 6.0%",
    "e_also": "SNDK (supplier) and WDC (supplier)",
    "f_company": "Pultegroup",
    "f_reaction": "outperformed its sector by 4.0%",
    "f_also": "DHI (peer) and NVR (peer)"
  },
  "notes": []
}
```
