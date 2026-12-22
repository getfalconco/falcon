import { isPreview, requireKestrelAdmin } from "@/lib/kestrel/access";
import { ARM_LABEL } from "@/lib/kestrel/config";
import { totalCost } from "@/lib/kestrel/health";
import { kestrelSource } from "@/lib/kestrel/source";
import type { ArmId } from "@/lib/kestrel/types";
import { BUTTON, Day, Empty, INPUT, int, NUM, pct, Pre, ROW, RunBadge, Section, TABLE, TABLE_WRAP, TD, TH, THEAD_ROW, usd, When } from "../_components/ui";

export const metadata = { title: "Kestrel decision inspector | Admin | Falcon" };

type Props = { searchParams?: Record<string, string | string[] | undefined> };
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

/** One weekly decision of one portfolio, read only: what the model saw, said, and what came of it. */
export default async function KestrelDecisionsPage({ searchParams }: Props) {
  await requireKestrelAdmin();
  const preview = isPreview(searchParams);
  const src = await kestrelSource();
  const [experiment, portfolios, summaries] = await Promise.all([src.experiment(), src.portfolios(), src.decisions()]);
  const arms = experiment?.arms ?? [];
  const weeks = [...new Set(summaries.map((d) => d.weekStart))].sort().reverse();

  const arm = (arms.includes(one(searchParams?.arm) as ArmId) ? one(searchParams?.arm) : arms.includes("falcon") ? "falcon" : arms[0] ?? "") as ArmId;
  const armPortfolios = portfolios.filter((p) => p.arm === arm);
  const portfolio = armPortfolios.some((p) => p.id === one(searchParams?.portfolio)) ? one(searchParams?.portfolio) : armPortfolios[0]?.id ?? "";
  const week = weeks.includes(one(searchParams?.week)) ? one(searchParams?.week) : weeks[0] ?? "";
  const pick = summaries.find((d) => d.arm === arm && d.portfolioId === portfolio && d.weekStart === week) ?? null;
  const found = pick ? await src.decision(pick.id) : null;
  const costs = found ? (await src.costs()).filter((c) => c.runId === found.decision.runId) : [];
  const run = found ? (await src.runs()).find((r) => r.id === found.decision.runId) ?? null : null;
  const decisionCost = costs.filter((c) => c.decisionId === found?.decision.id);

  return (
    <>
      <Section title="Pick a decision" right={`${summaries.length} decisions recorded`}>
        <form method="get" className="flex flex-wrap items-end gap-2 text-fs-12">
          {preview ? <input type="hidden" name="preview" value="1" /> : null}
          <label className="flex flex-col gap-0.5 text-quiet">
            Arm
            <select name="arm" defaultValue={arm} className={INPUT}>
              {arms.map((a) => (
                <option key={a} value={a}>
                  {ARM_LABEL[a]}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-0.5 text-quiet">
            Portfolio
            <select name="portfolio" defaultValue={portfolio} className={INPUT}>
              {portfolios.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-0.5 text-quiet">
            Week of
            <select name="week" defaultValue={week} className={INPUT}>
              {weeks.map((w) => (
                <option key={w} value={w}>
                  {w}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" className={BUTTON}>
            Show
          </button>
        </form>
        <p className="mt-1 text-fs-11.5 text-quiet">A portfolio from another arm falls back to the first portfolio of the chosen arm.</p>
      </Section>

      {!found ? (
        <p className="text-fs-12.5 text-quiet">No decision recorded for this arm, portfolio and week.</p>
      ) : (
        <>
          <Section title={`${ARM_LABEL[found.decision.arm]}, ${found.decision.portfolioId}, week of ${found.decision.weekStart}`}>
            <dl className="grid grid-cols-2 gap-x-6 gap-y-2 rounded-lg border border-line/[0.1] px-4 py-3 text-fs-12.5 sm:grid-cols-3 lg:grid-cols-6">
              <div>
                <dt className="text-fs-11.5 text-quiet">Input asOf</dt>
                <dd>
                  <When iso={found.decision.asOf} />
                </dd>
              </div>
              <div>
                <dt className="text-fs-11.5 text-quiet">Model</dt>
                <dd className="font-mono text-fs-11.5">{found.decision.modelId ?? "none (rules in code)"}</dd>
              </div>
              <div>
                <dt className="text-fs-11.5 text-quiet">Validation</dt>
                <dd>
                  <RunBadge status={found.decision.validation.ok ? "ok" : "failed"} />
                </dd>
              </div>
              <div>
                <dt className="text-fs-11.5 text-quiet">Fallback (keep previous portfolio)</dt>
                <dd className={found.decision.fallbackFired ? "font-medium text-rose-700" : "text-fore"}>{found.decision.fallbackFired ? "Fired" : "Not fired"}</dd>
              </div>
              <div>
                <dt className="text-fs-11.5 text-quiet">Cost of this decision</dt>
                <dd className="tabular-nums">{usd(totalCost(decisionCost), 4)}</dd>
              </div>
              <div>
                <dt className="text-fs-11.5 text-quiet">Cost of the run (all portfolios)</dt>
                <dd className="tabular-nums">
                  {usd(totalCost(costs), 4)}
                  {run ? <span className="ml-1.5 text-fs-11 text-quiet">run {run.status}</span> : null}
                </dd>
              </div>
            </dl>
            {found.decision.fallbackFired ? <p className="mt-2 text-fs-12.5 text-rose-800">Why: {found.decision.fallbackReason ?? "no reason recorded"}</p> : null}
          </Section>

          <Section title="Input snapshot" right={found.decision.inputSha256 ? `sha256 ${found.decision.inputSha256.slice(0, 16)}` : undefined}>
            <Pre>{JSON.stringify(found.decision.inputSnapshot, null, 2)}</Pre>
          </Section>

          <div className="grid gap-5 lg:grid-cols-2">
            <Section title="Raw output">
              {found.decision.rawOutput ? <Pre>{found.decision.rawOutput}</Pre> : <p className="text-fs-12.5 text-quiet">{found.decision.modelId ? "No output recorded." : "No model call: this arm's weights come from rules in code."}</p>}
            </Section>
            <Section title="Validation result">
              {found.decision.validation.ok ? (
                <p className="text-fs-12.5 text-fore">Passed.</p>
              ) : (
                <ul className="list-disc pl-5 text-fs-12.5 text-rose-800">
                  {found.decision.validation.errors.map((e) => (
                    <li key={e}>{e}</li>
                  ))}
                </ul>
              )}
            </Section>
          </div>

          <div className="grid gap-5 lg:grid-cols-2">
            <Section title="Final target weights">
              <div className={TABLE_WRAP}>
                <table className={TABLE}>
                  <thead>
                    <tr className={THEAD_ROW}>
                      <th className={TH}>Ticker</th>
                      <th className={`${TH} text-right`}>Weight</th>
                    </tr>
                  </thead>
                  <tbody>
                    {Object.keys(found.decision.targetWeights).length ? (
                      Object.entries(found.decision.targetWeights)
                        .sort((a, b) => b[1] - a[1])
                        .map(([t, w]) => (
                          <tr key={t} className={ROW}>
                            <td className={`${TD} font-mono`}>{t}</td>
                            <td className={`${TD} ${NUM}`}>{pct(w, 1)}</td>
                          </tr>
                        ))
                    ) : (
                      <Empty cols={2} text="All cash." />
                    )}
                  </tbody>
                </table>
              </div>
            </Section>
            <Section title="Trades produced" right={`${found.trades.length} trades`}>
              <div className={TABLE_WRAP}>
                <table className={TABLE}>
                  <thead>
                    <tr className={THEAD_ROW}>
                      <th className={TH}>Time</th>
                      <th className={TH}>Ticker</th>
                      <th className={TH}>Side</th>
                      <th className={`${TH} text-right`}>Shares</th>
                      <th className={`${TH} text-right`}>Price</th>
                      <th className={`${TH} text-right`}>Notional</th>
                    </tr>
                  </thead>
                  <tbody>
                    {found.trades.length ? (
                      found.trades.map((t) => (
                        <tr key={t.id} className={ROW}>
                          <td className={TD}>
                            <When iso={t.at} />
                          </td>
                          <td className={`${TD} font-mono`}>{t.ticker}</td>
                          <td className={TD}>{t.side}</td>
                          <td className={`${TD} ${NUM}`}>{t.shares.toFixed(2)}</td>
                          <td className={`${TD} ${NUM}`}>{usd(t.price)}</td>
                          <td className={`${TD} ${NUM}`}>{usd(t.notional)}</td>
                        </tr>
                      ))
                    ) : (
                      <Empty cols={6} text="No trades." />
                    )}
                  </tbody>
                </table>
              </div>
            </Section>
          </div>
          <p className="text-fs-11.5 text-quiet">
            Week of <Day ymd={found.decision.weekStart} />. Model calls in this run: {int(costs.length)}. Read only: nothing on this page can change a decision or a trade.
          </p>
        </>
      )}
    </>
  );
}
