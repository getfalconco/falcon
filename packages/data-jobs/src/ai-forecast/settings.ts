/**
 * The settings of the AI's price forecast, all of them, and who may call the AI at all.
 *
 *   FALCON_FORECAST_MODEL         the one model. No other one ever answers in its place: a forecast belongs to one named model.
 *   FALCON_FORECAST_PRICE_INPUTS  "on" sends what comes from Databento's prices too. Anything else, also a misspelled value, is off:
 *                                 their licence is for internal use.
 *   FALCON_FORECAST_MONTH_USD     the most that all forecasts of a month (UTC) may cost together. A run has --max-usd besides.
 */

type Env = Readonly<Record<string, string | undefined>>;

/** US dollars per million tokens: platform.claude.com/docs/en/about-claude/pricing, read on 30 December 2026. */
export type Price = { input: number; cacheWrite: number; cacheRead: number; output: number };
export const PRICES: Readonly<Record<string, Price>> = {
  "claude-fable-5-2": { input: 8, cacheWrite: 10, cacheRead: 0.2, output: 40 },
  "claude-opus-5-6": { input: 4, cacheWrite: 5, cacheRead: 0.2, output: 20 },
  "claude-sonnet-5-6": { input: 2, cacheWrite: 2.5, cacheRead: 0.1, output: 10 },
};
/** The strongest of the usual models: weighing what is new against what everybody knows is judgment, and a forecast costs cents. */
const MODEL = "claude-opus-5-6";
const MONTH_USD = 15;

export type Settings = { model: string; price: Price; priceInputs: boolean; monthUsd: number };

export function settingsOf(env: Env): Settings {
  const model = env.FALCON_FORECAST_MODEL?.trim() || MODEL;
  const price = Object.hasOwn(PRICES, model) ? PRICES[model]! : null;
  if (!price) throw new Error(`FALCON_FORECAST_MODEL is ${model}, whose price is not known: ${Object.keys(PRICES).join(", ")}`);
  const said = env.FALCON_FORECAST_MONTH_USD?.trim();
  const monthUsd = said ? Number(said) : MONTH_USD;
  if (!Number.isFinite(monthUsd) || monthUsd < 0) throw new Error("FALCON_FORECAST_MONTH_USD is not an amount of dollars");
  return { model, price, priceInputs: env.FALCON_FORECAST_PRICE_INPUTS?.trim() === "on", monthUsd };
}

/**
 * Null where the AI may be called, else why not. Asked in code before a client exists, whatever the settings say: never
 * from a test, from the website (also a preview of it), or from a build.
 */
export function whyNoCall(env: Env): string | null {
  if (env.NODE_TEST_CONTEXT || env.NODE_ENV === "test") return "a test never calls the AI";
  if (env.NEXT_RUNTIME || env.NEXT_PHASE) return "the website never calls the AI";
  if (env.NETLIFY || env.VERCEL || env.CONTEXT || env.VERCEL_ENV) return "a deploy or a preview never calls the AI";
  if (env.FALCON_PREVIEW && env.FALCON_PREVIEW !== "off") return "preview mode never calls the AI";
  if (env.CI) return "a build never calls the AI";
  return null;
}
