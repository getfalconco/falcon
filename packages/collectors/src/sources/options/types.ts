/** An options-implied move over a number of trading sessions. */
export type OptionsMove = {
  /** Trading sessions after the snapshot session. */
  sessions: number;
  /** Expiry whose ATM implied volatility was used: the first on or after the window's last session, YYYY-MM-DD. */
  expiration: string;
  /** Expected absolute move, percent: ATM IV x sqrt(sessions / 252) x sqrt(2 / pi). */
  rawPct: number;
  /**
   * The same with the market's part taken out, percent: the ATM variance minus
   * beta^2 x VIX^2, then scaled the same way. Null without a beta or a VIX
   * close, or when the market's part is the whole implied variance or more.
   */
  marketAdjustedPct: number | null;
};

/** One ticker's options numbers at a snapshot. Vol points are percent a year (42.0 = 42%). */
export type OptionsBlock = {
  /** Snapshot instant (ISO). */
  asOf: string;
  source: "OPRA via Databento";
  /** Underlying price used. */
  spot: number;
  /** At-the-money implied volatility, 30 calendar days, vol points. */
  atmIv: number;
  impliedMove5: OptionsMove | null;
  impliedMove20: OptionsMove | null;
  /** Percentile of atmIv in the ticker's own earlier rows, 0 to 100 (left out without enough of them). */
  ivPct?: number | null;
  /** Put-minus-call skew (Xing, Zhang and Zhao: an out-of-the-money put near 95% of spot minus the at-the-money call), vol points, about 30 days. */
  skew?: number | null;
  /** Mean call minus put IV at the same strikes (Cremers and Weinbaum), vol points. */
  cpSpread?: number | null;
  /** Market-model beta used for the market-adjusted moves. */
  beta?: number | null;
  /** VIX close used for the market-adjusted moves, points. */
  vix?: number | null;
};
