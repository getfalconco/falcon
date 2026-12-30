/** What the lower table of the Data page shows. All of it is in the address, so Back, Reload and a bookmark work. */

export const TABLES = ["events", "prices", "locks"] as const;
export type Table = (typeof TABLES)[number];

export type Filters = { table: Table; /** A ticker or a part of a company's name. */ q: string; from: string; to: string; /** Empty for all. */ type: string; page: number };

export const PAGE_ROWS = 50;
/** Further back is reached with a search or a date: skipping millions of rows would take the database too long. */
export const LAST_PAGE = 200;

/** The types a table can be filtered by. The events' own are in the database. */
export const TYPES: Record<Exclude<Table, "events">, Record<string, string>> = {
  prices: { split: "Split days" },
  locks: { earnings_forecast: "Earnings forecast", observation: "Observation", view: "View" },
};

type Params = Record<string, string | string[] | undefined>;

export const isDay = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && v > "1990" && v < "2100" && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().startsWith(v);

/** Reads an address. What makes no sense is left out, never passed on. `first` is shown when it names no table. */
export function readFilters(params: Params, first: Table = "events"): Filters {
  const one = (name: string) => {
    const v = params[name];
    // Postgres takes no zero character in a text.
    return (typeof v === "string" ? v : "").replaceAll("\0", "").trim().slice(0, 80);
  };
  const day = (name: string) => (isDay(one(name)) ? one(name) : "");
  const table = TABLES.find((t) => t === one("table")) ?? first;
  const type = one("type");
  const page = Number(one("page"));
  return {
    table,
    q: one("q"),
    from: day("from"),
    to: day("to"),
    type: table === "events" || Object.hasOwn(TYPES[table], type) ? type : "",
    page: Number.isInteger(page) && page >= 1 && page <= LAST_PAGE ? page : 1,
  };
}

/** The address of a view on the app host. The table is always in it: which one opens without it depends on the data. */
export function address(f: Filters): string {
  const params = new URLSearchParams({ table: f.table });
  for (const name of ["q", "from", "to", "type"] as const) if (f[name]) params.set(name, f[name]);
  if (f.page > 1) params.set("page", String(f.page));
  return `/data?${params}`;
}
