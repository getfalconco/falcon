/**
 * News processing: which story a clicked row belongs to. A row of the news
 * store that the classifier linked to a story (news_story_sources) takes
 * that story's id; a row no story holds yet takes the id the classifier
 * would give it ("news:<id>", "filing:<id>"). The source key names the row
 * itself ("news_items:<id>", "news_filings:<id>"). Light on purpose: the API
 * route imports it without the analysis code.
 */

import type pg from "pg";

/** What was clicked: a row of the news store, or a story. */
export type SubjectRef = { kind: "news" | "filing"; id: number } | { storyId: string };

export const isMissing = (err: unknown) => (err as { code?: string } | null)?.code === "42P01";
export const sourceKeyOf = (kind: "news" | "filing", id: number | string) => `${kind === "filing" ? "news_filings" : "news_items"}:${id}`;

/** The story id and source key for a clicked row or a story id, without reading the sources. */
export async function resolveKeys(pool: Pick<pg.Pool, "query">, ref: SubjectRef): Promise<{ storyId: string; sourceKey: string; kind: "news" | "filing"; sourceId: number } | null> {
  if ("storyId" in ref) {
    try {
      const { rows } = await pool.query<{ source_table: string; source_id: string }>(
        `select source_table, source_id::text from public.news_story_sources where story_id = $1 order by (match = 'first') desc, published_at limit 1`,
        [ref.storyId],
      );
      if (rows[0]) {
        const kind = rows[0].source_table === "news_filings" ? "filing" : "news";
        return { storyId: ref.storyId, sourceKey: sourceKeyOf(kind, rows[0].source_id), kind, sourceId: Number(rows[0].source_id) };
      }
    } catch (err) {
      if (!isMissing(err)) throw err;
    }
    const m = /^(news|filing):(\d+)$/.exec(ref.storyId);
    return m ? { storyId: ref.storyId, sourceKey: sourceKeyOf(m[1] as "news" | "filing", m[2]!), kind: m[1] as "news" | "filing", sourceId: Number(m[2]) } : null;
  }
  const table = ref.kind === "filing" ? "news_filings" : "news_items";
  try {
    const { rows } = await pool.query<{ story_id: string }>(`select story_id from public.news_story_sources where source_table = $1 and source_id = $2`, [table, ref.id]);
    if (rows[0]) return { storyId: rows[0].story_id, sourceKey: sourceKeyOf(ref.kind, ref.id), kind: ref.kind, sourceId: ref.id };
  } catch (err) {
    if (!isMissing(err)) throw err;
  }
  // Not in a story yet: the id the classifier would give it (its first row).
  return { storyId: `${ref.kind}:${ref.id}`, sourceKey: sourceKeyOf(ref.kind, ref.id), kind: ref.kind, sourceId: ref.id };
}

/** Story ids for many rows at once (the table's status badges). */
export async function storyIdsFor(pool: Pick<pg.Pool, "query">, rows: { kind: "news" | "filing"; id: number }[]): Promise<string[]> {
  const out = rows.map((r) => `${r.kind}:${r.id}`);
  if (!rows.length) return out;
  try {
    const { rows: found } = await pool.query<{ source_table: string; source_id: string; story_id: string }>(
      `select source_table, source_id::text, story_id from public.news_story_sources
        where (source_table = 'news_items' and source_id = any($1::bigint[])) or (source_table = 'news_filings' and source_id = any($2::bigint[]))`,
      [rows.filter((r) => r.kind === "news").map((r) => r.id), rows.filter((r) => r.kind === "filing").map((r) => r.id)],
    );
    const by = new Map(found.map((f) => [sourceKeyOf(f.source_table === "news_filings" ? "filing" : "news", f.source_id), f.story_id]));
    return rows.map((r, i) => by.get(sourceKeyOf(r.kind, r.id)) ?? out[i]!);
  } catch (err) {
    if (isMissing(err)) return out;
    throw err;
  }
}
