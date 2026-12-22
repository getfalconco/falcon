import { requireKestrelAdmin } from "@/lib/kestrel/access";
import { freshnessStatus } from "@/lib/kestrel/health";
import { kestrelSource } from "@/lib/kestrel/source";
import { Day, Empty, LevelBadge, ROW, Section, TABLE, TABLE_WRAP, TD, TH, THEAD_ROW, When } from "../_components/ui";

export const metadata = { title: "Kestrel data freshness | Admin | Falcon" };

/** Each source the agents read: newest record readable now through the asOf layer, cadence, lag, status. */
export default async function KestrelFreshnessPage() {
  await requireKestrelAdmin();
  const src = await kestrelSource();
  const nowMs = Date.now();
  const rows = (await src.freshness(nowMs)).map((r) => freshnessStatus(r, nowMs));
  return (
    <Section title="Data freshness" right="Read through the agents' asOf layer at the time of this page load">
      <div className={TABLE_WRAP}>
        <table className={TABLE}>
          <thead>
            <tr className={THEAD_ROW}>
              <th className={TH}>Source</th>
              <th className={TH}>Last record</th>
              <th className={TH}>Expected cadence</th>
              <th className={TH}>Lag</th>
              <th className={TH}>Status</th>
              <th className={TH}>asOf reader</th>
            </tr>
          </thead>
          <tbody>
            {rows.length ? (
              rows.map((r) => (
                <tr key={r.source} className={ROW} title={r.reason}>
                  <td className={`${TD} font-medium`}>{r.label}</td>
                  <td className={TD}>{r.lastDay ? <Day ymd={r.lastDay} /> : <When iso={r.lastAt} empty={r.reader ? "none" : ""} />}</td>
                  <td className={`${TD} text-quiet`}>{r.cadence.label}</td>
                  <td className={`${TD} tabular-nums`}>{r.lag}</td>
                  <td className={TD}>
                    <LevelBadge level={r.level} />
                  </td>
                  <td className={`${TD} font-mono text-fs-11 text-quiet`}>{r.reader ?? "none in the asOf layer yet"}</td>
                </tr>
              ))
            ) : (
              <Empty cols={6} text="No sources to show." />
            )}
          </tbody>
        </table>
      </div>
      <p className="mt-1.5 text-fs-11.5 text-quiet">Hover a row for the rule applied. Session sources compare against the last session readable now (bars count from 18:00 New York); weekday sources leave Saturdays and Sundays out of the lag.</p>
    </Section>
  );
}
