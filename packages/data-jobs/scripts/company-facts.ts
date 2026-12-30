/**
 * Writes data/company-facts.json: ticker -> [SIC code, sector, market value in US$ billion, size group], from the
 * collectors' company list and their own sector and size rules. Run it after the collectors' `company-data` script.
 * It reads files the collectors do not export, which is why it is a script and not part of the jobs.
 */

import fs from "node:fs";
import industry from "../../collectors/data/company-industry.json" with { type: "json" };
import { sectorFor } from "../../collectors/src/shared/sic-sectors.ts";
import { sizeGroup } from "../../collectors/src/analysis/events/run.ts";

const rows = Object.entries(industry.companies as unknown as Record<string, [number, number | null]>).sort(([a], [b]) => (a < b ? -1 : 1));
const lines = rows.map(([t, [code, cap]]) => `${JSON.stringify(t)}:${JSON.stringify([code, sectorFor(t, code), cap, sizeGroup(cap)])}`);
fs.writeFileSync(new URL("../data/company-facts.json", import.meta.url), `{"generatedAt":${JSON.stringify(industry.generatedAt)},"companies":{\n${lines.join(",\n")}\n}}\n`);
console.log(`${rows.length} companies`);
