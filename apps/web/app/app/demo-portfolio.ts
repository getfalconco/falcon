/**
 * Signals of a demo portfolio written by hand, as `data` of its row. Nothing in the app makes them: the Portfolio page
 * shows what the user's workflows did (my-portfolio.ts), and only what it showed last is kept in that row.
 * Saved as one JSON object in public.demo_portfolios, with SCHEMA_VERSION beside it. A user can write their own
 * row without this app, so it is checked whenever it is loaded.
 */
import { webAddress, type Signal } from "./portfolio";

export type DemoPortfolio = {
  startingCash: number;
  /** The first trading day on or after this one funds the portfolio. Like 2026-06-22. */
  startDate: string;
  signals: Signal[];
};

/** Raise this when the shape changes, and read the older ones too. In 1 every signal had a sourceUrl. */
export const SCHEMA_VERSION = 2;

const MAX_SIGNALS = 500;

const fail = (what: string): never => {
  throw new Error(`Saved demo portfolio: ${what}`);
};

function fields(value: unknown, names: string[], where: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return fail(`${where} is not an object`);
  for (const name of names) if (!Object.hasOwn(value, name)) fail(`${where} has no ${name}`);
  for (const name of Object.keys(value)) if (!names.includes(name)) fail(`${where} has an unknown field`);
  return value as Record<string, unknown>;
}

const text = (value: unknown, max: number, where: string): string => (typeof value === "string" && value.trim() !== "" && value.length <= max ? value : fail(`${where} is not a text of 1 to ${max} characters`));

/** Refuses dates that do not exist, like February 30, which Date would move. */
const isDate = (value: string) => {
  const at = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00Z`) : null;
  return at !== null && !Number.isNaN(at.getTime()) && at.toISOString().startsWith(value);
};

function readSignal(value: unknown, i: number, version: unknown): Signal {
  const where = `signal ${i + 1}`;
  const sourced = version === 1 || (typeof value === "object" && value !== null && Object.hasOwn(value, "sourceUrl"));
  const s = fields(value, ["id", "ticker", "company", "direction", "horizonDays", "lockedAt", "reason", ...(sourced ? ["sourceUrl"] : [])], where);
  const lockedAt = text(s.lockedAt, 30, `${where} lockedAt`);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/.test(lockedAt) || !isDate(lockedAt.slice(0, 10)) || Number.isNaN(Date.parse(lockedAt))) fail(`${where} lockedAt is not a UTC time`);
  const sourceUrl = sourced ? text(s.sourceUrl, 2000, `${where} sourceUrl`) : undefined;
  if (sourceUrl !== undefined && !webAddress(sourceUrl)) fail(`${where} sourceUrl is not a web address`);
  return {
    id: text(s.id, 100, `${where} id`),
    ticker: text(s.ticker, 20, `${where} ticker`),
    company: text(s.company, 200, `${where} company`),
    direction: s.direction === "long" || s.direction === "short" ? s.direction : fail(`${where} direction is not long or short`),
    horizonDays: Number.isInteger(s.horizonDays) && (s.horizonDays as number) >= 1 && (s.horizonDays as number) <= 2520 ? (s.horizonDays as number) : fail(`${where} horizonDays is not a whole number from 1 to 2520`),
    lockedAt,
    reason: text(s.reason, 2000, `${where} reason`),
    ...(sourceUrl !== undefined && { sourceUrl }),
  };
}

/** The saved object, checked. Throws on anything that is not exactly the expected shape: nothing is guessed or filled in. */
export function readDemoPortfolio(version: unknown, data: unknown): DemoPortfolio {
  if (version !== 1 && version !== SCHEMA_VERSION) fail("unknown schema version");
  const { startingCash, startDate, signals } = fields(data, ["startingCash", "startDate", "signals"], "it");
  if (typeof startingCash !== "number" || !(startingCash >= 0 && startingCash <= 1e9)) return fail("startingCash is not an amount from 0 to 1,000,000,000");
  if (typeof startDate !== "string" || !isDate(startDate)) return fail("startDate is not a date");
  if (!Array.isArray(signals) || signals.length > MAX_SIGNALS) return fail(`signals is not a list of at most ${MAX_SIGNALS}`);
  const read = signals.map((signal, i) => readSignal(signal, i, version));
  if (new Set(read.map((s) => s.id)).size !== read.length) fail("two signals have the same id");
  return { startingCash, startDate, signals: read };
}
