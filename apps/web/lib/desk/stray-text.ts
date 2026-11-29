/**
 * Control text the model now and then leaks into a reply's visible text (once, the whole reply to "Bugün ayın kaçı?"
 * was "antml:reasoning_effort: 5"). Effort goes only through `output_config.effort`; nothing of the kind is in the
 * prompt, so this is a model-side leak, and the chat drops it before it reaches the member.
 *
 * The reply streams in small deltas, so a marker can be split across two of them: the filter holds back a tail that
 * could be the start of one (at most 17 characters, until the next delta or the block's end). From a marker to the end
 * of its line everything is dropped (an optional "<" or "</" before it too).
 */
export const STRAY_TEXT = /antml:|reasoning_effort/;
const MARKER = /(?:<\/?)?(?:antml:|reasoning_effort)/;
const WHOLE = ["antml:", "reasoning_effort"].flatMap((m) => [m, `<${m}`, `</${m}`]);
const LONGEST = Math.max(...WHOLE.map((m) => m.length));

/** Length of the longest tail of `s` that is a proper start of a marker (so it must wait for more text). */
function partialTail(s: string): number {
  for (let k = Math.min(s.length, LONGEST - 1); k > 0; k--) {
    const tail = s.slice(s.length - k);
    if (WHOLE.some((m) => m.length > k && m.startsWith(tail))) return k;
  }
  return 0;
}

export class StrayTextFilter {
  private held = "";
  private dropping = false;
  private emitted = false;
  /** Whitespace still to skip after a leak that opened the reply. */
  private trim = false;
  /** Whether anything was dropped. */
  dropped = false;

  /** The part of `text` (with what was held before it) safe to show now. */
  push(text: string): string {
    let s = this.held + text;
    this.held = "";
    let out = "";
    while (s) {
      if (this.dropping) {
        const nl = s.indexOf("\n");
        if (nl < 0) break;
        this.dropping = false;
        s = s.slice(nl + 1);
        // A leak that opened the reply leaves no blank lines in front of the answer.
        this.trim = !this.emitted && !out;
        continue;
      }
      if (this.trim) {
        s = s.replace(/^\s+/, "");
        if (!s) break;
        this.trim = false;
      }
      const m = MARKER.exec(s);
      if (m) {
        out += s.slice(0, m.index);
        this.dropped = true;
        this.dropping = true;
        s = s.slice(m.index + m[0].length);
        continue;
      }
      const k = partialTail(s);
      out += s.slice(0, s.length - k);
      this.held = s.slice(s.length - k);
      break;
    }
    if (out) this.emitted = true;
    return out;
  }

  /** At the end of a text block: what was held back (never part of a marker, or it would have been dropped). */
  flush(): string {
    const rest = this.dropping ? "" : this.held;
    this.held = "";
    this.dropping = false;
    if (rest) this.emitted = true;
    return rest;
  }
}

/** The whole text with every leaked line dropped (what the streaming filter shows, in one call). */
export function dropStrayText(text: string): string {
  const f = new StrayTextFilter();
  return f.push(text) + f.flush();
}
