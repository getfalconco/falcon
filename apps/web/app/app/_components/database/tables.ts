import { Eye, Newspaper, PlugZap, Ship, TrendingDown } from "lucide-react";
import type { Icon } from "../shell/ui";

/*
 * Not a client module, so the admin's server pages can check a path against
 * the list too (app/admin/(panel)/[table]/page.tsx).
 */

/** The stored tables the admin browses (app/admin, one page each); add one here and in DatabaseView. */
export type DatabaseTable = "news" | "vessels" | "attention" | "short-interest" | "power-passengers";

/** The admin rail's Database items, in order; the id is also the page's path (admin.getfalcon.co/news). */
export const DATABASE_TABLES: { id: DatabaseTable; label: string; icon: Icon }[] = [
  { id: "news", label: "News", icon: Newspaper },
  { id: "vessels", label: "Vessels", icon: Ship },
  { id: "attention", label: "Attention", icon: Eye },
  { id: "short-interest", label: "Short Interest", icon: TrendingDown },
  { id: "power-passengers", label: "Power and travel", icon: PlugZap },
];

export function isDatabaseTable(id: string | null | undefined): id is DatabaseTable {
  return DATABASE_TABLES.some((t) => t.id === id);
}

