import { isPreview, requireKestrelAdmin } from "@/lib/kestrel/access";
import { ACTION_MESSAGE, MAX_TEXT, type ActionCode } from "@/lib/kestrel/actions-core";
import { DEVIATION_LABEL, NOTE_TYPES } from "@/lib/kestrel/config";
import { kestrelSource } from "@/lib/kestrel/source";
import { addDeviationNote } from "../actions";
import { BUTTON, Empty, Flash, INPUT, ROW, Section, TABLE, TABLE_WRAP, TD, TH, THEAD_ROW, When } from "../_components/ui";

export const metadata = { title: "Kestrel deviation log | Admin | Falcon" };

type Props = { searchParams?: Record<string, string | string[] | undefined> };

/** The append-only deviation log, newest first, and the form to add a note. */
export default async function KestrelDeviationsPage({ searchParams }: Props) {
  await requireKestrelAdmin();
  const preview = isPreview(searchParams);
  const src = await kestrelSource();
  const rows = [...(await src.deviations())].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  const done = typeof searchParams?.done === "string" && searchParams.done in ACTION_MESSAGE ? (searchParams.done as ActionCode) : null;
  return (
    <>
      {done ? <Flash ok={done === "noted"} text={ACTION_MESSAGE[done]} /> : null}
      <Section title="Add a note" right="Entries cannot be edited or deleted, by anyone">
        <form action={addDeviationNote} className="flex flex-col gap-2 rounded-lg border border-line/[0.1] px-4 py-3 text-fs-12">
          {preview ? <input type="hidden" name="preview" value="1" /> : null}
          <label className="flex w-fit flex-col gap-0.5 text-quiet">
            Type
            <select name="type" required defaultValue="other" className={INPUT} disabled={preview}>
              {NOTE_TYPES.map((t) => (
                <option key={t} value={t}>
                  {DEVIATION_LABEL[t]}
                </option>
              ))}
            </select>
          </label>
          <label htmlFor="kestrel-note" className="text-quiet">
            Description (required)
          </label>
          <textarea id="kestrel-note" name="description" required maxLength={MAX_TEXT} rows={3} className={`${INPUT} h-auto py-1.5`} disabled={preview} />
          <div className="flex items-center gap-3">
            <button type="submit" className={BUTTON} disabled={preview}>
              Add to the log
            </button>
            <span className="text-fs-11.5 text-quiet">{preview ? "Preview mode is read only." : "Pause entries are written by pause and resume on the Overview."}</span>
          </div>
        </form>
      </Section>

      <Section title="Deviation log" right={`${rows.length} entries, newest first`}>
        <div className={TABLE_WRAP}>
          <table className={TABLE}>
            <thead>
              <tr className={THEAD_ROW}>
                <th className={TH}>Time</th>
                <th className={TH}>Type</th>
                <th className={TH}>Description</th>
                <th className={TH}>Author</th>
              </tr>
            </thead>
            <tbody>
              {rows.length ? (
                rows.map((d) => (
                  <tr key={d.id} className={ROW}>
                    <td className={TD}>
                      <When iso={d.at} />
                    </td>
                    <td className={`${TD} whitespace-nowrap`}>{DEVIATION_LABEL[d.type] ?? d.type}</td>
                    <td className={`${TD} max-w-[560px] whitespace-pre-wrap`}>{d.description}</td>
                    <td className={`${TD} text-quiet`} title={d.authorId ?? undefined}>
                      {d.authorEmail ?? "job"}
                    </td>
                  </tr>
                ))
              ) : (
                <Empty cols={4} text="No deviations recorded." />
              )}
            </tbody>
          </table>
        </div>
      </Section>
    </>
  );
}
