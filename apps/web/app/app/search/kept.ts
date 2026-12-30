/** Something that takes long to get, kept in memory for all who want it: they wait for the same one. */

/**
 * `long`: so many ms it counts. When a later one cannot be had the old one stays and `failed` hears of it. After a
 * failure nobody tries again for `pause` ms.
 */
export function kept<T>(get: () => Promise<T>, { long, pause, failed, now = Date.now }: { long: number; pause: number; failed?: (e: unknown) => unknown; now?: () => number }) {
  let has: { value: T } | null = null;
  let last: Promise<T> | null = null;
  let coming = false;
  let until = -Infinity;
  const load = async () => {
    try {
      has = { value: await get() };
      until = now() + long;
    } catch (e) {
      until = now() + pause;
      if (!has) throw e;
      await failed?.(e);
    } finally {
      coming = false;
    }
    return has.value;
  };
  return {
    /** What there is at this moment, also when it is old. */
    now: () => has && has.value,
    get(): Promise<T> {
      if (last && (coming || now() < until)) return last;
      coming = true;
      return (last = load());
    },
  };
}
