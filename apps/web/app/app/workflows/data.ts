import { createContext, useContext } from "react";
import type { EventType, Offer } from "./model";

/** Kinds of events whose data covers less than the prices do, with the first and last day of it. Outside of that nothing is known about a kind. */
export type Periods = Partial<Record<EventType, { from: string; through: string }>>;

/** What the page knows of the data on the server: which there is, never the data itself. */
export type DataState = {
  built: string;
  first: string;
  last: string;
  /** The last close is some time ago. */
  old: boolean;
  companies: number;
  offer: Offer;
  /** One sentence for each box about where its data comes from, by the keys of the offer. */
  why: Record<string, string>;
  periods: Periods;
  /** The next trading day to come, and the instant its data is expected at. */
  next: { day: string; by: number } | null;
  /** How many of the companies have left the market since. */
  left: number;
};

const Context = createContext<DataState | null>(null);
export const DataProvider = Context.Provider;
/** Null: there is no data, so nothing can be counted. */
export const useData = () => useContext(Context);
