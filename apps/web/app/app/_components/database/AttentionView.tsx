"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent } from "react";
import { ArrowLeft, ArrowRight, ExternalLink, RotateCw, Search, X } from "lucide-react";
import { Button } from "@/components/ui/table-20-utils/button";
import { CAP, HIGH, WINDOWS, daySummary, formatMultiple, formatReaders, fromTenths, type AttentionResponse, type AttentionSubject, type AttentionWindow } from "@/lib/attention/math";
import { useDatabaseHost } from "./host";
import { MONO } from "../parts";
import { CardHeader } from "../shell/ui";

/**
 * Database > Attention: what people read on English Wikipedia, day by day,
 * for the S&P 500 and a curated list of private companies, themes, assets,
 * macro and geopolitical topics (GET /api/attention, lib/attention).
 *
 * One ridge per subject: readers that day as a multiple of the subject's
 * median over the 90 days before, capped at 8x. Drawn on one canvas that
 * repaints only the rows in view, so ~600 rows by 400 days scroll smoothly.
 * The cursor (click the chart, or Left and Right) picks the day the right
 * panel summarises; Up and Down pick a subject; "/" finds one; P jumps to its
 * peak; Esc clears. Clicking a company's name opens its ticker tab.
 */

type Sort = "order" | "group" | "day" | "peak";
const SORTS: { id: Sort; label: string }[] = [
  { id: "order", label: "Order" },
  { id: "group", label: "Group" },
  { id: "day", label: "That day" },
  { id: "peak", label: "When it peaked" },
];

/** Group colours, [light, dark]: the reference categorical hues first, then further steps. The group's name always shows beside them. */
const GROUP_COLOR: Record<string, [string, string]> = {
  tech: ["#257de0", "#338ced"],
  semis: ["#6a4ce2", "#9887ef"],
  finance: ["#008a17", "#0aac23"],
  health: ["#e0699c", "#e24d8b"],
  energy: ["#d99500", "#d28e05"],
  consumer: ["#f47230", "#e76624"],
  industry: ["#00a884", "#00a888"],
  private: ["#7c5a3a", "#b08a64"],
  themes: ["#ec4647", "#eb6263"],
  crypto: ["#0a9cbf", "#31b9db"],
  assets: ["#7d8200", "#b3b829"],
  macro: ["#2a4a9c", "#7b93d6"],
  geopolitics: ["#b03a7a", "#d46aa6"],
  portfolio: ["#5b4bdb", "#8f84ee"],
};

const ROW_H = 28;
const LABEL_W = 172;
const RIGHT_W = 64;
/** Room above the first row for its ridge. */
const TOP_PAD = 36;
/** Pixels a multiple of CAP rises above its row's baseline (ridges overlap the rows above). */
const AMP = ROW_H * 1.9;
const SETTINGS_KEY = "falcon.database.attention.v1";

type Row = { kind: "head"; id: string; label: string; count: number } | { kind: "subject"; s: AttentionSubject };
type Theme = { dark: boolean; surface: string; fore: string; quiet: string; line: string; iris: string; font: string; mono: string };

const DAY_MS = 86_400_000;
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
const dayIndex = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);
const WEEKDAY = new Intl.DateTimeFormat("en-GB", { weekday: "long", timeZone: "UTC" });
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const at = (day: string) => new Date(`${day}T12:00:00Z`);
/** "2025-11-28" -> "28 Nov 2025". */
const longDay = (day: string) => `${Number(day.slice(8, 10))} ${MONTHS[Number(day.slice(5, 7)) - 1]} ${day.slice(0, 4)}`;

function colorOf(group: string, dark: boolean): string {
  const c = GROUP_COLOR[group] ?? ["#767676", "#a3a3a3"];
  return dark ? c[1] : c[0];
}

function readTheme(): Theme {
  const cs = getComputedStyle(document.documentElement);
  const v = (name: string, fallback: string) => {
    const raw = cs.getPropertyValue(name).trim();
    return raw ? `rgb(${raw.split(/\s+/).join(",")})` : fallback;
  };
  const dark = document.documentElement.classList.contains("dark");
  return {
    dark,
    surface: v("--f-surface", dark ? "rgb(20,20,20)" : "rgb(255,255,255)"),
    fore: v("--f-fore", dark ? "rgb(237,237,237)" : "rgb(29,27,27)"),
    quiet: v("--f-quiet", "rgb(118,118,118)"),
    line: v("--f-line", dark ? "rgb(220,220,220)" : "rgb(0,0,0)"),
    iris: v("--f-iris", "rgb(91,75,219)"),
    font: getComputedStyle(document.body).fontFamily || "system-ui, sans-serif",
    // Canvas fonts cannot read CSS variables: resolve the mono family here.
    mono: `${getComputedStyle(document.body).getPropertyValue("--font-geist-mono").trim() || "ui-monospace, SFMono-Regular, Menlo"}, monospace`,
  };
}

const withAlpha = (rgb: string, a: number) => rgb.replace(/^rgb\(/, "rgba(").replace(/\)$/, `,${a})`);
const hexAlpha = (hex: string, a: number) => {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
};

function readSettings(): { window: AttentionWindow; sort: Sort } {
  try {
    const s = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}") as { window?: number; sort?: string };
    return {
      window: (WINDOWS as readonly number[]).includes(Number(s.window)) ? (Number(s.window) as AttentionWindow) : 90,
      sort: SORTS.some((o) => o.id === s.sort) ? (s.sort as Sort) : "order",
    };
  } catch {
    return { window: 90, sort: "order" };
  }
}

function writeSettings(s: { window: AttentionWindow; sort: Sort }) {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
  } catch {
    // Storage blocked: the choice lasts for this visit.
  }
}

const isTyping = (el: Element | null) => !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || (el as HTMLElement).isContentEditable);

export function AttentionView() {
  const { openTicker, portfolioSet } = useDatabaseHost();
  const [settings, setSettings] = useState(() => (typeof window === "undefined" ? { window: 90 as AttentionWindow, sort: "order" as Sort } : readSettings()));
  const [data, setData] = useState<AttentionResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [chip, setChip] = useState<string>("all");
  const [query, setQuery] = useState("");
  const [day, setDay] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [hover, setHover] = useState<{ row: number; idx: number; x: number; y: number } | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const request = useRef(0);

  const win = settings.window;
  const sort = settings.sort;
  const update = (patch: Partial<typeof settings>) =>
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      writeSettings(next);
      return next;
    });

  const load = useCallback(async () => {
    const req = ++request.current;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/attention?window=${win}`);
      const body = (await res.json().catch(() => null)) as (AttentionResponse & { error?: string }) | null;
      if (!res.ok || !body?.subjects) throw new Error(body?.error ?? `Could not load readership (HTTP ${res.status})`);
      if (req !== request.current) return;
      setData(body);
    } catch (e) {
      if (req === request.current) setError(e instanceof Error ? e.message : "Could not load readership");
    } finally {
      if (req === request.current) setLoading(false);
    }
  }, [win]);

  useEffect(() => {
    void load();
  }, [load]);

  const days = data?.days ?? 0;
  const start = data?.start ?? "";
  const idx = useMemo(() => {
    if (!data || !days) return 0;
    if (!day) return days - 1;
    return Math.min(days - 1, Math.max(0, dayIndex(start, day)));
  }, [data, day, days, start]);
  const dayStr = data && days ? addDays(start, idx) : "";

  /* ------------------------------------------------------------ subjects */

  const inPortfolio = useCallback((s: AttentionSubject) => !!s.ticker && portfolioSet.has(s.ticker), [portfolioSet]);
  const portfolioCount = useMemo(() => (data ? data.subjects.filter(inPortfolio).length : 0), [data, inPortfolio]);
  useEffect(() => {
    if (chip === "portfolio" && !portfolioCount) setChip("all");
  }, [chip, portfolioCount]);

  /** The chip's subjects: what the counts and the day summary cover. */
  const chipSubjects = useMemo(() => {
    if (!data) return [];
    if (chip === "all") return data.subjects;
    if (chip === "portfolio") return data.subjects.filter(inPortfolio);
    return data.subjects.filter((s) => s.group === chip);
  }, [chip, data, inPortfolio]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return chipSubjects;
    return chipSubjects.filter((s) => s.label.toLowerCase().includes(q) || s.title.replace(/_/g, " ").toLowerCase().includes(q) || (s.ticker ?? "").toLowerCase() === q);
  }, [chipSubjects, query]);

  const groupLabel = useMemo(() => new Map((data?.groups ?? []).map((g) => [g.id, g.label])), [data]);
  const groupOrder = useMemo(() => new Map((data?.groups ?? []).map((g, i) => [g.id, i])), [data]);

  const rows = useMemo<Row[]>(() => {
    const list = [...shown];
    const byTotal = (a: AttentionSubject, b: AttentionSubject) => b.total - a.total;
    if (sort === "order") list.sort(byTotal);
    else if (sort === "day") list.sort((a, b) => (b.m[idx] ?? -1) - (a.m[idx] ?? -1) || byTotal(a, b));
    else if (sort === "peak") list.sort((a, b) => b.peak - a.peak || (b.m[b.peak] ?? -1) - (a.m[a.peak] ?? -1) || byTotal(a, b));
    else {
      list.sort((a, b) => (groupOrder.get(a.group) ?? 99) - (groupOrder.get(b.group) ?? 99) || byTotal(a, b));
      const out: Row[] = [];
      let last = "";
      for (const s of list) {
        if (s.group !== last) {
          last = s.group;
          out.push({ kind: "head", id: s.group, label: groupLabel.get(s.group) ?? s.group, count: list.filter((x) => x.group === s.group).length });
        }
        out.push({ kind: "subject", s });
      }
      return out;
    }
    return list.map((s) => ({ kind: "subject", s }));
  }, [groupLabel, groupOrder, idx, shown, sort]);

  const summary = useMemo(() => (data && days ? daySummary(chipSubjects, idx, dayStr) : null), [chipSubjects, data, dayStr, days, idx]);
  const selectedSubject = useMemo(() => (selected ? data?.subjects.find((s) => s.id === selected) ?? null : null), [data, selected]);

  /* ------------------------------------------------------------ canvas */

  const scrollRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [theme, setTheme] = useState<Theme | null>(null);
  const frame = useRef(0);
  const drawRef = useRef<() => void>(() => undefined);

  useEffect(() => {
    setTheme(readTheme());
    const mo = new MutationObserver(() => setTheme(readTheme()));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style"] });
    return () => mo.disconnect();
  }, []);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);

  const plot = useMemo(() => {
    const x0 = LABEL_W;
    const x1 = Math.max(x0 + 40, size.w - RIGHT_W);
    const step = days ? (x1 - x0) / days : 0;
    return { x0, x1, step, x: (i: number) => x0 + (i + 0.5) * step };
  }, [days, size.w]);

  drawRef.current = () => {
    const canvas = canvasRef.current;
    const scroller = scrollRef.current;
    if (!canvas || !scroller || !theme || !size.w || !size.h) return;
    const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(size.w * dpr) || canvas.height !== Math.round(size.h * dpr)) {
      canvas.width = Math.round(size.w * dpr);
      canvas.height = Math.round(size.h * dpr);
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size.w, size.h);
    if (!days) return;
    const top = scroller.scrollTop;
    const first = Math.max(0, Math.floor((top - TOP_PAD) / ROW_H) - 3);
    const last = Math.min(rows.length - 1, Math.ceil((top + size.h) / ROW_H));
    const { x0, x1, x } = plot;
    ctx.font = `12.5px ${theme.font}`;
    ctx.textBaseline = "middle";

    for (let r = first; r <= last; r++) {
      const row = rows[r]!;
      const y = TOP_PAD + r * ROW_H - top;
      const base = y + ROW_H - 5;
      if (row.kind === "head") {
        ctx.fillStyle = theme.surface;
        ctx.fillRect(0, y, size.w, ROW_H);
        ctx.fillStyle = colorOf(row.id, theme.dark);
        ctx.beginPath();
        ctx.arc(14, y + ROW_H / 2 + 2, 3.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = theme.quiet;
        ctx.font = `600 11px ${theme.font}`;
        ctx.fillText(`${row.label.toUpperCase()}  ${row.count}`, 24, y + ROW_H / 2 + 2);
        ctx.font = `12.5px ${theme.font}`;
        continue;
      }
      const s = row.s;
      const isSel = s.id === selected;
      const col = colorOf(s.group, theme.dark);
      if (isSel) {
        ctx.fillStyle = withAlpha(theme.line, theme.dark ? 0.08 : 0.05);
        ctx.fillRect(0, y, size.w, ROW_H);
      }
      // The ridge: an opaque fill hides the rows behind it, then the tint and the line.
      ctx.beginPath();
      ctx.moveTo(x(0), base);
      for (let i = 0; i < days; i++) {
        const m = s.m[i] ?? -1;
        ctx.lineTo(x(i), base - (m > 0 ? (Math.min(m, CAP * 10) / (CAP * 10)) * AMP : 0));
      }
      ctx.lineTo(x(days - 1), base);
      ctx.closePath();
      if (!isSel) {
        ctx.fillStyle = theme.surface;
        ctx.fill();
      }
      ctx.fillStyle = hexAlpha(col, isSel ? 0.3 : theme.dark ? 0.22 : 0.16);
      ctx.fill();
      ctx.beginPath();
      let pen = false;
      for (let i = 0; i < days; i++) {
        const m = s.m[i] ?? -1;
        if (m < 0) {
          pen = false;
          continue;
        }
        const yy = base - (Math.min(m, CAP * 10) / (CAP * 10)) * AMP;
        if (pen) ctx.lineTo(x(i), yy);
        else ctx.moveTo(x(i), yy);
        pen = true;
      }
      ctx.strokeStyle = col;
      ctx.lineWidth = isSel ? 1.75 : 1.1;
      ctx.stroke();

      // Name column and the day's multiple.
      ctx.fillStyle = theme.surface;
      ctx.fillRect(0, y, x0 - 4, ROW_H);
      ctx.fillRect(x1 + 2, y, size.w - x1 - 2, ROW_H);
      if (isSel) {
        ctx.fillStyle = withAlpha(theme.line, theme.dark ? 0.08 : 0.05);
        ctx.fillRect(0, y, x0 - 4, ROW_H);
        ctx.fillRect(x1 + 2, y, size.w - x1 - 2, ROW_H);
      }
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.arc(14, base - 6, 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = theme.fore;
      ctx.font = `${isSel ? "600 " : ""}12.5px ${theme.font}`;
      let name = s.label;
      const room = x0 - 34;
      if (ctx.measureText(name).width > room) {
        while (name.length > 1 && ctx.measureText(`${name}...`).width > room) name = name.slice(0, -1);
        name = `${name.trimEnd()}...`;
      }
      ctx.fillText(name, 24, base - 6);
      const m = fromTenths(s.m[idx]);
      if (m !== null) {
        ctx.textAlign = "right";
        ctx.font = `${m >= HIGH ? "600 " : ""}12px ${theme.mono}`;
        ctx.fillStyle = m >= HIGH ? theme.fore : theme.quiet;
        ctx.fillText(formatMultiple(m), size.w - 10, base - 6);
        ctx.textAlign = "left";
      }
      ctx.font = `12.5px ${theme.font}`;
    }

    // Hover column, then the cursor on top.
    if (hover) {
      ctx.strokeStyle = withAlpha(theme.line, theme.dark ? 0.25 : 0.18);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(Math.round(x(hover.idx)) + 0.5, 0);
      ctx.lineTo(Math.round(x(hover.idx)) + 0.5, size.h);
      ctx.stroke();
    }
    ctx.strokeStyle = theme.iris;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(Math.round(x(idx)) + 0.5, 0);
    ctx.lineTo(Math.round(x(idx)) + 0.5, size.h);
    ctx.stroke();
  };

  const redraw = useCallback(() => {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => drawRef.current());
  }, []);

  useEffect(() => {
    redraw();
  }, [redraw, rows, idx, selected, hover, theme, size, plot, days]);

  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  /* ------------------------------------------------------------ interaction */

  const rowAt = (e: ReactMouseEvent<HTMLDivElement>) => {
    const el = scrollRef.current!;
    const rect = el.getBoundingClientRect();
    const cx = e.clientX - rect.left;
    const cy = e.clientY - rect.top;
    const r = Math.floor((cy + el.scrollTop - TOP_PAD) / ROW_H);
    const i = Math.min(days - 1, Math.max(0, Math.floor((cx - plot.x0) / (plot.step || 1))));
    return { r, i, cx, cy };
  };

  const onMove = (e: ReactMouseEvent<HTMLDivElement>) => {
    if (!days) return;
    const { r, i, cx, cy } = rowAt(e);
    if (cx < plot.x0 || cx > plot.x1 || r < 0 || r >= rows.length) {
      if (hover) setHover(null);
      return;
    }
    if (!hover || hover.row !== r || hover.idx !== i) setHover({ row: r, idx: i, x: cx, y: cy });
  };

  const onClick = (e: ReactMouseEvent<HTMLDivElement>) => {
    if (!days) return;
    const { r, i, cx } = rowAt(e);
    const row = rows[r];
    if (!row) return;
    if (row.kind === "head") {
      setChip(row.id);
      return;
    }
    if (cx < plot.x0) {
      // The name: a company opens its ticker tab, a topic is selected.
      if (row.s.kind === "company" && row.s.ticker) openTicker(row.s.ticker);
      else setSelected(row.s.id);
      return;
    }
    setSelected(row.s.id);
    if (cx <= plot.x1) setDay(addDays(start, i));
  };

  const scrollToSubject = useCallback(
    (id: string) => {
      const el = scrollRef.current;
      const r = rows.findIndex((row) => row.kind === "subject" && row.s.id === id);
      if (!el || r < 0) return;
      const y = TOP_PAD + r * ROW_H;
      if (y < el.scrollTop + ROW_H) el.scrollTo({ top: Math.max(0, y - ROW_H * 2), behavior: "smooth" });
      else if (y + ROW_H > el.scrollTop + el.clientHeight - ROW_H) el.scrollTo({ top: y - el.clientHeight + ROW_H * 3, behavior: "smooth" });
    },
    [rows],
  );

  const goTo = useCallback((i: number) => data && days && setDay(addDays(start, Math.min(days - 1, Math.max(0, i)))), [data, days, start]);

  /** The selected subject's peak; with none, the day the most subjects stood at 1.5x or more. */
  const goPeak = useCallback(() => {
    if (!days) return;
    if (selectedSubject && selectedSubject.peak >= 0) return goTo(selectedSubject.peak);
    let best = -1;
    let bestN = -1;
    for (let i = 0; i < days; i++) {
      let n = 0;
      for (const s of chipSubjects) if ((s.m[i] ?? -1) >= HIGH * 10) n++;
      if (n >= bestN) {
        bestN = n;
        best = i;
      }
    }
    goTo(best);
  }, [chipSubjects, days, goTo, selectedSubject]);

  const moveSubject = useCallback(
    (dir: 1 | -1) => {
      const list = rows.filter((r): r is Extract<Row, { kind: "subject" }> => r.kind === "subject");
      if (!list.length) return;
      const at = selected ? list.findIndex((r) => r.s.id === selected) : -1;
      const next = list[at < 0 ? (dir > 0 ? 0 : list.length - 1) : Math.min(list.length - 1, Math.max(0, at + dir))]!;
      setSelected(next.s.id);
      scrollToSubject(next.s.id);
    },
    [rows, scrollToSubject, selected],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (isTyping(document.activeElement)) return;
      // Only while this view is on screen.
      if (!scrollRef.current?.offsetParent) return;
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        e.preventDefault();
        goTo(idx + (e.key === "ArrowLeft" ? -1 : 1) * (e.shiftKey ? 7 : 1));
      } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
        e.preventDefault();
        moveSubject(e.key === "ArrowUp" ? -1 : 1);
      } else if (e.key === "/") {
        e.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      } else if (e.key === "p" || e.key === "P") {
        e.preventDefault();
        goPeak();
      } else if (e.key === "Escape") {
        setSelected(null);
        setQuery("");
      } else if (e.key === "Enter" && selectedSubject?.ticker) {
        openTicker(selectedSubject.ticker);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [goPeak, goTo, idx, moveSubject, openTicker, selectedSubject]);

  const onSearchKey = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      setQuery("");
      (e.target as HTMLInputElement).blur();
    } else if (e.key === "Enter") {
      const first = rows.find((r) => r.kind === "subject");
      if (first && first.kind === "subject") {
        setSelected(first.s.id);
        (e.target as HTMLInputElement).blur();
      }
    }
  };

  /* ------------------------------------------------------------ axis */

  const ticks = useMemo(() => {
    if (!data || !days) return [];
    const out: { i: number; label: string }[] = [];
    for (let i = 0; i < days; i++) {
      const d = addDays(start, i);
      if (d.endsWith("-01")) {
        const month = MONTHS[Number(d.slice(5, 7)) - 1]!;
        // Not under the subject count at the left or the "that day" label at the right.
        if (plot.x(i) < 230 || plot.x(i) > plot.x1 - 20) continue;
        out.push({ i, label: d.slice(5, 7) === "01" ? `${month} ${d.slice(2, 4)}` : month });
      }
    }
    return out;
  }, [data, days, plot, start]);

  const hoverRow = hover ? rows[hover.row] : null;
  const hoverSubject = hoverRow?.kind === "subject" ? hoverRow.s : null;
  const overflow = TOP_PAD + rows.length * ROW_H > size.h;

  /* ------------------------------------------------------------ render */

  return (
    <>
      <CardHeader
        title="Attention"
        rule={false}
        actions={
          <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">
            <Segmented label="Sort" options={SORTS} value={sort} onChange={(v) => update({ sort: v })} />
            <Segmented
              label="Window"
              options={WINDOWS.map((w) => ({ id: w, label: `${w} days` }))}
              value={win}
              onChange={(v) => update({ window: v })}
            />
            <label className="relative flex h-8 items-center">
              <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-quiet" aria-hidden />
              <input
                ref={searchRef}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={onSearchKey}
                placeholder="Find a subject"
                aria-label="Find a subject"
                className="h-8 w-44 rounded-lg border border-line/[0.1] bg-surface pl-8 pr-7 text-fs-12.5 text-fore outline-none placeholder:text-faint-2 focus:border-line/25"
              />
              {query ? (
                <button type="button" onClick={() => setQuery("")} className="absolute right-1.5 rounded p-0.5 text-quiet hover:text-fore" aria-label="Clear search">
                  <X className="h-3.5 w-3.5" />
                </button>
              ) : (
                <kbd className="pointer-events-none absolute right-2 text-fs-11 text-faint" style={{ fontFamily: MONO }}>
                  /
                </kbd>
              )}
            </label>
          </div>
        }
      />

      <div className="flex shrink-0 flex-wrap gap-1.5 px-5 pb-3" role="radiogroup" aria-label="Group">
        <Chip id="all" label="All" count={data?.subjects.length ?? 0} on={chip === "all"} onClick={() => setChip("all")} dark={theme?.dark ?? false} />
        {portfolioCount ? <Chip id="portfolio" label="Portfolio" count={portfolioCount} on={chip === "portfolio"} onClick={() => setChip("portfolio")} dark={theme?.dark ?? false} /> : null}
        {(data?.groups ?? [])
          .filter((g) => g.count)
          .map((g) => (
            <Chip key={g.id} id={g.id} label={g.label} count={g.count} on={chip === g.id} onClick={() => setChip(chip === g.id ? "all" : g.id)} dark={theme?.dark ?? false} />
          ))}
      </div>

      <div className="flex min-h-0 flex-1 gap-4 px-4 pb-2">
        <div className="relative flex min-w-0 flex-1 flex-col overflow-hidden rounded-lg border border-line/[0.08]">
          <div className="relative min-h-0 flex-1">
            <div
              ref={scrollRef}
              className="absolute inset-0 overflow-y-auto overscroll-contain"
              onScroll={redraw}
              onMouseMove={onMove}
              onMouseLeave={() => setHover(null)}
              onClick={onClick}
              style={{ cursor: hover ? "crosshair" : "default" }}
              role="grid"
              aria-label="Readers per day by subject"
              aria-rowcount={rows.length}
            >
              <div style={{ height: TOP_PAD + rows.length * ROW_H + 8 }} />
            </div>
            <canvas ref={canvasRef} className="pointer-events-none absolute left-0 top-0" style={{ width: size.w, height: size.h }} aria-hidden />

            {hover && hoverSubject && days ? (
              <Tooltip x={hover.x} y={hover.y} w={size.w} s={hoverSubject} idx={hover.idx} day={addDays(start, hover.idx)} group={groupLabel.get(hoverSubject.group) ?? ""} />
            ) : null}

            {loading && !data ? <Overlay text="Loading readership" /> : null}
            {error && !data ? (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-fs-13 text-quiet">
                <span>{error}</span>
                <Button variant="outline" size="sm" onClick={() => void load()}>
                  <RotateCw aria-hidden />
                  Try again
                </Button>
              </div>
            ) : null}
            {data && !rows.length ? <Overlay text={query ? `Nothing matches "${query}"` : "No subjects in this group"} /> : null}
          </div>

          {/* The month axis and the cursor's date. */}
          <div className="relative h-7 shrink-0 border-t border-line/[0.08] text-fs-11 text-quiet" style={{ fontFamily: MONO }}>
            {ticks.filter((t) => Math.abs(plot.x(t.i) - plot.x(idx)) > 52).map((t) => (
              <span key={t.i} className="absolute top-1.5 -translate-x-1/2 whitespace-nowrap" style={{ left: plot.x(t.i) }}>
                {t.label}
              </span>
            ))}
            {dayStr ? (
              <span className="absolute top-1 -translate-x-1/2 whitespace-nowrap rounded bg-iris px-1.5 py-px text-[11px] font-medium text-white" style={{ left: Math.min(Math.max(plot.x(idx), plot.x0 + 40), plot.x1 - 40) }}>
                {longDay(dayStr)}
              </span>
            ) : null}
            <span className="absolute left-3 top-1.5 text-faint">
              {rows.filter((r) => r.kind === "subject").length.toLocaleString("en-US")} subjects{overflow ? ", scroll for more" : ""}
            </span>
            <span className="absolute right-3 top-1.5 text-faint">that day</span>
          </div>
        </div>

        <aside className="hidden w-[300px] shrink-0 flex-col overflow-y-auto lg:flex" aria-label="The selected day">
          {summary && dayStr ? (
            <DayPanel
              day={dayStr}
              summary={summary}
              dark={theme?.dark ?? false}
              groupLabel={groupLabel}
              selected={selectedSubject}
              idx={idx}
              start={start}
              canBack={idx > 0}
              canForward={idx < days - 1}
              onBack={() => goTo(idx - 1)}
              onForward={() => goTo(idx + 1)}
              onLatest={() => goTo(days - 1)}
              onPeak={goPeak}
              onPick={(id) => {
                setSelected(id);
                scrollToSubject(id);
              }}
              onOpen={openTicker}
              onClear={() => setSelected(null)}
            />
          ) : null}
        </aside>
      </div>

      <footer className="flex shrink-0 flex-wrap items-center justify-between gap-x-6 gap-y-1 px-5 pb-3 text-fs-11.5 text-quiet">
        <span>
          Source: Wikimedia pageviews, English Wikipedia, people only. Height: readers that day as a multiple of the subject&apos;s median over the 90 days before, capped at {CAP}x.
          {data?.notes.length ? <span className="text-faint"> {data.notes.join(". ")}.</span> : null}
        </span>
        <span className="flex flex-wrap gap-x-3 text-faint">
          <Key k="← →">travel in time</Key>
          <Key k="↑ ↓">subject</Key>
          <Key k="/">find</Key>
          <Key k="P">its peak</Key>
          <Key k="Esc">clear</Key>
        </span>
      </footer>
    </>
  );
}

/* ------------------------------------------------------------------ parts */

function Segmented<T extends string | number>({ label, options, value, onChange }: { label: string; options: { id: T; label: string }[]; value: T; onChange: (v: T) => void }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex shrink-0 items-center gap-0.5 rounded-lg bg-line/[0.05] p-0.5">
      {options.map((o) => {
        const on = o.id === value;
        return (
          <button
            key={String(o.id)}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onChange(o.id)}
            className={`h-7 whitespace-nowrap rounded-md px-2.5 text-fs-12.5 outline-none transition-colors focus-visible:ring-2 focus-visible:ring-line/20 ${
              on ? "bg-surface font-medium text-fore shadow-[0_1px_2px_rgba(0,0,0,0.06)]" : "text-quiet hover:text-fore"
            }`}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

function Chip({ id, label, count, on, onClick, dark }: { id: string; label: string; count: number; on: boolean; onClick: () => void; dark: boolean }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={on}
      onClick={onClick}
      className={`flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-fs-12 outline-none transition-colors focus-visible:ring-2 focus-visible:ring-line/20 ${
        on ? "border-line/25 bg-line/[0.06] text-fore" : "border-line/[0.08] text-quiet hover:text-fore"
      }`}
    >
      {id !== "all" ? <span className="h-2 w-2 rounded-full" style={{ background: colorOf(id, dark) }} aria-hidden /> : null}
      {label}
      <span className="tabular-nums text-faint" style={{ fontFamily: MONO }}>
        {count}
      </span>
    </button>
  );
}

function Key({ k, children }: { k: string; children: string }) {
  return (
    <span>
      <kbd className="rounded border border-line/[0.1] px-1 text-[10.5px] text-quiet" style={{ fontFamily: MONO }}>
        {k}
      </kbd>{" "}
      {children}
    </span>
  );
}

function Overlay({ text }: { text: string }) {
  return <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-fs-13 text-quiet">{text}</div>;
}

function Tooltip({ x, y, w, s, idx, day, group }: { x: number; y: number; w: number; s: AttentionSubject; idx: number; day: string; group: string }) {
  const m = fromTenths(s.m[idx]);
  const v = s.v[idx] ?? -1;
  const left = x + 14 + 220 > w ? x - 14 - 220 : x + 14;
  const style: CSSProperties = { left, top: Math.max(4, y - 10), width: 220 };
  return (
    <div className="pointer-events-none absolute z-10 rounded-lg border border-line/[0.1] bg-surface/95 px-3 py-2 text-fs-12 shadow-md backdrop-blur" style={style} role="status">
      <div className="truncate font-medium text-fore">
        {s.label}
        {s.ticker ? <span className="ml-1.5 text-quiet" style={{ fontFamily: MONO }}>{s.ticker}</span> : null}
      </div>
      <div className="text-quiet">
        {WEEKDAY.format(at(day))} {longDay(day)} · {group}
      </div>
      <div className="mt-1 flex justify-between tabular-nums" style={{ fontFamily: MONO }}>
        <span>{v >= 0 ? `${v.toLocaleString("en-US")} readers` : "No data"}</span>
        <span className="text-fore">{m !== null ? formatMultiple(m) : ""}</span>
      </div>
    </div>
  );
}

function DayPanel(props: {
  day: string;
  summary: NonNullable<ReturnType<typeof daySummary>>;
  dark: boolean;
  groupLabel: Map<string, string>;
  selected: AttentionSubject | null;
  idx: number;
  start: string;
  canBack: boolean;
  canForward: boolean;
  onBack: () => void;
  onForward: () => void;
  onLatest: () => void;
  onPeak: () => void;
  onPick: (id: string) => void;
  onOpen: (ticker: string) => void;
  onClear: () => void;
}) {
  const { day, summary, dark, groupLabel, selected, idx, start } = props;
  const sm = selected ? fromTenths(selected.m[idx]) : null;
  const sv = selected ? selected.v[idx] ?? -1 : -1;
  return (
    <div className="flex flex-col gap-4 pb-2">
      <div>
        <div className="text-fs-12.5 text-quiet">{WEEKDAY.format(at(day))}</div>
        <div className="text-fs-26 font-medium leading-tight text-fore">{longDay(day)}</div>
      </div>
      <p className="text-fs-13 leading-fs-20 text-fore-3">{summary.text}</p>
      <div className="grid grid-cols-4 gap-1.5">
        <Button variant="outline" size="sm" onClick={props.onBack} disabled={!props.canBack} className="h-8 px-2">
          <ArrowLeft aria-hidden />
          Before
        </Button>
        <Button variant="outline" size="sm" onClick={props.onForward} disabled={!props.canForward} className="h-8 px-2">
          After
          <ArrowRight aria-hidden />
        </Button>
        <Button variant="outline" size="sm" onClick={props.onLatest} disabled={!props.canForward} className="h-8 px-2">
          Latest
        </Button>
        <Button variant="outline" size="sm" onClick={props.onPeak} className="h-8 px-2" title={selected ? `${selected.label} at its peak (P)` : "The day the most subjects stood out (P)"}>
          Peak
        </Button>
      </div>

      {selected ? (
        <div className="rounded-lg border border-line/[0.08] p-3 text-fs-12.5">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="truncate text-fs-14 font-medium text-fore">{selected.label}</div>
              <div className="flex items-center gap-1.5 text-quiet">
                <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: colorOf(selected.group, dark) }} aria-hidden />
                <span className="truncate">{[groupLabel.get(selected.group), selected.sector].filter(Boolean).join(" · ")}</span>
              </div>
            </div>
            <button type="button" onClick={props.onClear} className="rounded p-0.5 text-quiet hover:text-fore" aria-label="Clear selection">
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <dl className="mt-2 space-y-0.5 tabular-nums">
            <div className="flex justify-between">
              <dt className="text-quiet">That day</dt>
              <dd className="text-fore" style={{ fontFamily: MONO }}>
                {sv >= 0 ? `${sv.toLocaleString("en-US")} readers` : "No data"}
                {sm !== null ? `, ${formatMultiple(sm)}` : ""}
              </dd>
            </div>
            {selected.peak >= 0 ? (
              <div className="flex justify-between">
                <dt className="text-quiet">Peak</dt>
                <dd className="text-fore" style={{ fontFamily: MONO }}>
                  {longDay(addDays(start, selected.peak))}, {formatMultiple(fromTenths(selected.m[selected.peak]))}
                </dd>
              </div>
            ) : null}
          </dl>
          <div className="mt-2.5 flex gap-1.5">
            {selected.ticker ? (
              <Button variant="outline" size="sm" className="h-7" onClick={() => props.onOpen(selected.ticker!)}>
                Open {selected.ticker}
              </Button>
            ) : null}
            <Button variant="ghost" size="sm" className="h-7" asChild>
              <a href={`https://en.wikipedia.org/wiki/${encodeURIComponent(selected.title)}`} target="_blank" rel="noopener noreferrer">
                Wikipedia
                <ExternalLink aria-hidden />
              </a>
            </Button>
          </div>
        </div>
      ) : null}

      <div>
        <h2 className="mb-1.5 text-fs-11 uppercase tracking-[0.14em] text-quiet" style={{ fontFamily: MONO }}>
          Most above normal that day
        </h2>
        <ol className="flex flex-col">
          {summary.top.map((r, i) => (
            <li key={r.id}>
              <button type="button" onClick={() => props.onPick(r.id)} className="group w-full rounded-md px-1 py-1.5 text-left outline-none hover:bg-line/[0.04] focus-visible:bg-line/[0.06]">
                <span className="flex items-baseline gap-2 text-fs-12.5">
                  <span className="w-4 shrink-0 text-right tabular-nums text-faint" style={{ fontFamily: MONO }}>
                    {i + 1}
                  </span>
                  <span className={`min-w-0 flex-1 truncate ${selected?.id === r.id ? "font-medium text-fore" : "text-fore-2"}`}>{r.label}</span>
                  <span className="tabular-nums text-quiet" style={{ fontFamily: MONO }}>
                    {formatReaders(r.readers)}
                  </span>
                  <span className="w-10 text-right tabular-nums text-fore" style={{ fontFamily: MONO }}>
                    {formatMultiple(r.multiple)}
                  </span>
                </span>
                <span className="ml-6 mt-1 block h-[3px] rounded-full bg-line/[0.05]">
                  <span className="block h-full rounded-full" style={{ width: `${Math.max(3, (Math.min(r.multiple, CAP) / CAP) * 100)}%`, background: colorOf(r.group, dark) }} />
                </span>
              </button>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}
