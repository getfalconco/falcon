/** What the page shows of a Falcon Forecast: the locked one, never one that was counted now. */
export type ForecastRow = { name: string; /** As it is written on the page: "$99.4B", "23.7%", "17.1". Null when it is not known. */ last: string | null; low: string; mid: string; high: string; /** "one-time losses left out" */ note?: string };
export type ShownForecast =
  | { none: string }
  | { /** The day whose close it starts from. */ day: string; close: number; months3: number; low: number; mid: number; high: number; /** The day 12 months later. */ until: string; rows: ForecastRow[]; /** One line, numbers only. */ record: string | null };
