"use client";

import { createContext, useContext } from "react";

/**
 * What the Database tables need from the page around them. They live in the
 * admin (app/admin/_components/AdminDatabase.tsx provides this); the member
 * Workspace no longer shows them.
 */
export type DatabaseHost = {
  /** Scopes the tables' saved settings in this browser (column choices, page size). */
  storageScope: string;
  /** A ticker click: the admin opens the ticker page in the member app (lib/workspace/ticker-link.ts). */
  openTicker: (ticker: string) => void;
  /** Tickers to mark as "Portfolio" (Attention); empty in the admin. */
  portfolioSet: ReadonlySet<string>;
};

export const DatabaseHostContext = createContext<DatabaseHost | null>(null);

export function useDatabaseHost(): DatabaseHost {
  const host = useContext(DatabaseHostContext);
  if (!host) throw new Error("useDatabaseHost outside DatabaseHostContext");
  return host;
}
