/**
 * Spend guard for paid sources (Databento, Anthropic).
 *
 * One guard covers one run. `maxUsd` is the most that run may spend: every
 * paid call reserves its price first and is refused with a BudgetError when
 * the total would pass `maxUsd`. Without a positive `maxUsd` nothing can be
 * reserved, so nothing is bought.
 *
 * The guard lives in memory. It does not know what an earlier run bought, so
 * running the same pull twice pays twice.
 *
 * `reserve` is synchronous: pulls running side by side cannot both take the
 * last dollars.
 */

export class BudgetError extends Error {
  constructor(
    message: string,
    readonly costUsd: number,
    readonly reason: "per_call" | "total",
  ) {
    super(message);
    this.name = "BudgetError";
  }
}

const money = (x: number) => `$${x.toFixed(4)}`;

export class SpendGuard {
  readonly maxUsd: number;
  private reserved = 0;

  constructor(maxUsd = 0) {
    if (!Number.isFinite(maxUsd) || maxUsd < 0) throw new Error("maxUsd must be a dollar amount of 0 or more");
    this.maxUsd = maxUsd;
  }

  /** Dollars reserved and not released. */
  get spentUsd(): number {
    return this.reserved;
  }

  get leftUsd(): number {
    return Math.max(0, this.maxUsd - this.reserved);
  }

  /** Takes `costUsd` from the budget, or throws BudgetError and takes nothing. */
  reserve(costUsd: number, what: string, maxCallUsd = Infinity): void {
    if (!Number.isFinite(costUsd) || costUsd < 0) throw new Error(`${what}: no usable price`);
    if (costUsd > maxCallUsd) throw new BudgetError(`refused: ${what} costs ${money(costUsd)}, over the per-call cap ${money(maxCallUsd)}`, costUsd, "per_call");
    if (this.maxUsd <= 0) throw new BudgetError(`refused: ${what} costs ${money(costUsd)} and no spending is allowed (maxUsd is 0)`, costUsd, "total");
    if (this.reserved + costUsd > this.maxUsd + 1e-12) throw new BudgetError(`refused: ${money(this.reserved)} spent of ${money(this.maxUsd)}; ${what} costs ${money(costUsd)} more`, costUsd, "total");
    this.reserved += costUsd;
  }

  /** Gives back what a call did not use: the whole price when it was never billed, or the part above the real cost. */
  release(costUsd: number): void {
    this.reserved = Math.max(0, this.reserved - costUsd);
  }
}
