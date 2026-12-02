/**
 * Vessel positions from Open Waters AIS (https://openwaters.io/ais/), as
 * GET /api/vessels returns them. Shared by the route and the Database
 * workspace's Vessels view.
 */

export type VesselCategory = "cargo" | "tanker" | "passenger" | "fishing" | "service" | "pleasure" | "highspeed" | "other";

export type Vessel = {
  mmsi: number;
  imo: number | null;
  name: string | null;
  callsign: string | null;
  /** ITU ship type code (0 to 99), null when the vessel has not sent one. */
  type: number | null;
  typeLabel: string;
  category: VesselCategory;
  /** ISO 3166 alpha-2 country from the MMSI, e.g. "NO". */
  flag: string | null;
  lat: number;
  lon: number;
  /** Speed over ground, knots. */
  speed: number | null;
  /** Course over ground, degrees. */
  course: number | null;
  /** True heading, degrees. */
  heading: number | null;
  navStatus: string | null;
  destination: string | null;
  /** ETA as the vessel sent it ("MM-DD HH:mm" UTC), and as a timestamp when it is a real date. */
  eta: string | null;
  etaAt: string | null;
  length: number | null;
  beam: number | null;
  draught: number | null;
  /** When the last report was heard, ISO 8601. */
  seen: string;
  source: string | null;
  /** The town or region nearest the vessel; Open Waters sends it with name search answers only. */
  near?: string;
};

export type VesselsResponse = {
  vessels: Vessel[];
  /** Vessels Open Waters returned before the limit. */
  total: number;
  /** True when Open Waters or the limit left some vessels out. */
  truncated: boolean;
  /** The box asked for; null for an MMSI lookup. */
  bbox: [number, number, number, number] | null;
  /** The largest box this server accepts, square degrees. */
  maxArea: number;
  /** Credit lines for the sources in this answer. */
  attribution: string[];
  fetchedAt: string;
};

/** The largest box one request may cover, in square degrees (Open Waters' cap: 100 anonymous, 400 with a personal token). */
export const ANON_MAX_AREA = 100;
export const KEY_MAX_AREA = 400;

export const CATEGORY_LABEL: Record<VesselCategory, string> = {
  cargo: "Cargo",
  tanker: "Tanker",
  passenger: "Passenger",
  fishing: "Fishing",
  service: "Tug and service",
  pleasure: "Pleasure and sailing",
  highspeed: "High speed craft",
  other: "Other",
};

export const CATEGORY_ORDER: VesselCategory[] = ["cargo", "tanker", "passenger", "fishing", "service", "highspeed", "pleasure", "other"];

/** Marker colours per category; readable on the light and the dark map. */
export const CATEGORY_COLOR: Record<VesselCategory, string> = {
  cargo: "#22a35a",
  tanker: "#e0453a",
  passenger: "#2f7de1",
  fishing: "#f08c1a",
  service: "#14a9b8",
  highspeed: "#d9b21c",
  pleasure: "#a259d9",
  other: "#8a94a3",
};

const SPECIAL: Record<number, string> = {
  30: "Fishing",
  31: "Towing",
  32: "Towing, large",
  33: "Dredging",
  34: "Diving operations",
  35: "Military",
  36: "Sailing",
  37: "Pleasure craft",
  50: "Pilot",
  51: "Search and rescue",
  52: "Tug",
  53: "Port tender",
  54: "Anti-pollution",
  55: "Law enforcement",
  58: "Medical transport",
  59: "Noncombatant",
};

export function vesselCategory(type: number | null): VesselCategory {
  if (type === null) return "other";
  if (type >= 70 && type <= 79) return "cargo";
  if (type >= 80 && type <= 89) return "tanker";
  if (type >= 60 && type <= 69) return "passenger";
  if (type === 30) return "fishing";
  if (type === 36 || type === 37) return "pleasure";
  if (type >= 40 && type <= 49) return "highspeed";
  if ((type >= 31 && type <= 35) || (type >= 50 && type <= 59)) return "service";
  return "other";
}

export function vesselTypeLabel(type: number | null): string {
  if (type === null || type === 0) return "Unknown";
  if (SPECIAL[type]) return SPECIAL[type];
  if (type >= 20 && type <= 29) return "Wing in ground";
  if (type >= 40 && type <= 49) return "High speed craft";
  if (type >= 60 && type <= 69) return "Passenger";
  if (type >= 70 && type <= 79) return "Cargo";
  if (type >= 80 && type <= 89) return "Tanker";
  return "Other";
}

const NAV_STATUS = [
  "Under way using engine",
  "At anchor",
  "Not under command",
  "Restricted manoeuvrability",
  "Constrained by draught",
  "Moored",
  "Aground",
  "Engaged in fishing",
  "Under way sailing",
];

export function navStatusLabel(code: number | null): string | null {
  if (code === null) return null;
  if (code === 14) return "AIS SART active";
  return NAV_STATUS[code] ?? null;
}
