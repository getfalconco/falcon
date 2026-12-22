import { requireKestrelAdmin } from "@/lib/kestrel/access";
import { compareFreeze } from "@/lib/kestrel/freeze";
import { kestrelSource } from "@/lib/kestrel/source";
import { Banners, Day, Empty, ROW, RunBadge, Section, TABLE, TABLE_WRAP, TD, TH, THEAD_ROW, When } from "../_components/ui";

export const metadata = { title: "Kestrel freeze check | Admin | Falcon" };

const short = (v: string | null) => (v ? (v.length > 24 ? `${v.slice(0, 16)}...` : v) : "missing");

/** Running model id, prompt hashes and config hash against the pre-registration, now and for each day. */
export default async function KestrelFreezePage() {
  await requireKestrelAdmin();
  const src = await kestrelSource();
  const [experiment, committed, running, history] = await Promise.all([src.experiment(), src.committedFreeze(), src.runningFreeze(), src.freezeChecks()]);
  const now = compareFreeze(committed, running);
  const days = [...history].reverse().map((h) => ({ ...h, result: compareFreeze(h.committed, h.running) }));
  return (
    <>
      {!now.ok ? <Banners items={[{ key: "freeze", level: "red", text: `Freeze check mismatch: ${now.mismatches.map((m) => m.label).join(", ")}.` }]} base="" preview={false} /> : null}
      <Section
        title="Now"
        right={
          experiment ? (
            <span>
              Committed values from {experiment.preregPath}
              {experiment.preregCommit ? ` at ${experiment.preregCommit.slice(0, 12)}` : ""}; running values from the newest run that recorded them
            </span>
          ) : undefined
        }
      >
        <div className={TABLE_WRAP}>
          <table className={TABLE}>
            <thead>
              <tr className={THEAD_ROW}>
                <th className={TH}>Item</th>
                <th className={TH}>Committed (pre-registration)</th>
                <th className={TH}>Running</th>
                <th className={TH}>Match</th>
              </tr>
            </thead>
            <tbody>
              {now.items.map((i) => (
                <tr key={i.key} className={`${ROW} ${i.ok ? "" : "bg-rose-50/70"}`}>
                  <td className={`${TD} font-medium`}>{i.label}</td>
                  <td className={`${TD} font-mono text-fs-11`} title={i.committed ?? ""}>
                    {i.committed ?? <span className="text-rose-700">missing</span>}
                  </td>
                  <td className={`${TD} font-mono text-fs-11`} title={i.running ?? ""}>
                    {i.running ?? <span className="text-rose-700">missing</span>}
                  </td>
                  <td className={TD}>
                    <RunBadge status={i.ok ? "ok" : "failed"} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <Section title="Daily checks" right={`${days.length} days, newest first`}>
        <div className={TABLE_WRAP}>
          <table className={TABLE}>
            <thead>
              <tr className={THEAD_ROW}>
                <th className={TH}>Day</th>
                <th className={TH}>Checked at</th>
                <th className={TH}>Result</th>
                <th className={TH}>Mismatches (committed, running)</th>
              </tr>
            </thead>
            <tbody>
              {days.length ? (
                days.map((d) => (
                  <tr key={d.day} className={ROW}>
                    <td className={TD}>
                      <Day ymd={d.day} />
                    </td>
                    <td className={TD}>
                      <When iso={d.checkedAt} />
                    </td>
                    <td className={TD}>
                      <RunBadge status={d.result.ok ? "ok" : "failed"} />
                    </td>
                    <td className={`${TD} text-fs-11.5`}>
                      {d.result.mismatches.length
                        ? d.result.mismatches.map((m) => (
                            <div key={m.key}>
                              {m.label}: <span className="font-mono">{short(m.committed)}</span> vs <span className="font-mono">{short(m.running)}</span>
                            </div>
                          ))
                        : ""}
                    </td>
                  </tr>
                ))
              ) : (
                <Empty cols={4} text="No daily checks recorded." />
              )}
            </tbody>
          </table>
        </div>
      </Section>
    </>
  );
}
