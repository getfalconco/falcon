"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, Download, FileJson, RotateCcw, Save, Upload } from "lucide-react";
import {
  changes,
  draftProblems,
  duoMasterOn,
  normalizeDuoConfig,
  setPath,
  type DuoAdminResponse,
  type DuoConfig,
  type DuoHistoryItem,
  type DuoProblem,
} from "@/lib/admin/duo/shared";
import { BlurOverlay } from "../../app/_components/shell/BlurOverlay";
import { CardHeader, Dropdown } from "../../app/_components/shell/ui";
import { SECTION_PREFIX } from "./duo/fields";
import { ago, ChangeList, HistorySection } from "./duo/History";
import { OverviewSection } from "./duo/Overview";
import { AgentsSection, PromptsSection } from "./duo/Prompts";
import { CandidatesSection, CopySection, ExecutionSection, InputsSection, LimitsSection, ScheduleSection, SizingSection, StyleSection, SwitchesSection } from "./duo/Sections";
import { DARK_BUTTON, EditorContext, FOCUS, HAIR, HEADER_BUTTON, INPUT, MONO, Pill, ProblemList, type Editor, type SectionId } from "./duo/ui";

const SECTIONS: { id: SectionId; label: string }[] = [
  { id: "overview", label: "Overview" },
  { id: "switches", label: "Switches" },
  { id: "agents", label: "Agents" },
  { id: "prompts", label: "Prompts" },
  { id: "schedule", label: "Schedule" },
  { id: "inputs", label: "Inputs" },
  { id: "limits", label: "Limits" },
  { id: "sizing", label: "Sizing" },
  { id: "style", label: "Style" },
  { id: "candidates", label: "Candidates" },
  { id: "execution", label: "Execution" },
  { id: "copy", label: "Copy" },
  { id: "history", label: "History" },
];
const isSection = (s: string): s is SectionId => SECTIONS.some((x) => x.id === s);

type Load = { status: "loading" } | { status: "error"; error: string } | { status: "ready"; data: DuoAdminResponse };

type Confirm = { title: string; body: string; action: string; danger?: boolean; run: () => Promise<void> | void };

async function getDuo(): Promise<{ ok: true; data: DuoAdminResponse } | { ok: false; error: string }> {
  try {
    const res = await fetch("/api/admin/duo", { cache: "no-store" });
    const body = (await res.json()) as DuoAdminResponse & { error?: string; preview?: DuoAdminResponse };
    if (res.ok) return { ok: true, data: body };
    if (res.status === 503 && body.preview && typeof body.preview === "object") return { ok: true, data: body.preview };
    return { ok: false, error: body.error ?? `HTTP ${res.status}` };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Applies the leaves `mine` changed from `base` onto `onto` (keeps someone else's save where I did not touch it). */
function rebase(base: DuoConfig, mine: DuoConfig, onto: DuoConfig): DuoConfig {
  return changes(base, mine).reduce((acc, c) => setPath(acc, c.path, c.to), onto);
}

function Modal({ open, onClose, label, children, width = 560 }: { open: boolean; onClose: () => void; label: string; children: React.ReactNode; width?: number }) {
  return (
    <BlurOverlay open={open} onClose={onClose} label={label}>
      <div className="max-h-[calc(100dvh-48px)] overflow-y-auto rounded-xl border border-line/10 bg-surface shadow-xl" style={{ width: `min(${width}px, calc(100vw - 32px))` }}>
        {children}
      </div>
    </BlurOverlay>
  );
}

/**
 * The admin's Falcon Duo page: every editable part of the Twin's working
 * mechanism (packages/engine/src/office/duo-config.ts), a live overview,
 * and the version history. Edits stay in a draft until Save; the save is
 * refused when someone else saved in between (the draft can be rebased).
 */
export function AdminDuo() {
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [draft, setDraft] = useState<DuoConfig | null>(null);
  const [section, setSection] = useState<SectionId>("overview");
  const [saveOpen, setSaveOpen] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState<{ text: string; problems?: DuoProblem[] } | null>(null);
  const [conflict, setConflict] = useState<number | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState("");
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const pendingAnchor = useRef<string | null>(null);

  const data = load.status === "ready" ? load.data : null;
  const saved = data?.config ?? null;
  const readOnly = !!data?.preview;

  const refresh = useCallback(async (o: { keepDraft?: boolean } = {}) => {
    const r = await getDuo();
    if (!r.ok) {
      setLoad((prev) => (prev.status === "ready" ? prev : { status: "error", error: r.error }));
      if (!o.keepDraft) setToast(`Could not load: ${r.error}`);
      return null;
    }
    setLoad({ status: "ready", data: r.data });
    if (!o.keepDraft) setDraft(r.data.config);
    return r.data;
  }, []);

  useEffect(() => {
    void refresh();
    const fromHash = window.location.hash.slice(1);
    if (isSection(fromHash)) setSection(fromHash);
  }, [refresh]);

  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), 4000);
    return () => window.clearTimeout(id);
  }, [toast]);

  const changed = useMemo(() => (saved && draft ? changes(saved, draft) : []), [saved, draft]);
  const problems = useMemo(() => (draft ? draftProblems(draft) : []), [draft]);
  const errors = problems.filter((p) => p.level === "error");
  const dirty = changed.length > 0;

  // Warn before leaving with unsaved changes.
  useEffect(() => {
    if (!dirty) return;
    const h = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [dirty]);

  const go = useCallback((id: SectionId, anchor?: string) => {
    setSection(id);
    pendingAnchor.current = anchor ?? null;
    history.replaceState(null, "", `#${id}`);
    if (!anchor) scroller.current?.scrollTo({ top: 0 });
  }, []);
  useEffect(() => {
    const a = pendingAnchor.current;
    if (!a) return;
    pendingAnchor.current = null;
    requestAnimationFrame(() => document.getElementById(a)?.scrollIntoView({ block: "start", behavior: "smooth" }));
  }, [section]);

  const set = useCallback((path: string, value: unknown) => setDraft((d) => (d ? setPath(d, path, value) : d)), []);

  const save = async () => {
    if (!data || !draft) return;
    setBusy(true);
    setSaveError(null);
    try {
      const res = await fetch("/api/admin/duo", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ config: draft, baseVersion: data.version, note: note.trim() || null }) });
      const body = (await res.json()) as { version?: number; config?: DuoConfig; error?: string; problems?: DuoProblem[] };
      if (res.status === 409) {
        setSaveOpen(false);
        setConflict(body.version ?? null);
      } else if (!res.ok) {
        setSaveError({ text: body.error ?? `HTTP ${res.status}`, problems: body.problems });
      } else {
        setSaveOpen(false);
        setNote("");
        await refresh();
        setToast(`Saved as version ${body.version}.`);
      }
    } catch (e) {
      setSaveError({ text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };

  const reloadAfterConflict = async (keep: boolean) => {
    if (!saved || !draft) return;
    const mine = draft;
    const base = saved;
    const fresh = await refresh({ keepDraft: true });
    if (!fresh) return;
    setDraft(keep ? rebase(base, mine, fresh.config) : fresh.config);
    setConflict(null);
    setToast(keep ? `Reloaded version ${fresh.version}; your edits are on top of it. Review and save again.` : `Reloaded version ${fresh.version}.`);
  };

  const revert = (h: DuoHistoryItem) =>
    setConfirm({
      title: `Revert to version ${h.version}?`,
      body: `Saves version ${h.version}'s settings as a new version with the note "Revert to v${h.version}". The running engine picks it up within a minute.${dirty ? " Your unsaved draft is replaced." : ""}`,
      action: `Revert to v${h.version}`,
      run: async () => {
        if (!data) return;
        const res = await fetch("/api/admin/duo/revert", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ version: h.version, baseVersion: data.version }) });
        const body = (await res.json()) as { version?: number; error?: string };
        if (res.status === 409) setConflict(body.version ?? null);
        else if (!res.ok) setToast(body.error ?? `HTTP ${res.status}`);
        else {
          await refresh();
          setToast(`Reverted: saved as version ${body.version}.`);
        }
      },
    });

  const exportJson = () => {
    if (!draft || !data) return;
    const blob = new Blob([JSON.stringify(draft, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `falcon-duo-settings-v${data.version}${dirty ? "-draft" : ""}.json`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const importParsed = useMemo(() => {
    if (!importText.trim()) return null;
    try {
      const raw = JSON.parse(importText) as unknown;
      const n = normalizeDuoConfig(raw, { strict: true });
      return { ok: true as const, config: n.config, problems: n.problems };
    } catch (e) {
      return { ok: false as const, error: e instanceof Error ? e.message : String(e) };
    }
  }, [importText]);

  const onMenu = (id: string) => {
    if (id === "export") exportJson();
    if (id === "import") {
      setImportText("");
      setImportOpen(true);
    }
    if (id === "reset" && data)
      setConfirm({
        title: "Reset everything to the defaults?",
        body: "Puts every field of the draft back to the code's defaults. Nothing is saved until you press Save.",
        action: "Reset the draft",
        danger: true,
        run: () => setDraft(data.defaults),
      });
  };

  if (load.status !== "ready" || !data || !draft || !saved) {
    return (
      <div role="region" aria-label="Falcon Duo" className="falcon-shadcn flex min-h-0 flex-1 flex-col">
        <CardHeader title="Falcon Duo" />
        <div className="px-5 py-6 text-fs-13 text-quiet">
          {load.status === "error" ? (
            <>
              <div className="font-medium text-fore">Could not load the Falcon Duo settings.</div>
              <div className="mt-1">{load.error}</div>
              {/DATABASE_URL/.test(load.error) ? <div className="mt-1">This server has no database. Set DATABASE_URL (see apps/web/.env.local) and reload.</div> : null}
            </>
          ) : (
            "Loading..."
          )}
        </div>
      </div>
    );
  }

  const editor: Editor = { data, draft, saved, defaults: data.defaults, problems, readOnly, set, go };
  const draftOn = duoMasterOn(draft, data.envTwinOn);
  const reason =
    data.config.switches.master === "env" ? `OFFICE_TWIN is ${data.envTwinOn ? "on" : "off"} and the master switch follows it` : `the master switch overrides OFFICE_TWIN (${data.envTwinOn ? "on" : "off"})`;
  const countFor = (id: SectionId) => {
    const pre = SECTION_PREFIX[id];
    if (!pre) return { edits: 0, errs: 0, warns: 0 };
    const hit = (p: string) => pre.some((x) => p.startsWith(x));
    return { edits: changed.filter((c) => hit(c.path)).length, errs: errors.filter((p) => hit(p.path)).length, warns: problems.filter((p) => p.level === "warning" && hit(p.path)).length };
  };

  return (
    <EditorContext.Provider value={editor}>
      <div role="region" aria-label="Falcon Duo" className="falcon-shadcn flex min-h-0 flex-1 flex-col">
        <CardHeader
          title="Falcon Duo"
          rule={false}
          actions={
            <div className="flex items-center gap-2">
              <Dropdown
                label="Settings file"
                width={240}
                align="right"
                groups={[
                  {
                    items: [
                      { id: "export", label: "Export JSON", description: dirty ? "The draft, with your edits" : "The saved settings" },
                      ...(readOnly ? [] : [{ id: "import", label: "Import JSON", description: "Paste settings into the draft" }]),
                      ...(readOnly ? [] : [{ id: "reset", label: "Reset all to defaults", description: "Draft only, until saved" }]),
                    ],
                  },
                ]}
                onSelect={onMenu}
                button={({ props }) => (
                  <button {...props} className={HEADER_BUTTON}>
                    <FileJson width={15} height={15} strokeWidth={1.75} aria-hidden className="text-quiet" />
                    Settings file
                    <ChevronDown width={14} height={14} strokeWidth={1.75} aria-hidden className="text-faint" />
                  </button>
                )}
              />
              <button type="button" className={HEADER_BUTTON} disabled={!dirty || readOnly} onClick={() => setDraft(saved)}>
                <RotateCcw width={14} height={14} strokeWidth={1.75} aria-hidden className="text-quiet" />
                Discard
              </button>
              <button
                type="button"
                className={DARK_BUTTON}
                disabled={!dirty || readOnly || errors.length > 0}
                title={errors.length ? "Fix the errors first" : undefined}
                onClick={() => {
                  setSaveError(null);
                  setSaveOpen(true);
                }}
              >
                <Save width={14} height={14} strokeWidth={1.75} aria-hidden />
                {dirty ? `Save ${changed.length} ${changed.length === 1 ? "change" : "changes"}` : "Save"}
              </button>
            </div>
          }
        />
        <div className="flex flex-wrap items-center gap-2 px-5 pb-3">
          <Pill tone="muted" title={data.updatedAt ?? undefined}>
            {data.version ? `v${data.version}, saved by ${data.updatedBy ?? "unknown"} ${ago(data.updatedAt)}` : "v0, running on the defaults"}
          </Pill>
          <Pill tone={data.effectiveOn ? "green" : "red"}>{data.effectiveOn ? "Duo is on" : "Duo is off"}</Pill>
          <span className="text-fs-12 text-quiet">Because {reason}.</span>
          {draftOn !== data.effectiveOn ? <Pill tone="warm">After this save: {draftOn ? "on" : "off"}</Pill> : null}
          {!data.envSchedulesOn ? <span className="text-fs-12 text-faint">OFFICE_SCHEDULES is off, so builds and reviews are not queued by the schedule.</span> : null}
          {errors.length ? <Pill tone="red">{errors.length === 1 ? "1 error" : `${errors.length} errors`}</Pill> : null}
          {data.problems.length ? <Pill tone="warm" title={data.problems.map((p) => `${p.path} ${p.message}`).join("\n")}>{`Stored value had ${data.problems.length} ${data.problems.length === 1 ? "problem" : "problems"}`}</Pill> : null}
        </div>
        {readOnly ? (
          <div className="mx-5 mb-3 rounded-lg bg-orange-50 px-3 py-2 text-fs-12.5 text-[#9a4a12]">
            Preview: this server has no database (DATABASE_URL is not set), so the page shows the defaults read only. Saving, history and live numbers need the database.
          </div>
        ) : null}
        {conflict !== null ? (
          <div className="mx-5 mb-3 flex flex-wrap items-center gap-3 rounded-lg bg-rose-50 px-3 py-2 text-fs-12.5 text-[#9b2c1f]">
            <span>Someone else saved version {conflict} since you opened this page, so your save was refused.</span>
            <button type="button" className={`${HEADER_BUTTON} h-7 bg-white/70`} onClick={() => void reloadAfterConflict(true)}>
              Reload and keep my edits
            </button>
            <button type="button" className={`${HEADER_BUTTON} h-7 bg-white/70`} onClick={() => void reloadAfterConflict(false)}>
              Reload and discard my edits
            </button>
          </div>
        ) : null}
        <div className={`flex min-h-0 flex-1 border-t ${HAIR}`}>
          <nav aria-label="Sections" className={`w-[184px] shrink-0 overflow-y-auto border-r ${HAIR} py-2`}>
            {SECTIONS.map((s) => {
              const n = countFor(s.id);
              const on = s.id === section;
              return (
                <button
                  key={s.id}
                  type="button"
                  aria-current={on ? "page" : undefined}
                  onClick={() => go(s.id)}
                  className={`mx-2 flex h-8 w-[calc(100%-16px)] items-center justify-between gap-2 rounded-lg px-2.5 text-left text-fs-13 transition-colors ${FOCUS} ${on ? "bg-line/[0.06] font-medium text-fore" : "text-fore-2 hover:bg-line/[0.035]"}`}
                >
                  <span className="truncate">{s.label}</span>
                  <span className="flex items-center gap-1">
                    {n.errs ? <span className="h-1.5 w-1.5 rounded-full bg-[#c2412d]" title={`${n.errs} errors`} /> : n.warns ? <span className="h-1.5 w-1.5 rounded-full bg-[#d98a3a]" title={`${n.warns} warnings`} /> : null}
                    {n.edits ? <span className="rounded bg-sky-50 px-1 text-fs-11 tabular-nums text-[#2c6a94]">{n.edits}</span> : null}
                    {s.id === "history" && data.history.length ? <span className="text-fs-11 tabular-nums text-faint">{data.history.length}</span> : null}
                  </span>
                </button>
              );
            })}
          </nav>
          <div ref={scroller} className="min-w-0 flex-1 overflow-y-auto">
            {section === "overview" ? <OverviewSection /> : null}
            {section === "switches" ? <SwitchesSection /> : null}
            {section === "agents" ? <AgentsSection /> : null}
            {section === "prompts" ? <PromptsSection /> : null}
            {section === "schedule" ? <ScheduleSection /> : null}
            {section === "inputs" ? <InputsSection /> : null}
            {section === "limits" ? <LimitsSection /> : null}
            {section === "sizing" ? <SizingSection /> : null}
            {section === "style" ? <StyleSection /> : null}
            {section === "candidates" ? <CandidatesSection /> : null}
            {section === "execution" ? <ExecutionSection /> : null}
            {section === "copy" ? <CopySection /> : null}
            {section === "history" ? (
              <HistorySection
                onRevert={revert}
                onLoad={(c, v) => {
                  setDraft(c);
                  go("overview");
                  setToast(`Loaded version ${v} into the draft. Save to make it live.`);
                }}
              />
            ) : null}
          </div>
        </div>
      </div>

      <Modal open={saveOpen} onClose={() => !busy && setSaveOpen(false)} label="Save the Falcon Duo settings" width={680}>
        <div className={`border-b ${HAIR} px-5 py-4`}>
          <div className="text-fs-15 font-medium text-fore">
            Save {changed.length} {changed.length === 1 ? "change" : "changes"} as version {data.version + 1}
          </div>
          <p className="mt-0.5 text-fs-12.5 text-quiet">Engines read the settings again within a minute. The history keeps this version, and you can revert to any earlier one.</p>
        </div>
        <div className="flex flex-col gap-3 px-5 py-4">
          <label className="block">
            <span className="text-fs-12.5 text-quiet">Note (optional)</span>
            <input type="text" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} placeholder="What changed and why" className={`${INPUT} mt-1 w-full`} data-autofocus onKeyDown={(e) => e.key === "Enter" && !busy && void save()} />
          </label>
          <div className="max-h-[46vh] overflow-y-auto">
            <ChangeList list={changed} fromLabel={`v${data.version}`} toLabel="Draft" />
          </div>
          {problems.length ? <ProblemList problems={problems} /> : null}
          {saveError ? (
            <div className="text-fs-12.5 text-[#c2412d]">
              {saveError.text}
              {saveError.problems ? <ProblemList problems={saveError.problems} /> : null}
            </div>
          ) : null}
          <div className="flex justify-end gap-2 pt-1">
            <button type="button" className={HEADER_BUTTON} onClick={() => setSaveOpen(false)} disabled={busy}>
              Cancel
            </button>
            <button type="button" className={DARK_BUTTON} onClick={() => void save()} disabled={busy || errors.length > 0}>
              <Save width={14} height={14} strokeWidth={1.75} aria-hidden />
              {busy ? "Saving..." : `Save version ${data.version + 1}`}
            </button>
          </div>
        </div>
      </Modal>

      <Modal open={importOpen} onClose={() => setImportOpen(false)} label="Import settings" width={720}>
        <div className={`border-b ${HAIR} px-5 py-4`}>
          <div className="text-fs-15 font-medium text-fore">Import JSON</div>
          <p className="mt-0.5 text-fs-12.5 text-quiet">Paste settings exported from this page. Missing fields take the defaults and unknown keys are dropped. The draft changes; nothing is saved until you press Save.</p>
        </div>
        <div className="flex flex-col gap-3 px-5 py-4">
          <textarea
            value={importText}
            onChange={(e) => setImportText(e.target.value)}
            rows={14}
            spellCheck={false}
            placeholder='{ "switches": { ... }, "agents": { ... } }'
            className="w-full rounded-lg border border-line/[0.12] bg-surface px-3 py-2 text-fs-12 leading-[1.55] text-fore outline-none focus:border-line/[0.3]"
            style={{ fontFamily: MONO }}
            data-autofocus
          />
          <label className={`${HEADER_BUTTON} w-fit cursor-pointer`}>
            <Upload width={14} height={14} strokeWidth={1.75} aria-hidden className="text-quiet" />
            Choose a file
            <input type="file" accept="application/json,.json" className="sr-only" onChange={(e) => void e.target.files?.[0]?.text().then(setImportText)} />
          </label>
          {importParsed && !importParsed.ok ? <div className="text-fs-12.5 text-[#c2412d]">Not valid JSON: {importParsed.error}</div> : null}
          {importParsed && importParsed.ok ? (
            <div className="text-fs-12.5 text-quiet">
              {changes(draft, importParsed.config).length} fields differ from the draft.
              <ProblemList problems={importParsed.problems} />
            </div>
          ) : null}
          <div className="flex justify-end gap-2">
            <button type="button" className={HEADER_BUTTON} onClick={() => setImportOpen(false)}>
              Cancel
            </button>
            <button
              type="button"
              className={DARK_BUTTON}
              disabled={!importParsed || !importParsed.ok || importParsed.problems.some((p) => p.level === "error")}
              onClick={() => {
                if (importParsed?.ok) setDraft(importParsed.config);
                setImportOpen(false);
                setToast("Imported into the draft. Review and save.");
              }}
            >
              <Download width={14} height={14} strokeWidth={1.75} aria-hidden />
              Use in draft
            </button>
          </div>
        </div>
      </Modal>

      <Modal open={confirm !== null} onClose={() => !busy && setConfirm(null)} label={confirm?.title ?? "Confirm"} width={460}>
        <div className="px-5 py-4">
          <div className="text-fs-15 font-medium text-fore">{confirm?.title}</div>
          <p className="mt-1.5 text-fs-13 leading-relaxed text-fore-2">{confirm?.body}</p>
          <div className="mt-4 flex justify-end gap-2">
            <button type="button" className={HEADER_BUTTON} onClick={() => setConfirm(null)} disabled={busy}>
              Cancel
            </button>
            <button
              type="button"
              data-autofocus
              className={confirm?.danger ? `${DARK_BUTTON} bg-[#c2412d]` : DARK_BUTTON}
              disabled={busy}
              onClick={async () => {
                if (!confirm) return;
                setBusy(true);
                try {
                  await confirm.run();
                } finally {
                  setBusy(false);
                  setConfirm(null);
                }
              }}
            >
              {busy ? "Working..." : confirm?.action}
            </button>
          </div>
        </div>
      </Modal>

      {toast ? (
        <div role="status" className="fixed bottom-5 left-1/2 z-50 -translate-x-1/2 rounded-lg bg-fore px-3.5 py-2 text-fs-12.5 text-surface shadow-lg">
          {toast}
        </div>
      ) : null}
    </EditorContext.Provider>
  );
}
