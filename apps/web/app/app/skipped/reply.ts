/** What the two routes of "Why did it not buy?" share: which page is asked for, and the answer. */
import { report } from "@/lib/report";
import type { RealPack } from "../workflows/pack-files";
import { Stopped } from "../workflows/run/answer";
import { compare, pageOf, type Counted } from "./count";

const answer = (status: number, body: object) => Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
export const refuse = (status: number, problem: string) => answer(status, { problem });

export type Page = { reason?: string; skip: number; compare: boolean };

export function readPage({ reason, skip = 0, compare = false }: Record<string, unknown>): Page | null {
  if (reason !== undefined && (typeof reason !== "string" || reason.length > 500)) return null;
  return Number.isInteger(skip) && (skip as number) >= 0 && typeof compare === "boolean" ? { ...(reason !== undefined && { reason }), skip: skip as number, compare } : null;
}

export async function reply(what: string, person: string, count: () => Promise<Counted>, pack: RealPack, page: Page, prices: boolean): Promise<Response> {
  try {
    const counted = await count();
    return answer(200, page.compare ? await compare(person, counted, pack) : pageOf(counted, pack, page, prices));
  } catch (e) {
    if (e instanceof Stopped) return refuse(504, e.message);
    await report(what, e);
    return refuse(500, "It could not be counted");
  }
}
