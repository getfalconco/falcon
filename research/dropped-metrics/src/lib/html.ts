/** EX-99 HTML to table rows and sentences. Pure. */
import { decodeEntities } from "../../../../packages/collectors/src/shared/edgar.ts";

export type Row = { kind: "row"; table: number; section: string; label: string; cells: string[]; nums: number[]; dollar: boolean };
/** `head`: the column titles of a table, which may name a metric too. */
export type Text = { kind: "text"; bullet: boolean; text: string; head?: boolean };
export type Block = Row | Text;
export type Parsed = { blocks: Block[]; tables: { labels: string[] }[]; chars: number; images: number };

const strip = (h: string) =>
  decodeEntities(h.replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ").replace(/<sup[^>]*>[\s\S]*?<\/sup>/gi, " ").replace(/<br\s*\/?>/gi, " ").replace(/<[^>]+>/g, "")).replace(/[\u00a0\u2000-\u200b\u202f\ufeff]/g, " ").replace(/[\u2018\u2019\u00b4]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[\u2010-\u2015\u2212]/g, "-").replace(/\s+/g, " ").trim();

const NUM = /^\(?[-+]?\s*[$€£]?\s*\(?[-+]?\s*(\d{1,3}(?:,\d{3})+|\d+)?(\.\d+)?\s*\)?\s*(%|x|bps|bp|pts?|k|m|mm|b|bn|million|billion|thousand)?\s*\)?\s*(\(\w\)|\*+)?$/i;
/** A cell's number, or null when the cell is not one. "(3.2)%" is -3.2. */
export function cellNumber(s: string): number | null {
  const t = s.trim();
  if (!t || !/\d/.test(t) || !NUM.test(t)) return null;
  const m = /(\d{1,3}(?:,\d{3})+|\d+)?(\.\d+)?/.exec(t.replace(/^[^\d.]*/, ""));
  const v = Number(((m?.[1] ?? "0") + (m?.[2] ?? "")).replace(/,/g, ""));
  if (!Number.isFinite(v)) return null;
  return /^\s*[$€£]?\s*[(-]/.test(t) ? -v : v;
}
const BULLET = /^([•·●▪■◦‣∙o–—\-*§Øü]|\u2022|\uf0b7|&#8226;)$/;
const BULLET_START = /^([•·●▪■◦‣∙§Ø\uf0b7]|[-–—*o]\s)\s*/;

function sentences(t: string): string[] {
  return t.split(/(?<=[.;!?])\s+(?=[A-Z"(•])/).map((s) => s.trim()).filter(Boolean);
}

export function parseHtml(html: string): Parsed {
  const blocks: Block[] = [];
  const tables: { labels: string[] }[] = [];
  let chars = 0;
  const images = (html.match(/<img\b/gi) ?? []).length;
  const addText = (raw: string, bulletHint: boolean) => {
    const t = strip(raw);
    if (!t) return;
    chars += t.length;
    const bullet = bulletHint || BULLET_START.test(t);
    for (const s of sentences(t.replace(BULLET_START, ""))) blocks.push({ kind: "text", bullet, text: s });
  };
  const addPlain = (h: string) => {
    if (/<pre\b/i.test(h) || !/<(p|div|li|td|h\d|font|span)\b/i.test(h)) {
      // Plain text exhibit: rows are lines whose columns are split by two or more spaces.
      const body = decodeEntities(h.replace(/<[^>]+>/g, ""));
      let para = "";
      let section = "";
      tables.push({ labels: [] });
      for (const line of [...body.split(/\r?\n/), ""]) {
        const cells = line.trim().split(/\s{2,}|\s(?=\$)/).filter(Boolean);
        const nums = cells.slice(1).map((c) => cellNumber(c.replace(/^\$\s*/, ""))).filter((n) => n !== null) as number[];
        if (cells.length >= 2 && nums.length && /[a-z]/i.test(cells[0]!)) {
          const label = strip(cells[0]!.replace(/\.{2,}.*$/, ""));
          chars += line.length;
          tables.at(-1)!.labels.push(label);
          blocks.push({ kind: "row", table: tables.length - 1, section, label, cells: cells.slice(1), nums, dollar: /\$/.test(line) });
          para = "";
        } else if (!line.trim()) {
          if (para) addText(para, false);
          if (para && para.length < 90) section = strip(para);
          para = "";
        } else para += ` ${line.trim()}`;
      }
      return;
    }
    // A list item is a bullet, and so is the text after a block that holds only a bullet sign.
    let hint = false;
    for (const p of h.split(/(<\/?(?:p|div|li|h\d|ul|ol|tr|td|table)\b[^>]*>)/i)) {
      if (/^<\/?(?:p|div|li|h\d|ul|ol|tr|td|table)\b/i.test(p)) { if (/^<li\b/i.test(p)) hint = true; else if (/^<\/(li|ul|ol)/i.test(p)) hint = false; continue; }
      const t = strip(p);
      if (!t) continue;
      if (BULLET.test(t)) { hint = true; continue; }
      addText(p, hint);
      hint = false;
    }
  };
  const addTable = (h: string) => {
    const id = tables.length;
    const labels: string[] = [];
    tables.push({ labels });
    let section = "";
    for (const tr of h.split(/<tr\b[^>]*>/i).slice(1)) {
      const cells = tr.split(/<t[dh]\b[^>]*>/i).slice(1).map((c) => strip(c.replace(/<\/tr>[\s\S]*$/i, ""))).filter(Boolean);
      if (!cells.length) continue;
      chars += cells.join(" ").length;
      if (cells.length >= 2 && BULLET.test(cells[0]!) ) { addText(cells.slice(1).join(" "), true); continue; }
      const at = cells.findIndex((c) => /[a-z]{2}/i.test(c) && cellNumber(c) === null);
      if (at < 0) continue;
      const label = cells[at]!;
      const rest = cells.slice(at + 1);
      const nums: number[] = [];
      for (let i = 0; i < rest.length; i++) {
        const v = cellNumber(rest[i]!);
        if (v !== null) nums.push(v);
      }
      if (label.length > 220) { addText(cells.slice(at).join(" "), false); continue; }
      if (!nums.length) {
        if (rest.length === 0) {
          if (/\d/.test(label) && label.length > 60) addText(label, false);
          else if (!/^\(?(unaudited|in (thousands|millions)|dollars)/i.test(label)) section = label;
        }
        if (rest.length) blocks.push({ kind: "text", bullet: false, head: true, text: cells.join(" | ") });
        labels.push(label);
        continue;
      }
      labels.push(label);
      blocks.push({ kind: "row", table: id, section, label, cells: rest, nums, dollar: rest.some((c) => /[$€£]/.test(c)) });
    }
  };
  // Outermost tables only; everything between them is text.
  const re = /<(\/?)table\b[^>]*>/gi;
  let depth = 0, start = 0, last = 0;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    if (!m[1]) {
      if (depth++ === 0) { addPlain2(html.slice(last, m.index)); start = m.index; }
    } else if (depth > 0 && --depth === 0) { addTable(html.slice(start, m.index)); last = re.lastIndex; }
  }
  if (depth > 0) addTable(html.slice(start));
  else addPlain2(html.slice(last));
  function addPlain2(h: string) { if (h.trim()) addPlain(h); }
  return { blocks, tables, chars, images };
}
