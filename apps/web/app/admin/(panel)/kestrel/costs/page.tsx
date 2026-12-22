import { requireKestrelAdmin } from "@/lib/kestrel/access";
import { ARM_LABEL, BUDGET_THRESHOLDS, JOB_LABEL } from "@/lib/kestrel/config";
import { budgetStatus, totalCost } from "@/lib/kestrel/health";
import { nyDay, weekStart } from "@/lib/kestrel/schedule";
import { kestrelSource } from "@/lib/kestrel/source";
import type { ArmId } from "@/lib/kestrel/types";
import { Day, Empty, int, NUM, pct, ROW, Section, TABLE, TABLE_WRAP, TD, TH, THEAD_ROW, usd, When } from "../_components/ui";

export const metadata = { title: "Kestrel costs | Admin | Falcon" };

function group<T>(items: readonly T[], key: (t: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const i of items) {
    const k = key(i);
    if (!m.has(k)) m.set(k, []);
    m.get(k)!.push(i);
  }
  return m;
}

/** Model spend per run, arm, week and model, against the frozen budget. */
export default async function KestrelCostsPage() {
  await requireKestrelAdmin();
  const src = await kestrelSource();
  const [experiment, costs, runs] = await Promise.all([src.experiment(), src.costs(), src.runs()]);
  const spent = totalCost(costs);
  const budget = experiment ? budgetStatus(spent, experiment.budgetUsd) : null;
  const runById = new Map(runs.map((r) => [r.id, r]));

  const byArm = [...group(costs, (c) => c.arm)].map(([arm, list]) => ({ arm: arm as ArmId, usd: totalCost(list), n: list.length }));
  const weeks = [...group(costs, (c) => weekStart(nyDay(Date.parse(c.at))))].sort(([a], [b]) => (a < b ? -1 : 1));
  let running = 0;
  const byWeek = weeks.map(([week, list]) => {
    running += totalCost(list);
    return { week, usd: totalCost(list), cumulative: running };
  });
  const byModel = [...group(costs, (c) => c.modelId)].map(([model, list]) => ({
    model,
    calls: list.length,
    input: list.reduce((n, c) => n + c.inputTokens, 0),
    output: list.reduce((n, c) => n + c.outputTokens, 0),
    usd: totalCost(list),
  }));
  const byRun = [...group(costs, (c) => c.runId)]
    .map(([runId, list]) => ({ runId, run: runById.get(runId) ?? null, usd: totalCost(list), input: list.reduce((n, c) => n + c.inputTokens, 0), output: list.reduce((n, c) => n + c.outputTokens, 0) }))
    .sort((a, b) => Date.parse(b.run?.scheduledFor ?? "0") - Date.parse(a.run?.scheduledFor ?? "0"));

  const barColor = !budget ? "bg-line/20" : budget.share >= 0.8 ? "bg-rose-500" : budget.share >= 0.5 ? "bg-amber-500" : "bg-emerald-500";
  return (
    <>
      <Section title="Budget" right="Budget from the frozen config. Alerts at 50%, 80% and 100%.">
        {budget ? (
          <div className="rounded-lg border border-line/[0.1] px-4 py-3">
            <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1 text-fs-12.5">
              <span>
                <span className="text-quiet">Spent </span>
                <span className="font-medium tabular-nums text-fore">{usd(budget.spent)}</span>
              </span>
              <span>
                <span className="text-quiet">Budget </span>
                <span className="font-medium tabular-nums text-fore">{usd(budget.budget)}</span>
              </span>
              <span>
                <span className="text-quiet">Used </span>
                <span className={`font-medium tabular-nums ${budget.share >= 0.8 ? "text-rose-700" : budget.share >= 0.5 ? "text-amber-700" : "text-fore"}`}>{pct(budget.share)}</span>
              </span>
              <span className="text-quiet">Thresholds crossed: {budget.crossed.length ? budget.crossed.map((t) => `${t}%`).join(", ") : "none"}</span>
            </div>
            <div className="relative mt-2 h-2 rounded-full bg-line/[0.08]" role="img" aria-label={`${pct(budget.share)} of the budget used`}>
              <div className={`h-2 rounded-full ${barColor}`} style={{ width: `${Math.min(100, budget.share * 100)}%` }} />
              {BUDGET_THRESHOLDS.map((t) => (
                <span key={t} aria-hidden className="absolute top-[-3px] h-[14px] w-px bg-fore/40" style={{ left: `${Math.min(99.8, t * 100)}%` }} title={`${Math.round(t * 100)}%`} />
              ))}
            </div>
          </div>
        ) : (
          <p className="text-fs-12.5 text-quiet">No experiment recorded.</p>
        )}
      </Section>

      <div className="grid gap-5 lg:grid-cols-2">
        <Section title="Per arm">
          <div className={TABLE_WRAP}>
            <table className={TABLE}>
              <thead>
                <tr className={THEAD_ROW}>
                  <th className={TH}>Arm</th>
                  <th className={`${TH} text-right`}>Model calls</th>
                  <th className={`${TH} text-right`}>Cost</th>
                  <th className={`${TH} text-right`}>Share</th>
                </tr>
              </thead>
              <tbody>
                {(experiment?.arms ?? []).map((arm) => {
                  const a = byArm.find((x) => x.arm === arm);
                  return (
                    <tr key={arm} className={ROW}>
                      <td className={TD}>{ARM_LABEL[arm]}</td>
                      <td className={`${TD} ${NUM}`}>{int(a?.n ?? 0)}</td>
                      <td className={`${TD} ${NUM}`}>{usd(a?.usd ?? 0)}</td>
                      <td className={`${TD} ${NUM}`}>{spent ? pct((a?.usd ?? 0) / spent) : ""}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Section>

        <Section title="Per week" right="Weeks start Monday (New York)">
          <div className={TABLE_WRAP}>
            <table className={TABLE}>
              <thead>
                <tr className={THEAD_ROW}>
                  <th className={TH}>Week of</th>
                  <th className={`${TH} text-right`}>Cost</th>
                  <th className={`${TH} text-right`}>Cumulative</th>
                  <th className={`${TH} text-right`}>Of budget</th>
                </tr>
              </thead>
              <tbody>
                {byWeek.length ? (
                  byWeek.map((w) => (
                    <tr key={w.week} className={ROW}>
                      <td className={TD}>
                        <Day ymd={w.week} />
                      </td>
                      <td className={`${TD} ${NUM}`}>{usd(w.usd)}</td>
                      <td className={`${TD} ${NUM}`}>{usd(w.cumulative)}</td>
                      <td className={`${TD} ${NUM}`}>{budget?.budget ? pct(w.cumulative / budget.budget) : ""}</td>
                    </tr>
                  ))
                ) : (
                  <Empty cols={4} text="No costs recorded." />
                )}
              </tbody>
            </table>
          </div>
        </Section>
      </div>

      <Section title="Tokens per model">
        <div className={TABLE_WRAP}>
          <table className={TABLE}>
            <thead>
              <tr className={THEAD_ROW}>
                <th className={TH}>Model</th>
                <th className={`${TH} text-right`}>Calls</th>
                <th className={`${TH} text-right`}>Tokens in</th>
                <th className={`${TH} text-right`}>Tokens out</th>
                <th className={`${TH} text-right`}>Cost</th>
              </tr>
            </thead>
            <tbody>
              {byModel.length ? (
                byModel.map((m) => (
                  <tr key={m.model} className={ROW}>
                    <td className={`${TD} font-mono text-fs-11.5`}>{m.model}</td>
                    <td className={`${TD} ${NUM}`}>{int(m.calls)}</td>
                    <td className={`${TD} ${NUM}`}>{int(m.input)}</td>
                    <td className={`${TD} ${NUM}`}>{int(m.output)}</td>
                    <td className={`${TD} ${NUM}`}>{usd(m.usd)}</td>
                  </tr>
                ))
              ) : (
                <Empty cols={5} text="No model calls recorded." />
              )}
            </tbody>
          </table>
        </div>
      </Section>

      <Section title="Per run" right={`${byRun.length} runs with model spend`}>
        <div className={TABLE_WRAP}>
          <table className={TABLE}>
            <thead>
              <tr className={THEAD_ROW}>
                <th className={TH}>Scheduled</th>
                <th className={TH}>Job</th>
                <th className={TH}>Arm</th>
                <th className={`${TH} text-right`}>Tokens in</th>
                <th className={`${TH} text-right`}>Tokens out</th>
                <th className={`${TH} text-right`}>Cost</th>
              </tr>
            </thead>
            <tbody>
              {byRun.length ? (
                byRun.map((r) => (
                  <tr key={r.runId} className={ROW}>
                    <td className={TD}>
                      <When iso={r.run?.scheduledFor} empty={r.runId} />
                    </td>
                    <td className={TD}>{r.run ? JOB_LABEL[r.run.job] : ""}</td>
                    <td className={TD}>{r.run ? ARM_LABEL[r.run.arm] : ""}</td>
                    <td className={`${TD} ${NUM}`}>{int(r.input)}</td>
                    <td className={`${TD} ${NUM}`}>{int(r.output)}</td>
                    <td className={`${TD} ${NUM}`}>{usd(r.usd)}</td>
                  </tr>
                ))
              ) : (
                <Empty cols={6} text="No costs recorded." />
              )}
            </tbody>
          </table>
        </div>
      </Section>
    </>
  );
}
