/** What the page shows of a Falcon Forecast: the locked one, never one that was counted now. */
export type ForecastRow = { name: string; /** As it is written on the page: "$99.4B", "23.7%", "17.1". Null when it is not known. */ last: string | null; low: string; mid: string; high: string; /** "one-time losses left out" */ note?: string };
/** A reason of the AI, with where it is from. `link`: an https page, else null. */
export type AiReason = { text: string; sources: { title: string; link: string | null; date: string }[] };
/** One horizon: the percent is the AI's, the prices are the code's. `nothingNew`: the AI found nothing that is not in the price. */
export type AiHorizon = { change: number; low: number; mid: number; high: number; nothingNew: boolean; reasons: AiReason[] };
/** `before`: the forecast before this one, and what was new since then. `moved`: the price itself had moved a lot. */
export type AiForecast = { months3: AiHorizon; months12: AiHorizon; before: { day: string; months3: number; months12: number; news: AiReason["sources"]; moved: boolean } | null };
export type ShownForecast =
  | { none: string }
  | { /** The day whose close it starts from. */ day: string; close: number; months3: number; low: number; mid: number; high: number; /** The day 12 months later. */ until: string; rows: ForecastRow[]; /** One line, numbers only. */ record: string | null; /** There when the AI gave the prices. Then there are no `rows`. */ ai?: AiForecast };
