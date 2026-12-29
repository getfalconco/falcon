/**
 * What the Portfolio page says about its own numbers: the sentences beside the value, "Look at these first", and where
 * the profit came from. Fixed templates and fixed rules, no model. They only say what is so: none may tell anybody to
 * buy, sell or do something, and none says what a price does next. What is not worth saying is not said.
 */
import { longDate, money, percent } from "./portfolio";

/** Less than this many dollars is noise: a new position always starts with its costs. */
export const WORTH = 50;

/** A sentence in pieces: an amount has the color of its sign, and the words beside it say the same. */
export type Sentence = { text: string; tone?: "gain" | "loss" }[];

const WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
const word = (n: number) => WORDS[n] ?? n.toLocaleString("en-US");
const dollars = (n: number) => money(Math.abs(n), { decimals: 0 });
const amount = (n: number): Sentence[number] => ({ text: dollars(n), tone: n < 0 ? "loss" : "gain" });
const sum = (list: { profit: number }[]) => list.reduce((all, x) => all + x.profit, 0);
const names = (list: { name: string }[]) => list.map((x) => x.name).join(" and ");

export type Told = { /** Of the company, for a sentence. */ name: string; short: boolean; profit: number };
type Group = { profit: number; members: Told[]; say: () => Sentence };

/** One or two of several that made most of the gains, or of the losses, among at least four positions. */
function few(open: Told[], sign: 1 | -1): Told[] | null {
  const same = open.filter((p) => p.profit * sign > 0).sort((a, b) => (b.profit - a.profit) * sign);
  const all = Math.abs(sum(same));
  if (open.length < 4 || all < WORTH) return null;
  const found = [1, 2].find((k) => same.length >= 2 * k && Math.abs(sum(same.slice(0, k))) >= (2 / 3) * all);
  return found ? same.slice(0, found) : null;
}

/** What made the money and what lost it, in three sentences at most. `closed`: how many trades have ended, and what they brought together. */
export function sentencesOf(open: Told[], closed: { count: number; profit: number }): Sentence[] {
  const made = (n: number) => (n < 0 ? "lost" : "made");
  const way = (n: number) => (n < 0 ? "down" : "up");
  const ended: Group = {
    ...{ profit: closed.profit, members: [] },
    say: () => [{ text: `The ${word(closed.count)} closed ${closed.count === 1 ? "trade" : "trades"} ${made(closed.profit)} ` }, amount(closed.profit), { text: "." }],
  };
  const isWorth = ({ profit }: { profit: number }) => Math.abs(profit) >= WORTH;

  if (open.length === 0) {
    if (closed.count === 0 || !isWorth(closed)) return [];
    const [all, they] = closed.count === 1 ? ["Your only trade is closed.", "It"] : [`${closed.count === 2 ? "Both" : `All ${word(closed.count)}`} trades are closed.`, "Together they"];
    return [[{ text: all }], [{ text: `${they} ${made(closed.profit)} ` }, amount(closed.profit), { text: "." }]];
  }
  const andEnded = closed.count > 0 && isWorth(closed) ? [ended.say()] : [];

  const total = sum(open);
  if (open.length === 1) {
    const [{ name, short }] = open;
    return [...(isWorth(open[0]) ? [[{ text: `Your only position, ${short ? "a short on " : ""}${name}, is ${way(total)} ` }, amount(total), { text: "." }]] : []), ...andEnded];
  }
  // All on one side: together, and the largest of them.
  const sign = total < 0 ? -1 : 1;
  if (open.every((p) => p.profit * sign > 0)) {
    if (Math.abs(total) < WORTH) return andEnded;
    const [most] = [...open].sort((a, b) => (b.profit - a.profit) * sign);
    return [
      [{ text: `${open.length === 2 ? "Both" : `All ${word(open.length)}`} positions are ${way(total)}, ` }, amount(total), { text: " together." }],
      ...(isWorth(most) ? [[{ text: `${most.name} ${made(total)} the most, ` }, amount(most.profit), { text: "." }]] : []),
      ...andEnded,
    ];
  }

  const [shorts, bought] = [open.filter((p) => p.short), open.filter((p) => !p.short)];
  const groups: Group[] = [
    {
      ...{ profit: sum(shorts), members: shorts },
      say: () => [{ text: `Your ${shorts.length === 1 ? `short on ${shorts[0].name}` : `${word(shorts.length)} shorts`} ${made(sum(shorts))} ` }, amount(sum(shorts)), { text: "." }],
    },
    {
      ...{ profit: sum(bought), members: bought },
      say: () =>
        bought.length === 1
          ? [{ text: `${bought[0].name}, the one stock you bought, is ${way(sum(bought))} ` }, amount(sum(bought)), { text: "." }]
          : [{ text: `The ${word(bought.length)} stocks you bought are ${way(sum(bought))} ` }, amount(sum(bought)), { text: " together." }],
    },
    ...(closed.count > 0 ? [ended] : []),
  ].filter((g) => (g.members.length > 0 || g === ended) && isWorth(g));
  const [best, worst] = [groups.filter((g) => g.profit > 0), groups.filter((g) => g.profit < 0)].map((side) => side.sort((a, b) => Math.abs(b.profit) - Math.abs(a.profit)));
  // The largest gain and the largest loss, or the two largest of the one side there is.
  const told = best.length > 0 && worst.length > 0 ? [best[0], worst[0]] : [...best, ...worst].slice(0, 2);

  if (told.length === 0) {
    // Together it is nothing, but not each by itself.
    const [top, last] = [open.reduce((a, b) => (b.profit > a.profit ? b : a)), open.reduce((a, b) => (b.profit < a.profit ? b : a))];
    return isWorth(top) && isWorth(last) ? [[{ text: `${top.name} made ` }, amount(top.profit), { text: `, and ${last.name} lost ` }, amount(last.profit), { text: "." }]] : [];
  }
  // A loss made by a few of many, or else a gain, unless a sentence before is about the same ones.
  const alone = ([-1, 1] as const)
    .map((side) => few(open, side))
    .find((some) => some && !told.some((g) => g.members.length === some.length && some.every((p) => g.members.includes(p))));
  return [...told.map((g) => g.say()), ...(alone ? [[{ text: `${names(alone)} alone ${made(sum(alone))} ` }, amount(sum(alone)), { text: "." }]] : [])];
}

/** An officer's sale at a company, from its filing. `amount` is the filing's own dollars. */
export type Sale = { who: string; amount: number; /** The day it was filed. */ day: string; /** Filed before the position was opened. */ before: boolean; url?: string };
export type Facts = Told & {
  id: string;
  share: number;
  /** Days, and their places among the trading days: `today` is the last one that was counted. */
  ends: string | null;
  results: string | null;
  endsAt: number;
  resultsAt: number;
  /** Only those from RULE.sale dollars on that the filing does not mark as planned, oldest first. */
  sales: Sale[];
  /** Of a trade by hand. */
  proof?: Proof | null;
};
/** Something that a user said would prove a trade by hand wrong, and that has happened. A sentence of its own. */
export type Proof = { text: string; /** The filing. */ url?: string };
export const PROVED = "This is what you said would prove you wrong";
export type Card = { id: string; title: string; text: string; /** The filing it is about. */ url?: string };

export const RULE = {
  /** Days between the planned end of a trade and the company's results. */
  missed: 3,
  /** Trading days in which results count as soon. */
  soon: 15,
  /** Dollars. */
  sale: 250_000,
  /** Trading days before the opening in which a sale was just before. */
  before: 5,
  cards: 3,
};
const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
/** "$1.2 million", "$522,960" */
const large = (n: number) => (n >= 1e6 ? `$${(n / 1e6).toLocaleString("en-US", { maximumFractionDigits: 1 })} million` : dollars(n));

/** What to look at first: one card for each position, by the first of these rules that it meets, and in their order. */
export function cardsOf(positions: Facts[], today: number): Card[] {
  const [last] = positions.filter((p) => p.profit <= -WORTH).sort((a, b) => a.profit - b.profit);
  const trade = (p: Facts) => (p.short ? "The short" : "The trade");
  const rules: ((p: Facts) => Omit<Card, "id"> | null)[] = [
    (p) => (p.proof ? { title: PROVED, text: `${p.proof.text}${p.ends ? ` ${trade(p)} still runs until ${longDate(p.ends)}.` : ""}`, ...(p.proof.url && { url: p.proof.url }) } : null),
    (p) => {
      const gap = p.ends && p.results ? daysBetween(p.ends, p.results) : -1;
      if (gap < 0 || gap > RULE.missed) return null;
      return {
        title: gap === 0 ? "It closes on the day its results are expected" : `It closes ${gap === 1 ? "a day" : `${word(gap)} days`} before its expected results`,
        text: `${trade(p)} ends at the open on ${longDate(p.ends!)}. Results of ${p.name} are expected around ${longDate(p.results!)}.`,
      };
    },
    (p) => {
      if (!p.results || p.resultsAt > today + RULE.soon || p.resultsAt >= p.endsAt) return null;
      return {
        title: `Its results are expected ${p.short ? "while you are short" : "while you hold it"}`,
        text: `${p.name} is expected to publish around ${longDate(p.results)}.${p.ends ? ` ${trade(p)} runs until ${longDate(p.ends)}.` : ""}`,
      };
    },
    (p) => {
      if (p.sales.length === 0) return null;
      const [newest, ...others] = [...p.sales].reverse();
      const largest = others.reduce<Sale | null>((a, b) => (a && a.amount >= b.amount ? a : b), null);
      const when = (s: Sale) => `filed on ${longDate(s.day)}${s.before ? `, just before ${p.short ? "the short was opened" : "you bought"}` : ""}`;
      return {
        title: `${newest.who} sold, and the filing does not call it planned`,
        text: `It was ${large(newest.amount)}, ${when(newest)}.${largest ? ` Another sale of ${large(largest.amount)} was ${when(largest)}.` : ""}`,
        ...(newest.url && { url: newest.url }),
      };
    },
    (p) => (p === last ? { title: "It is your biggest loss", text: `It is down ${dollars(p.profit)}, or ${percent(Math.abs(p.share), { decimals: 1 })} of what it was opened with.${p.ends ? ` ${trade(p)} runs until ${longDate(p.ends)}.` : ""}` } : null),
  ];
  const next = (p: Facts) => Math.min(p.endsAt, p.resultsAt);
  const inOrder = [...positions].sort((a, b) => next(a) - next(b) || a.profit - b.profit);
  const cards = new Map<string, Card>();
  rules.forEach((rule, i) => {
    for (const p of inOrder) {
      const card = cards.has(p.id) ? null : rule(p);
      if (card) cards.set(p.id, { id: p.id, ...card, text: card.text + (p === last && i < rules.length - 1 ? " It is also your biggest loss." : "") });
    }
  });
  return [...cards.values()].slice(0, RULE.cards);
}

/** A bar of the picture that says where the profit came from. */
export type Part = { id: string; label: string; /** In words, for who cannot see it. */ name: string; amount: number };
export type Source = { id: string; ticker: string; name: string; profit: number };

/** Bars beside the total. */
const BARS = 9;

/** Every open position and all closed trades together, or every closed one when nothing is open. The largest gain first; more than fit are one bar. Together they are the total. */
export function partsOf(total: number, open: Source[], closed: Source[], closedCount: number): Part[] {
  const own = open.length > 0 ? open : closed;
  const others = open.length > 0 && closedCount > 0 ? 1 : 0;
  const count = open.length > 0 ? open.length : closedCount;
  const room = BARS - others;
  const shown = [...own].sort((a, b) => Math.abs(b.profit) - Math.abs(a.profit)).slice(0, count > room ? room - 1 : room);
  const parts: Part[] = shown.map((p) => ({ id: p.id, label: p.ticker, name: p.name, amount: p.profit }));
  const left = count - shown.length;
  const rest = own.filter((p) => !shown.includes(p));
  if (left > 0) parts.push({ id: "others", label: "Others", name: `${word(left)} others`, amount: others ? sum(rest) : total - parts.reduce((all, p) => all + p.amount, 0) });
  // By what is left of the total, so the bars meet: every amount here is rounded.
  if (others) parts.push({ id: "closed", label: "Closed", name: closedCount === 1 ? "One closed trade" : `${closedCount.toLocaleString("en-US")} closed trades`, amount: total - parts.reduce((all, p) => all + p.amount, 0) });
  return parts.sort((a, b) => b.amount - a.amount);
}

/** "Without Rocket Lab you would be up $250.": the position that did the most for the result there is. */
export function withoutOf(total: number, open: Told[], closedCount: number): string | null {
  if (Math.abs(total) < WORTH || open.length + closedCount < 2) return null;
  const sign = Math.sign(total);
  const [most] = [...open].sort((a, b) => (b.profit - a.profit) * sign);
  if (!most || most.profit * sign < WORTH) return null;
  const rest = total - most.profit;
  return `Without ${most.name} you would be ${rest === 0 ? "where you started" : `${rest < 0 ? "down" : "up"} ${dollars(rest)}`}.`;
}
