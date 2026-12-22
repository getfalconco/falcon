import { StatusBadge } from "@/components/ui/status-badge";
import { isPreview, requireKestrelAdmin } from "@/lib/kestrel/access";
import { ACTION_MESSAGE, MAX_TEXT, type ActionCode } from "@/lib/kestrel/actions-core";
import { collectAlerts, dispatchAlerts, type DispatchResult } from "@/lib/kestrel/alerts";
import { JOB_LABEL, JOB_SCHEDULE, TOTAL_DAYS } from "@/lib/kestrel/config";
import { loadSnapshot, today } from "@/lib/kestrel/snapshot";
import { kestrelSource } from "@/lib/kestrel/source";
import { setExperimentStatus } from "./actions";
import { kestrelBase } from "./_components/base";
import { Banners, BUTTON, Day, Flash, INPUT, NUM, ROW, RunBadge, Section, TABLE, TABLE_WRAP, TD, TH, THEAD_ROW, When, Empty } from "./_components/ui";

type Props = { searchParams?: Record<string, string | string[] | undefined> };

function alertLine(r: DispatchResult): string {
  switch (r.status) {
    case "sent":
      return `${r.sent} new alert${r.sent === 1 ? "" : "s"} sent to the webhook on this load.`;
    case "no_webhook":
      return `${r.pending} alert${r.pending === 1 ? "" : "s"} not sent: KESTREL_ALERT_WEBHOOK_URL is not set.`;
    case "failed":
      return `Sending ${r.claimed} alert${r.claimed === 1 ? "" : "s"} failed (${r.error}).`;
    case "skipped":
      return r.reason === "seeded"
        ? `${r.pending} alert${r.pending === 1 ? "" : "s"} would fire on this data; seeded data is never sent.`
        : r.reason === "preview"
          ? "Preview mode: no alert is sent."
          : r.reason === "absent"
            ? "No alerts: the Kestrel tables do not exist yet."
            : "No new alerts.";
  }
}

/** Kestrel Overview: identity, health strip, banners, pause and resume. */
export default async function KestrelOverviewPage({ searchParams }: Props) {
  await requireKestrelAdmin();
  const preview = isPreview(searchParams);
  const src = await kestrelSource();
  const s = await loadSnapshot(src);
  const base = kestrelBase();
  const done = typeof searchParams?.done === "string" && searchParams.done in ACTION_MESSAGE ? (searchParams.done as ActionCode) : null;

  const alerts = collectAlerts({ rows: s.rows, freeze: s.freeze, freezeDay: today(s.nowMs), budget: s.budget, freshness: s.freshness, today: today(s.nowMs) });
  const dispatched = await dispatchAlerts(alerts, { mode: src.mode, preview, claim: src.claimAlert });

  const e = s.experiment;
  const paused = s.status.status === "paused";
  return (
    <>
      {done ? <Flash ok={done === "paused" || done === "resumed"} text={ACTION_MESSAGE[done]} /> : null}
      <Banners items={s.banners} base={base} preview={preview} />

      <Section title="Experiment">
        {e ? (
          <dl className="grid grid-cols-2 gap-x-6 gap-y-2 rounded-lg border border-line/[0.1] px-4 py-3 text-fs-12.5 sm:grid-cols-3 lg:grid-cols-6">
            <div>
              <dt className="text-fs-11.5 text-quiet">Experiment</dt>
              <dd className="font-medium text-fore">{e.id}</dd>
            </div>
            <div>
              <dt className="text-fs-11.5 text-quiet">Start date</dt>
              <dd className="font-medium text-fore">
                <Day ymd={e.startDate} />
              </dd>
            </div>
            <div>
              <dt className="text-fs-11.5 text-quiet">Day</dt>
              <dd className="font-medium tabular-nums text-fore">
                {s.day} of {e.durationDays || TOTAL_DAYS}
              </dd>
            </div>
            <div className="col-span-2 sm:col-span-1 lg:col-span-1">
              <dt className="text-fs-11.5 text-quiet">Pre-registration commit</dt>
              <dd className="truncate font-mono text-fs-11.5 text-fore" title={`${e.preregCommit ?? "not recorded"} (${e.preregPath})`}>
                {e.preregCommit ? e.preregCommit.slice(0, 12) : "not recorded"}
              </dd>
            </div>
            <div>
              <dt className="text-fs-11.5 text-quiet">Status</dt>
              <dd>
                <StatusBadge status={paused ? "pending" : "success"} label={paused ? "Paused" : "Running"} />
              </dd>
            </div>
            <div>
              <dt className="text-fs-11.5 text-quiet">{paused ? "Paused since" : "Status since"}</dt>
              <dd className="text-fore">
                <When iso={s.status.since} empty="start" />
              </dd>
            </div>
          </dl>
        ) : (
          <p className="text-fs-12.5 text-quiet">No experiment recorded.</p>
        )}
      </Section>

      <Section title="Health" right="Latest scheduled run of each job, all arms together">
        <div className={TABLE_WRAP}>
          <table className={TABLE}>
            <thead>
              <tr className={THEAD_ROW}>
                <th className={TH}>Job</th>
                <th className={TH}>Schedule</th>
                <th className={TH}>Last run (scheduled)</th>
                <th className={TH}>Result</th>
                <th className={`${TH} text-right`}>Portfolios</th>
                <th className={TH}>Next run</th>
              </tr>
            </thead>
            <tbody>
              {s.health.length ? (
                s.health.map((h) => (
                  <tr key={h.job} className={ROW}>
                    <td className={`${TD} font-medium`}>{JOB_LABEL[h.job]}</td>
                    <td className={`${TD} text-quiet`}>{JOB_SCHEDULE[h.job].label}</td>
                    <td className={TD}>
                      <When iso={h.lastSlot} />
                    </td>
                    <td className={TD}>
                      <RunBadge status={h.result} />
                    </td>
                    <td className={`${TD} ${NUM}`}>
                      {h.processed} / {h.expected}
                    </td>
                    <td className={TD}>
                      <When iso={h.nextSlot} empty="none (experiment over)" />
                    </td>
                  </tr>
                ))
              ) : (
                <Empty cols={6} text="No jobs to show." />
              )}
            </tbody>
          </table>
        </div>
        <p className="mt-1.5 text-fs-11.5 text-quiet">{alertLine(dispatched)}</p>
      </Section>

      {e ? (
        <Section title={paused ? "Resume the experiment" : "Pause the experiment"} right="Writes a deviation log entry in the same transaction">
          <form key={s.status.status} action={setExperimentStatus} className="flex flex-col gap-2 rounded-lg border border-line/[0.1] px-4 py-3">
            <input type="hidden" name="status" value={paused ? "running" : "paused"} />
            {preview ? <input type="hidden" name="preview" value="1" /> : null}
            <label htmlFor="kestrel-reason" className="text-fs-12 text-quiet">
              Reason (required)
            </label>
            <textarea id="kestrel-reason" name="reason" required maxLength={MAX_TEXT} rows={2} className={`${INPUT} h-auto py-1.5`} disabled={preview} />
            <div className="flex items-center gap-3">
              <button type="submit" className={BUTTON} disabled={preview}>
                {paused ? "Resume" : "Pause"}
              </button>
              {preview ? <span className="text-fs-11.5 text-quiet">Preview mode is read only.</span> : null}
            </div>
          </form>
        </Section>
      ) : null}
    </>
  );
}
