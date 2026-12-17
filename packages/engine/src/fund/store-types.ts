/** The fund store's interface (file-store.ts, store.ts). Pure types. */

import type { Collection } from "./sql.ts";
import type { AgentRun, FundDoc, FundMessage, FundState, NavPoint, SlotRecord, Trade, Wake } from "./types.ts";

export type RecordOf<C extends Collection> = C extends "runs"
  ? AgentRun
  : C extends "messages"
    ? FundMessage
    : C extends "docs"
      ? FundDoc
      : C extends "trades"
        ? Trade
        : C extends "navs"
          ? NavPoint & { id: string }
          : C extends "wakes"
            ? Wake
            : SlotRecord;

/** Day bounds are New York dates, inclusive; `limit` keeps the newest rows. */
export type ListQuery = { from?: string; to?: string; limit?: number };

export interface FundStore {
  kind: "file" | "pg" | "memory";
  /** The folder or database the store writes to (no secrets). */
  where: string;
  put<C extends Collection>(c: C, rec: RecordOf<C>): Promise<void>;
  list<C extends Collection>(c: C, q?: ListQuery): Promise<RecordOf<C>[]>;
  state(): Promise<FundState>;
  setState(patch: Partial<FundState>): Promise<FundState>;
  close(): Promise<void>;
}
