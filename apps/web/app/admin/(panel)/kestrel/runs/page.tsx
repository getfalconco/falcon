import { isPreview, requireKestrelAdmin } from "@/lib/kestrel/access";
import { ARM_LABEL, GRACE_MINUTES, JOB_LABEL } from "@/lib/kestrel/config";
import { runRows, nyDay } from "@/lib/kestrel/schedule";
import { kestrelSource } from "@/lib/kestrel/source";
import type { ArmId, JobId, RunRow } from "@/lib/kestrel/types";
import { BUTTON, Empty, INPUT, NUM, ROW, RunBadge, Section, TABLE, TABLE_WRAP, TD, TH, THEAD_ROW, When } from "../_components/ui";

export const metadata = { title: "Kestrel runs | Admin | Falcon" };

type Props = { searchParams?: Record<string, string | string[] | undefined> };

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
const STATUSES = ["ok", "failed", "partial", "running", "missed"] as const;
const YMD = /^\d{4}-\d{2}-\d{2}$/;

function duration(a: string | null, b: string | null): string {
  if (!a || !b) return "";
  const s = Math.round((Date.parse(b) - Date.parse(a)) / 1000);
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)}m ${s % 60}s`;
}

/** Every job run, plus a flagged row for each scheduled run with no record. */
export default async function KestrelRunsPage({ searchParams }: Props) {
  await requireKestrelAdmin();
  const preview = isPreview(searchParams);
  const src = await kestrelSource();
  const nowMs = Date.now();
  const [experiment, records, statusEvents] = await Promise.all([src.experiment(), src.runs(), src.statusEvents()]);
  const all: RunRow[] = experiment ? runRows({ experiment, records, statusEvents, nowMs }) : [];

  const job = one(searchParams?.job) as JobId | "";
  const arm = one(searchParams?.arm) as ArmId | "";
  const status = one(searchParams?.status);
  const from = YMD.test(one(searchParams?.from)) ? one(searchParams?.from) : "";
  const to = YMD.test(one(searchParams?.to)) ? one(searchParams?.to) : "";
  const rows = all.filter((r) => {
    const d = nyDay(Date.parse(r.scheduledFor));
    return (!job || r.job === job) && (!arm || r.arm === arm) && (!status || r.status === status) && (!from || d >= from) && (!to || d <= to);
  });
  const missed = all.filter((r) => r.status === "missed").length;

  return (
    <Section title="Runs" right={`${rows.length} of ${all.length} rows, ${missed} missed. A run is missed when no record exists ${GRACE_MINUTES} minutes after its slot.`}>
      <form method="get" className="mb-2 flex flex-wrap items-end gap-2 text-fs-12">
        {preview ? <input type="hidden" name="preview" value="1" /> : null}
        <label className="flex flex-col gap-0.5 text-quiet">
          Job
          <select name="job" defaultValue={job} className={INPUT}>
            <option value="">All</option>
            {(Object.keys(JOB_LABEL) as JobId[]).map((j) => (
              <option key={j} value={j}>
                {JOB_LABEL[j]}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-0.5 text-quiet">
          Arm
          <select name="arm" defaultValue={arm} className={INPUT}>
            <option value="">All</option>
            {(Object.keys(ARM_LABEL) as ArmId[]).map((a) => (
              <option key={a} value={a}>
                {ARM_LABEL[a]}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-0.5 text-quiet">
          Status
          <select name="status" defaultValue={status} className={INPUT}>
            <option value="">All</option>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-0.5 text-quiet">
          From (New York date)
          <input type="date" name="from" defaultValue={from} className={INPUT} />
        </label>
        <label className="flex flex-col gap-0.5 text-quiet">
          To
          <input type="date" name="to" defaultValue={to} className={INPUT} />
        </label>
        <button type="submit" className={BUTTON}>
          Filter
        </button>
      </form>
      <div className={TABLE_WRAP}>
        <table className={TABLE}>
          <thead>
            <tr className={THEAD_ROW}>
              <th className={TH}>Job</th>
              <th className={TH}>Arm</th>
              <th className={TH}>Scheduled</th>
              <th className={TH}>Started</th>
              <th className={TH}>Ended</th>
              <th className={TH}>Status</th>
              <th className={`${TH} text-right`}>Portfolios</th>
              <th className={`${TH} text-right`}>Retries</th>
              <th className={TH}>Error</th>
            </tr>
          </thead>
          <tbody>
            {rows.length ? (
              rows.map((r) => (
                <tr key={r.key} className={`${ROW} ${r.status === "missed" ? "bg-rose-50/70" : ""}`} data-missed={r.status === "missed" ? "1" : undefined}>
                  <td className={`${TD} whitespace-nowrap`}>{JOB_LABEL[r.job]}</td>
                  <td className={`${TD} whitespace-nowrap`}>{ARM_LABEL[r.arm]}</td>
                  <td className={TD}>
                    <When iso={r.scheduledFor} />
                  </td>
                  <td className={TD}>
                    <When iso={r.startedAt} empty="" />
                  </td>
                  <td className={TD}>
                    <When iso={r.finishedAt} empty="" />
                    {r.startedAt && r.finishedAt ? <span className="ml-1.5 text-fs-11 text-quiet">{duration(r.startedAt, r.finishedAt)}</span> : null}
                  </td>
                  <td className={TD}>
                    <RunBadge status={r.status} />
                  </td>
                  <td className={`${TD} ${NUM}`}>
                    {r.portfoliosProcessed ?? 0} / {r.portfoliosExpected}
                  </td>
                  <td className={`${TD} ${NUM}`}>{r.retries ?? ""}</td>
                  <td className={`${TD} max-w-[360px] text-fs-11.5 text-quiet`}>{r.error ?? ""}</td>
                </tr>
              ))
            ) : (
              <Empty cols={9} text="No runs match." />
            )}
          </tbody>
        </table>
      </div>
    </Section>
  );
}
