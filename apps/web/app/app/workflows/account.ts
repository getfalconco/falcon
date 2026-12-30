/**
 * The virtual money of one workflow, or of several together (together.ts), day by day. The rules are those of the demo
 * portfolio in engine.ts: whole shares, at most 20 positions, one view on a stock, shorts up to half of the value, positions that grew too large cut back,
 * costs and borrow fees. A test runs both on the same trades and compares every position and the final value.
 *
 * It is not the engine itself because that takes one object per price and one size per company for good. Real companies
 * change their size, there are three million prices, and a loss limit or a "close" has to end a position while it runs.
 *
 * What it adds: no trades in shares under a dollar or with too few dollars traded, costs by those dollars, and an end for
 * positions in companies that left the market.
 *
 * Several workflows in one account, each with a number, the one turned on first with the lowest:
 * - A stock belongs to the workflow that opened a position in it until that position ends. Whatever another one wants
 *   there meanwhile is skipped, also when it is the opposite: "the view on this stock changed" is one source changing its
 *   mind, and no workflow closes what another one opened. So a stock is never long and short at once, and a position
 *   only ever ends by the rules of its own workflow.
 * - When several want a stock at the same open, the one turned on first gets it. The next one gets it only if the first
 *   could not trade. Between different stocks the moment of the event decides, as in one workflow.
 * - A trade by hand has a number of its own as well, and the same rules. It was not turned on, so at one stock too the
 *   moments decide: when it was decided against when the event became known.
 */
import { RULES } from "../engine";
import { fullDate } from "../portfolio";
import { COSTS, TOO_CHEAP, TOO_THIN } from "./limits";
import type { TradeBox } from "./model";
import { closeOf, comparable, hasLeft, known, leftWith, openOf, printedOpen, sharesSince, typicalOf, type Pack } from "./pack";

export type Position = {
  company: number;
  side: 1 | -1;
  box: TradeBox;
  /** The shares it was opened with, and those left. */
  bought: number;
  shares: number;
  entry: number;
  opened: number;
  /** Null while it is open. */
  closed: number | null;
  /** The last known close, or once it is closed the price it was closed at. */
  last: number;
  /** The amount it was opened with, and everything paid for it so far. */
  invested: number;
  costs: number;
  fees: number;
  /** After costs and fees, those of the closing itself only once it is closed. */
  profit: number;
  /** The number of its workflow in an account of several, else 0. */
  by: number;
  /** The open it ends at before its time, and why. Infinity while nothing ends it. */
  due: number;
  why: string;
  /** Why it closed. */
  note: string;
  /** Its prices can no longer be compared, or its company left and nobody knows with what. What came of it is not known, and `profit` means nothing. */
  lost: boolean;
};
/** The open at which it should end: sooner when something ends it, and at the next one when there was no opening price. */
export const endsAt = ({ opened, box, due }: Position, end: number) => Math.max(end, Math.min(due, opened + box.days));
type Open = Position & {
  rate: number;
  /** Paid and not yet part of a result. */
  entryCost: number;
  owed: number;
  realized: number;
  trim: boolean;
  viewChanged: boolean;
};

/** The one rule that stopped a buy or short, for whoever adds them up: every one that was not carried out has exactly one. */
export type StopCode = "price" | "cheap" | "history" | "thin" | "held" | "places" | "share" | "shorts" | "cash" | "same-event" | "later-signal" | "off" | "first-day";
type Stop = { code: StopCode; note: string };

/** A buy or short that reaches an open. `skipped` and `code` say why nothing came of it, `position` is what did. */
export type Ask = { company: number; at: number; box: TradeBox; /** One event may ask for several trades. */ event: unknown; /** The number of its workflow, in an account of several. */ by?: number; /** Somebody decided it, and no workflow. */ hand?: true; skipped?: string; code?: StopCode; position?: Position };

/** Why a position ended with its company. */
function howItLeft(pack: Pack, company: number) {
  const { why, value, day } = pack.ended![company]!;
  const said = { cash: "It was bought for cash", stock: "It was bought for shares of another company", bankrupt: "It went bankrupt", delisted: "It was delisted", other: "Its shares stopped trading" }[why];
  const at = value !== null ? `$${value.toLocaleString("en-US", { maximumFractionDigits: 2 })} a share` : leftWith(pack, company) !== null ? "its last close" : null;
  return `${said}, last traded on ${fullDate(pack.days[day])}${at ? `. Counted at ${at}` : ""}`;
}

/** How far the price went for a position by this close, in percent and before costs: rounded to what single-precision prices can tell, so that exactly a limit counts. */
export const gainAt = ({ side, entry }: Pick<Position, "side" | "entry">, close: number) => Math.round(side * (close / entry - 1) * 1e6) / 1e4;

const by = (ask: Ask) => ask.by ?? 0;
const share = (part: number) => `${Math.round(part * 1000) / 10}%`;

/**
 * Why a stock cannot be traded at this open, whoever asks, or null when it can. Also asked for the last day that is
 * known, when somebody is about to decide on a trade: by then nobody knows its open.
 */
export function cannotTrade(pack: Pack, company: number, day: number): Stop | null {
  if (!known(openOf(pack, company, day))) return { code: "price", note: "No opening price that day" };
  if (printedOpen(pack, company, day) < TOO_CHEAP) return { code: "cheap", note: `A share cost less than $${TOO_CHEAP}` };
  const dollars = typicalOf(pack, company, day - 1);
  if (Number.isNaN(dollars)) return { code: "history", note: "Not enough history to know how much is traded in it" };
  if (dollars < TOO_THIN) return { code: "thin", note: `Less than $${TOO_THIN / 1e6} million a day traded in it` };
  return null;
}

/** Who trades first: by the moments, but at one stock never before a workflow that was turned on earlier. */
function inTurn(asks: Ask[]): Ask[] {
  const sorted = asks.sort((a, b) => a.at - b.at);
  const places = new Map<Ask, number>();
  const last = new Map<number, number>();
  for (const [i, ask] of [...sorted.entries()].sort(([, a], [, b]) => by(a) - by(b))) {
    const place = ask.hand ? i : Math.max(i, last.get(ask.company) ?? 0);
    if (!ask.hand) last.set(ask.company, place);
    places.set(ask, place);
  }
  return sorted.sort((a, b) => places.get(a)! - places.get(b)! || by(a) - by(b));
}

export class Account {
  private cash = RULES.startCash;
  private readonly open = new Map<number, Open>();
  private peak = RULES.startCash;
  value = RULES.startCash;
  maxDrawdown = 0;
  readonly positions: Position[] = [];

  /**
   * `size`: a new position as a share of the value, or null for the one of each trade's own box. `asPrinted`: in whole
   * shares of the day they are bought on, so that a split later on changes nothing about a trade. Without it they are
   * whole shares of the last day.
   */
  constructor(
    private readonly pack: Pack,
    private readonly size: number | null,
    private readonly asPrinted = false,
  ) {}

  /** The shares of a position of full size at this open, and what a single one counts as. */
  private sharesFor(company: number, day: number, value: number, box: TradeBox) {
    const size = this.sizeOf(box);
    if (!this.asPrinted) return { one: 1, shares: Math.floor((size * value) / openOf(this.pack, company, day)) };
    const one = sharesSince(this.pack, company, day);
    return { one, shares: one * Math.floor((size * value) / printedOpen(this.pack, company, day)) };
  }
  private sizeOf(box: TradeBox) {
    return this.size ?? box.size / 100;
  }

  /** The position this workflow has in this stock right now. Between two opens nothing changes. */
  held(company: number, by = 0): Position | undefined {
    const h = this.open.get(company);
    return h?.by === by ? h : undefined;
  }

  /** The number of the workflow whose position this stock is in right now. */
  ownerOf(company: number): number | undefined {
    return this.open.get(company)?.by;
  }

  /** Whether this workflow has any position. */
  holds(by: number) {
    for (const h of this.open.values()) if (h.by === by) return true;
    return false;
  }

  /** What the value is made of: it is `cash` + `longs` - `shorts`. The cash includes what the shorts brought in. */
  parts() {
    const sum = (side: 1 | -1) => [...this.open.values()].reduce((all, h) => (h.side === side ? all + h.shares * h.last : all), 0);
    return { cash: this.cash, longs: sum(1), shorts: sum(-1) };
  }

  /** Ends a position at this open. Returns why it already ends there, or null. */
  end(company: number, day: number, why: string): string | null {
    const h = this.open.get(company)!;
    if (h.due <= day) return h.why.startsWith("Closed after") ? "Another event was already closing it" : "It was already due to close";
    if (day >= h.opened + h.box.days) return "It was already due to close";
    h.due = day;
    h.why = why;
    return null;
  }

  private priceNow(h: Open, day: number) {
    const open = openOf(this.pack, h.company, day);
    return known(open) ? open : h.last;
  }
  private valueNow(day: number) {
    let value = this.cash;
    for (const h of this.open.values()) value += h.side * h.shares * this.priceNow(h, day);
    return value;
  }

  /** Sells or buys back shares, and books the result with its part of what the position has cost so far. */
  private reduce(h: Open, shares: number, price: number) {
    const amount = shares * price;
    const cost = amount * h.rate;
    const part = shares / h.shares;
    this.cash += h.side * amount - cost;
    h.realized += h.side * shares * (price - h.entry) - cost - part * (h.entryCost + h.owed);
    h.entryCost -= part * h.entryCost;
    h.owed -= part * h.owed;
    h.shares -= shares;
    h.costs += cost;
  }

  private leave(h: Open, day: number, price: number, note: string) {
    this.reduce(h, h.shares, price);
    Object.assign(h, { closed: day, last: price, profit: h.realized, note });
    this.open.delete(h.company);
  }

  /** One open: first exits, then trims, then new positions, in the order they were asked for. */
  trade(day: number, asks: Ask[]) {
    const { pack } = this;
    // Of several of one workflow on one stock only the last view counts, and it has the place of that last one.
    const views = new Map<number, Ask[]>();
    const key = (company: number, by: number) => by * pack.tickers.length + company;
    const sameAs = (ask: Ask) => key(ask.company, by(ask));
    for (const ask of asks) {
      const same = views.get(sameAs(ask));
      if (same) same.push(ask);
      else views.set(sameAs(ask), [ask]);
    }
    const latest = new Map(asks.filter((ask) => views.get(sameAs(ask))!.at(-1) === ask).map((ask) => [sameAs(ask), ask]));
    const stop = (ask: Ask, { code, note }: Stop) => Object.assign(ask, { code, skipped: note });
    for (const same of views.values())
      for (const ask of same.slice(0, -1))
        stop(ask, same.some((a) => a !== ask && a.event === ask.event) ? { code: "same-event", note: "Another action took the same event" } : { code: "later-signal", note: "A later signal on the same stock came before the open" });

    for (const h of [...this.open.values()]) {
      if (hasLeft(pack, h.company, day)) {
        const value = leftWith(pack, h.company);
        // Nobody sold anything, so this end costs nothing.
        h.rate = 0;
        this.leave(h, day, value ?? h.last, howItLeft(pack, h.company));
        h.lost = value === null;
        continue;
      }
      if (!comparable(pack, h.company, day - 1, day)) {
        // Out at what it was last worth, so that the portfolio does not jump.
        this.leave(h, day, h.last, `A split that is missing in the data changed its price on ${fullDate(pack.days[day])}`);
        h.lost = true;
        continue;
      }
      const view = latest.get(key(h.company, h.by));
      if (view && (view.box.do === "buy" ? 1 : -1) !== h.side) h.viewChanged = true;
      const ended = day >= h.opened + h.box.days;
      const open = openOf(pack, h.company, day);
      // Without an opening price it stays, and is tried again at every following open.
      if (!(ended || h.due <= day || h.viewChanged) || !known(open)) continue;
      this.leave(h, day, open, h.viewChanged ? "The view on this stock changed" : h.due <= day ? h.why : `Its horizon of ${h.box.days} trading days ended`);
    }

    for (const h of this.open.values()) {
      const open = openOf(pack, h.company, day);
      if (!h.trim || !known(open)) continue;
      const { one, shares } = this.sharesFor(h.company, day, this.valueNow(day), h.box);
      const cut = h.shares - Math.max(one, shares);
      if (cut > 0) this.reduce(h, cut, open);
    }

    for (const ask of inTurn([...latest.values()])) {
      const result = this.enter(day, ask);
      if ("code" in result) stop(ask, result);
      else ask.position = result;
    }
  }

  /** Opens a position, or says why not. */
  private enter(day: number, { company, box, by = 0 }: Ask): Position | Stop {
    const { pack } = this;
    const never = cannotTrade(pack, company, day);
    if (never) return never;
    const [open, dollars] = [openOf(pack, company, day), typicalOf(pack, company, day - 1)];
    const held = this.open.get(company);
    if (held) return { code: "held", note: `Already ${held.side === 1 ? "long" : "short"} this stock` };
    if (this.open.size >= RULES.maxPositions) return { code: "places", note: `No room: ${RULES.maxPositions} positions are already open` };
    const value = this.valueNow(day);
    const { one, shares } = this.sharesFor(company, day, value, box);
    const amount = shares * open;
    const rate = COSTS.find((c) => dollars >= c.from)!.share / 2;
    const cost = amount * rate;
    if (shares < one) return { code: "share", note: `One share costs more than ${share(this.sizeOf(box))} of the portfolio` };
    const side = box.do === "buy" ? 1 : -1;
    // What a short brought in, or what buying it back would cost if that is more, is never spent.
    let [free, shorts] = [this.cash, 0];
    for (const h of this.open.values()) {
      if (h.side === 1) continue;
      const price = this.priceNow(h, day);
      shorts += h.shares * price;
      free -= h.shares * Math.max(h.entry, price);
    }
    if (side === -1 && shorts + amount > RULES.maxShortShare * value) return { code: "shorts", note: `No room: shorts would pass ${share(RULES.maxShortShare)} of the portfolio` };
    if ((side === 1 ? amount : 0) + cost > free) return { code: "cash", note: "No room: not enough cash" };
    this.cash -= side * amount + cost;
    const position: Open = {
      ...{ company, side, box, bought: shares, shares, entry: open, opened: day, closed: null, last: open, invested: amount, costs: cost, fees: 0, profit: -cost, by, due: Infinity, why: "", note: "", lost: false },
      ...{ rate, entryCost: cost, owed: 0, realized: 0, trim: false, viewChanged: false },
    };
    this.open.set(company, position);
    this.positions.push(position);
    return position;
  }

  /** One close: borrow fees, the value, and what has to be cut or ended at the next open. */
  settle(day: number) {
    for (const h of this.open.values()) {
      const close = closeOf(this.pack, h.company, day);
      if (known(close)) h.last = close;
      if (h.side === -1) {
        const fee = (h.shares * h.last * RULES.borrowFee) / RULES.tradingDaysPerYear;
        this.cash -= fee;
        h.owed += fee;
        h.fees += fee;
      }
      h.profit = h.realized + h.side * h.shares * (h.last - h.entry) - h.entryCost - h.owed;
      if (known(close) && h.due === Infinity && day < h.opened + h.box.days) this.check(h, day, close);
    }
    let value = this.cash;
    for (const h of this.open.values()) value += h.side * h.shares * h.last;
    this.value = value;
    this.peak = Math.max(this.peak, value);
    this.maxDrawdown = Math.max(this.maxDrawdown, 1 - value / this.peak);
    for (const h of this.open.values()) h.trim = h.shares * h.last > RULES.trimAbove * value;
  }

  /** Whether this close reaches the loss limit or the profit target. */
  private check(h: Open, day: number, close: number) {
    const { lossLimit, profitTarget } = h.box;
    const gain = gainAt(h, close);
    const reached = lossLimit !== null && gain <= -lossLimit ? `loss limit of ${lossLimit}%` : profitTarget !== undefined && gain >= profitTarget ? `profit target of ${profitTarget}%` : null;
    if (!reached) return;
    h.due = day + 1;
    h.why = `Reached its ${reached} on ${fullDate(this.pack.days[day])}`;
  }
}

/**
 * One trade by itself, in an account that has nothing else: the same rules, without asking if there is room for it. In
 * whole shares of its day, so that a split later on does not decide if it was made. Null when it could not be made.
 */
export function alone(pack: Pack, company: number, day: number, box: TradeBox): Position | null {
  if (cannotTrade(pack, company, day)) return null;
  const account = new Account(pack, null, true);
  const ask: Ask = { company, at: 0, box, event: null };
  account.trade(day, [ask]);
  const { position } = ask;
  if (!position) return null;
  account.settle(day);
  for (let d = day + 1; d < pack.days.length && position.closed === null; d++) {
    account.trade(d, []);
    account.settle(d);
  }
  return position;
}
