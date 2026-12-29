/** Counts what all workflows of a user did together, within the same limits as the Workflows page (run/answer.ts), and keeps the latest answers. */
import { markOf } from "./flow";
import { isTrade, type Flow } from "./model";
import type { RealPack } from "./pack-files";
import { Stopped, inLine, inTurns } from "./run/answer";
import { rateOf, together, type On, type Rate, type Together } from "./together";

/** A page waits so long for its count at most, and for its turn when this person has others running. */
export const LONGEST = 8_000;
/** How often the workflows trade is worth less waiting: one that is not known yet is left out until the next visit. */
const RATES = 3_000;

/** By question and data. They hold prices and stay on the server; nothing in them says whose they are. */
const answers = new Map<string, Promise<unknown>>();
const KEPT = 60;
const nobodyStops = new AbortController().signal;

function once<T>(key: string, count: () => Promise<T>): Promise<T> {
  const answer = (answers.get(key) as Promise<T> | undefined) ?? count();
  answers.delete(key);
  answers.set(key, answer);
  if (answers.size > KEPT) answers.delete(answers.keys().next().value!);
  // Two tabs wait for the same count, and a failed one is tried again.
  answer.catch(() => answers.get(key) === answer && answers.delete(key));
  return answer;
}

/** As soon as this person has fewer than allowed at the same time. */
export async function whenFree<T>(person: string, longest: number, work: (started: number) => Promise<T>): Promise<T> {
  const began = performance.now();
  for (;;) {
    const done = await inLine(person, async () => ({ value: await work(performance.now()) }));
    if (done) return done.value;
    if (performance.now() - began > longest) throw new Stopped(true);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

const dataOf = (pack: RealPack) => `${pack.built} ${pack.recorded.length}`;

/** `shown`: the day up to which it was shown last. */
export function countTogether(person: string, times: On[], pack: RealPack, shown?: string, longest = LONGEST): Promise<Together> {
  const key = `${dataOf(pack)} ${shown ?? ""} ${JSON.stringify(times.map(({ flow, since, until, hand }) => [flow, since, until, hand?.company]))}`;
  return once(key, () => whenFree(person, longest, (started) => inTurns(together(times, pack, shown), started, nobodyStops, longest)));
}

/** How often each flow alone traded in the last year. Undefined: not counted in time. */
export async function countRates(person: string, flows: Flow[], pack: RealPack, longest = RATES): Promise<(Rate | null | undefined)[]> {
  const began = performance.now();
  const rates: (Rate | null | undefined)[] = [];
  for (const flow of flows) {
    const left = longest - (performance.now() - began);
    const rate = !flow.boxes.some(isTrade) ? null : once(`${dataOf(pack)} rate ${JSON.stringify(flow)}`, () => whenFree(person, left, (started) => inTurns(rateOf(flow, pack), started, nobodyStops, left)));
    rates.push(
      await Promise.resolve(rate).catch((e) => {
        if (e instanceof Stopped) return undefined;
        throw e;
      }),
    );
  }
  return rates;
}

/** Another count of one flow, within the same limits and kept like the others. `what` names the kind of count. */
export const countOnce = <T>(person: string, what: string, flow: Flow, pack: RealPack, work: () => Generator<void, T>, longest = LONGEST): Promise<T> =>
  once(`${dataOf(pack)} ${what} ${markOf(flow)}`, () => whenFree(person, longest, (started) => inTurns(work(), started, nobodyStops, longest)));
