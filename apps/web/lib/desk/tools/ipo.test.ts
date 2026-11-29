// Run: node <tsx cli> --test apps/web/lib/desk/tools/ipo.test.ts
// Pure parsing and price helpers; no network.
import assert from "node:assert/strict";
import { test } from "node:test";
import { htmlToText } from "./sec";
import { deskToolCommand } from "./command";
import { DESK_TOOL_NAMES, deskToolLabel } from "./index";
import { chartSplits, firstTradingDay, ipoMoves, isoDate, parseIpoProspectus, parseUnderwriters, splitFactorAfter, type DayBar } from "./ipo";

/** A 424B4 cover and underwriting table laid out the way EDGAR's HTML prospectuses are (fictional issuer). */
const COVER_HTML = `<html><body>
<p>Filed Pursuant to Rule 424(b)(4)<br>Registration No. 333-299999</p>
<p style="text-align:center"><b>9,375,000 Shares</b></p>
<p style="text-align:center">Common Stock</p>
<p>This is the initial public offering of shares of common stock by Northwind Bio, Inc. We are offering 9,375,000 shares of our common stock. The initial public offering price is $15.00 per share.</p>
<p>Prior to this offering, there has been no public market for our common stock. Our common stock has been approved for listing on the Nasdaq Global Select Market under the symbol &#8220;NWBI.&#8221;</p>
<table>
<tr><td></td><td>Per Share</td><td></td><td>Total</td></tr>
<tr><td>Initial public offering price</td><td>$</td><td>15.00</td><td>$</td><td>140,625,000</td></tr>
<tr><td>Underwriting discounts and commissions<sup>(1)</sup></td><td>$</td><td>1.05</td><td>$</td><td>9,843,750</td></tr>
<tr><td>Proceeds, before expenses, to us</td><td>$</td><td>13.95</td><td>$</td><td>130,781,250</td></tr>
</table>
<p>We have granted the underwriters an option for a period of 30 days to purchase up to 1,406,250 additional shares of common stock from us at the initial public offering price, less the underwriting discounts and commissions.</p>
<p>The underwriters expect to deliver the shares of common stock to purchasers on November 2, 2026, through the book-entry facilities of The Depository Trust Company.</p>
<table><tr><td>Leerink Partners</td><td>Piper Sandler</td><td>Stifel</td></tr></table>
<p>Prospectus dated October 29, 2026</p>
<p>TABLE OF CONTENTS</p>
<p>The following table sets forth information regarding our directors.</p>
<table>
<tr><td>Name</td><td>Number of Shares</td></tr>
<tr><td>Jane Doe</td><td>66,556</td></tr>
<tr><td>Total</td><td>1,000,000</td></tr>
</table>
<p>UNDERWRITING</p>
<p>Subject to the terms of the underwriting agreement, each underwriter named below has severally agreed to purchase from us the number of shares shown opposite its name below:</p>
<table>
<tr><td>Underwriter</td><td>Number of Shares</td></tr>
<tr><td>Leerink Partners LLC</td><td>3,281,250</td></tr>
<tr><td>Piper Sandler &amp; Co.</td><td>2,343,750</td></tr>
<tr><td>Stifel, Nicolaus &amp; Company, Incorporated</td><td>2,343,750</td></tr>
<tr><td>UBS Securities LLC</td><td>937,500</td></tr>
<tr><td>Oppenheimer &amp; Co. Inc.</td><td>468,750</td></tr>
<tr><td>Total</td><td>9,375,000</td></tr>
</table>
</body></html>`;

test("parseIpoProspectus reads the offer terms from a 424B4 cover", () => {
  const t = parseIpoProspectus(htmlToText(COVER_HTML));
  assert.equal(t.kind, "ipo");
  assert.equal(t.price, 15);
  assert.equal(t.unit, "share");
  assert.equal(t.priceBasis, "cover sentence");
  assert.equal(t.priceQuote, "The initial public offering price is $15.00 per share.");
  assert.equal(t.sharesTotal, 9_375_000);
  assert.equal(t.sharesByCompany, 9_375_000);
  assert.equal(t.optionShares, 1_406_250);
  assert.equal(t.grossProceeds, 140_625_000);
  assert.equal(t.pricingDate, "2026-10-29");
  assert.equal(t.deliveryDate, "2026-11-02");
  assert.equal(t.symbol, "NWBI");
  assert.equal(t.exchange, "Nasdaq Global Select Market");
  assert.deepEqual(
    t.underwriters.map((u) => u.name),
    ["Leerink Partners LLC", "Piper Sandler & Co.", "Stifel, Nicolaus & Company, Incorporated", "UBS Securities LLC", "Oppenheimer & Co. Inc."],
  );
  assert.equal(t.underwriters[0]!.shares, 3_281_250);
});

test("parseIpoProspectus falls back to the cover table when no sentence states the price", () => {
  const html = COVER_HTML.replace("The initial public offering price is $15.00 per share.", "");
  const t = parseIpoProspectus(htmlToText(html));
  assert.equal(t.price, 15);
  assert.equal(t.priceBasis, "cover table");
  assert.equal(t.grossProceeds, 140_625_000);
});

test("parseIpoProspectus handles other cover wordings", () => {
  const classA = parseIpoProspectus(
    "22,000,000 Shares\nExample, Inc. is offering 15,276,527 shares of its Class A common stock and the selling stockholders identified in this prospectus are offering an aggregate of 6,723,473 shares of Class A common stock. This is our initial public offering. The initial public offering price per share of our Class A common stock is $34.00.\nWe have been approved to list our Class A common stock on the New York Stock Exchange under the symbol \u0093EXMP\u0094.\nThe date of this prospectus is March 20, 2024.",
  );
  assert.equal(classA.price, 34);
  assert.equal(classA.sharesByCompany, 15_276_527);
  assert.equal(classA.sharesBySellers, 6_723_473);
  assert.equal(classA.symbol, "EXMP");
  assert.equal(classA.pricingDate, "2024-03-20");

  const ads = parseIpoProspectus("95,500,000 American Depositary Shares\nThis is an initial public offering. The initial public offering price per ADS is $51.00. Approved for listing on the Nasdaq Global Select Market under the symbol ARMX.\nSeptember 13, 2023");
  assert.equal(ads.price, 51);
  assert.equal(ads.unit, "ADS");
  assert.equal(ads.symbol, "ARMX");
  assert.equal(ads.pricingDate, "2023-09-13");

  const msStyle = parseIpoProspectus("421,233,615 Shares\nThis is an initial public offering.\nPRICE $38.00 A SHARE");
  assert.equal(msStyle.price, 38);
});

test("parseIpoProspectus names a SPAC and a direct listing", () => {
  const spac = parseIpoProspectus(
    "$100,000,000\nExample Acquisition Corp\n10,000,000 Units\nExample Acquisition Corp is a newly incorporated blank check company formed to effect an initial business combination. This is an initial public offering of our securities. Each unit has an offering price of $10.00 and consists of one Class A ordinary share and one right.",
  );
  assert.equal(spac.kind, "spac");
  assert.equal(spac.price, 10);
  assert.equal(spac.unit, "unit");
  assert.equal(spac.sharesTotal, 10_000_000);

  const direct = parseIpoProspectus(
    "7,074,016 Shares\nCommon Stock\nThis prospectus relates to the registration of the resale of up to 7,074,016 shares of our voting common stock by shareholders identified in this prospectus. Unlike an initial public offering, the resale by the Registered Shareholders is not being underwritten by any investment bank. In 2026, shares were sold at a price of $30.00 per share in private placements. We expect our common stock to begin trading on Nasdaq on or about October 29, 2026.\nProspectus dated October 27, 2026",
  );
  assert.equal(direct.kind, "direct_listing");
  assert.equal(direct.price, null, "a private placement price is never an offer price");
  assert.equal(direct.tradingStart, "2026-10-29");
  assert.deepEqual(direct.underwriters, []);
});

test("parseIpoProspectus does not call a follow-on or a resale supplement an IPO", () => {
  const t = parseIpoProspectus("Prospectus Supplement No. 1\nOur common stock is traded on Nasdaq under the symbol “GBC.” On October 30, 2026, the last reported sale price of our common stock was $38.38.");
  assert.equal(t.kind, "unknown");
  assert.equal(t.price, null);
});

test("parseUnderwriters needs the rows to add up to the total and skips non-underwriter tables", () => {
  assert.deepEqual(parseUnderwriters("Name | Number of shares |\nJane Doe | 66,556 |\nTotal | 66,556 |"), []);
  const cells = "We are offering the shares through a number of underwriters.\nName |\nNumber of shares |\nJ.P. Morgan Securities LLC |\n3,187,500 |\nJefferies LLC |\n2,531,250 |\n212\nTable of Contents\nTotal |\n5,718,750 |";
  assert.deepEqual(parseUnderwriters(cells), [
    { name: "J.P. Morgan Securities LLC", shares: 3_187_500 },
    { name: "Jefferies LLC", shares: 2_531_250 },
  ]);
  assert.deepEqual(parseUnderwriters("Underwriter | Number of Shares |\nA LLC | 100 |\nTotal | 999 |"), []);
});

test("isoDate", () => {
  assert.equal(isoDate("October 29, 2026"), "2026-10-29");
  assert.equal(isoDate("Sept. 3, 2025"), "2025-09-03");
  assert.equal(isoDate("Page 12"), null);
});

const bar = (date: string, open: number, close: number): DayBar => ({ date, open, high: Math.max(open, close), low: Math.min(open, close), close, volume: 1_000 });

test("firstTradingDay skips earlier bars and reports a missing first day", () => {
  const bars = [bar("2019-01-02", 5, 5), bar("2026-10-30", 14.7, 14.89), bar("2026-11-02", 14.65, 13.04)];
  assert.deepEqual(firstTradingDay(bars, "2026-10-29"), { bar: bars[1], found: true, earlier: 1 });
  const late = firstTradingDay([bar("2026-11-20", 10, 11)], "2026-10-29");
  assert.equal(late.found, false);
  assert.equal(firstTradingDay([], "2026-10-29").bar, null);
});

test("ipoMoves against the offer price", () => {
  const m = ipoMoves(15, bar("2026-10-30", 14.7, 14.89), bar("2026-11-27", 15, 15));
  assert.deepEqual(m, { firstDayOpenVsOfferPct: -2, firstDayCloseVsOfferPct: -0.73, firstDayCloseVsOpenPct: 1.29, firstDayHighVsOfferPct: -0.73, firstDayLowVsOfferPct: -2, latestVsOfferPct: 0, latestVsFirstDayClosePct: 0.74 });
  const sameDay = ipoMoves(15, bar("2026-10-30", 14.7, 14.89), bar("2026-10-30", 14.7, 14.89));
  assert.equal(sameDay.latestVsOfferPct, null);
});

test("chartSplits and splitFactorAfter adjust an old offer price", () => {
  const splits = chartSplits({ events: { splits: { a: { date: 896832000, numerator: 2, denominator: 1 }, b: { date: 1654498800, numerator: 20, denominator: 1 } } } });
  assert.deepEqual(splits.map((s) => s.ratio), [2, 20]);
  assert.equal(splitFactorAfter(splits, "1997-05-15"), 40);
  assert.equal(splitFactorAfter(splits, "2023-01-01"), 1);
  assert.deepEqual(chartSplits(null), []);
});

test("ipo_pricing is a desk tool with a label and a command", () => {
  assert.ok(DESK_TOOL_NAMES.includes("ipo_pricing"));
  assert.equal(deskToolLabel("ipo_pricing", { ticker: "aspe" }, "running"), "Reading ASPE IPO prospectus and first trading day");
  assert.deepEqual(deskToolCommand("ipo_pricing", { ticker: "aspe" }), { cmd: "/ipo ASPE" });
});
