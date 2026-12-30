/**
 * What the Portfolio page says about its own numbers: the sentences beside the value. Fixed templates and fixed rules,
 * no model. They only say what is so: none may tell anybody to buy, sell or do something, and none says what a price does
 * next. What is not worth saying is not said.
 */
import { money } from "./portfolio";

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

/** Something that a user said would prove a trade by hand wrong, and that has happened. A sentence of its own. */
export type Proof = { text: string; /** The filing. */ url?: string };
export const PROVED = "This is what you said would prove you wrong";

/** From how many dollars on an officer's trade is marked on the chart. */
export const LARGE_SALE = 250_000;
