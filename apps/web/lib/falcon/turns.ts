/** Lets nobody take all connections to the database: whoever asks many things at once waits for their own answers, not the others. */

/** One person's questions at the same time. The pool in db.ts has one connection more. */
export const AT_ONCE = 2;
/** Far more than a page asks. What comes on top is refused. */
export const WAITING = 60;

const people = new Map<string, { running: number; waiting: (() => void)[] }>();

export async function inTurn<T>(person: string, work: () => Promise<T>): Promise<T> {
  const line = people.get(person) ?? { running: 0, waiting: [] };
  people.set(person, line);
  if (line.running < AT_ONCE) line.running++;
  else if (line.waiting.length >= WAITING) throw Object.assign(new Error("Too many questions at once"), { code: "TOO_MANY_AT_ONCE" });
  // Whoever is done hands their place on.
  else await new Promise<void>((go) => line.waiting.push(go));
  try {
    return await work();
  } finally {
    const next = line.waiting.shift();
    if (next) next();
    else if (--line.running === 0) people.delete(person);
  }
}
