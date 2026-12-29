/** Which kinds of events one company had, for its page. From what it filed: no price is read here. */
import { dateOf } from "../workflows/known";
import type { FilesPack } from "../workflows/pack-files";
import { KINDS, type Kind } from "./kinds";

const YEAR = 365 * 86_400_000;

/** Of the last 12 months of the data, the newest first, each once. */
export function kindsOf({ recorded, closes }: Pick<FilesPack, "recorded" | "closes">, place: number): { kind: Kind; last: string }[] {
  const since = closes[closes.length - 1] - YEAR;
  const last = new Map<Kind, number>();
  for (const { type, company, at, about } of recorded) {
    if (company !== place || at <= since) continue;
    const kind = type === "insider" ? about!.side! : type in KINDS ? (type as Kind) : null;
    if (kind) last.set(kind, Math.max(at, last.get(kind) ?? 0));
  }
  return [...last].sort((a, b) => b[1] - a[1]).map(([kind, at]) => ({ kind, last: dateOf(at) }));
}
