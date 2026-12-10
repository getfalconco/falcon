import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { issuerInfo, issuerNameKey, issuerRelation, NO_ISSUER_INFO } from "../src/news/issuer.ts";

// A slice of public.filing_sweep_state.ciks (SEC company_tickers).
const info = issuerInfo({
  "107140": ["JOHN WILEY & SONS, INC.", ["WLY", "WLYB"]],
  "1652044": ["Alphabet Inc.", ["GOOGL", "GOOG"]],
  "1067983": ["BERKSHIRE HATHAWAY INC", ["BRK.B", "BRK.A"]],
  "1048911": ["FEDEX CORP", ["FDX"]],
  "2082247": ["FedEx Freight Holding Company, Inc.", ["FDXF"]],
  "40545": ["GENERAL ELECTRIC CO", ["GE"]],
  "1996810": ["GE Vernova Inc.", ["GEV"]],
  "1": ["American Airlines Group Inc.", ["AAL"]],
  "2": ["AMERICAN EXPRESS CO", ["AXP"]],
  "3": ["Express, Inc.", ["EXPR"]],
  "4": ["Synopsys Inc", ["SNPS"]],
  "5": ["Cadence Design Systems Inc", ["CDNS"]],
  "6": ["GENERAL MOTORS CO", ["GM"]],
  "7": ["GENERAL MILLS INC", ["GIS"]],
  "8": ["Sanofi S.A.", ["SNY"]],
  "9": ["SANOFI", ["SNYNF"]],
  "10": ["Fox Corp", ["FOX"]],
  "11": ["Fox Factory Holding Corp", ["FOXF"]],
});

describe("issuer relation", () => {
  it("share classes on one CIK are one issuer, in either order", () => {
    assert.equal(issuerRelation("WLY", "WLYB", info)?.kind, "same_issuer");
    assert.match(issuerRelation("WLYB", "WLY", info)!.reason, /CIK 107140/);
    assert.equal(issuerRelation("GOOG", "GOOGL", info)?.kind, "same_issuer");
    assert.equal(issuerRelation("BRK-B", "BRK.A", info)?.kind, "same_issuer");
  });

  it("without issuer data: dotted share classes and ADR/ordinary pairs still match", () => {
    assert.equal(issuerRelation("HEI", "HEI.A", NO_ISSUER_INFO)?.kind, "same_issuer");
    assert.equal(issuerRelation("MOG.A", "MOG.B", NO_ISSUER_INFO)?.kind, "same_issuer");
    assert.equal(issuerRelation("NSRGY", "NSRGF", NO_ISSUER_INFO)?.kind, "same_issuer");
    assert.equal(issuerRelation("WLY", "WLYB", NO_ISSUER_INFO), null);
  });

  it("the same issuer name across two CIKs is one issuer", () => {
    assert.equal(issuerNameKey("Sanofi S.A."), "sanofi");
    // SNYNF (OTC ordinary line) has no CIK in the SEC map; the names match.
    const names: Record<string, string> = { SNY: "Sanofi S.A.", SNYNF: "SANOFI" };
    const partial = { cikOf: (t: string) => (t === "SNY" ? "1121404" : null), nameOf: (t: string) => names[t] ?? null };
    assert.equal(issuerRelation("SNY", "SNYNF", partial)?.kind, "same_issuer");
    // With two known, different CIKs the name alone does not decide.
    assert.equal(issuerRelation("SNY", "SNYNF", info), null);
  });

  it("parent and spin-off: curated and the ticker-root rule", () => {
    const fdx = issuerRelation("FDX", "FDXF", info);
    assert.equal(fdx?.kind, "corporate_relation");
    assert.equal(issuerRelation("GEV", "GE", info)?.kind, "corporate_relation");
    // Ticker root + same first name word, no curated line needed.
    const other = issuerInfo({ "1": ["Acme Widgets Corp", ["ACW"]], "2": ["Acme Widgets Services Inc", ["ACWS"]], "3": ["Snap-on Inc", ["SNA"]], "4": ["Snap Inc", ["SNAP"]] });
    assert.equal(issuerRelation("ACW", "ACWS", other)?.kind, "corporate_relation");
    // The parent's whole name must begin the other's: Snap-on and Snap are not related.
    assert.equal(issuerRelation("SNA", "SNAP", other), null);
  });

  it("separate companies stay separate", () => {
    assert.equal(issuerRelation("SNPS", "CDNS", info), null);
    assert.equal(issuerRelation("GM", "GIS", info), null);
    // A shared generic first word and a ticker root are not enough.
    assert.equal(issuerRelation("AAL", "AXP", info), null);
    assert.equal(issuerRelation("AXP", "EXPR", info), null);
    // Two known CIKs with one stripped name are still two companies.
    const twins = issuerInfo({ "1": ["Graham Holdings Co", ["GHC"]], "2": ["GRAHAM CORP", ["GHM"]] });
    assert.equal(issuerRelation("GHC", "GHM", twins), null);
    const generic = issuerInfo({ "1": ["First Bancorp", ["FB"]], "2": ["First Busey Corp", ["FBX"]] });
    assert.equal(issuerRelation("FB", "FBX", generic), null);
    // Namesakes the ticker-root rule would catch are listed as unrelated.
    assert.equal(issuerRelation("FOX", "FOXF", info), null);
  });
});
