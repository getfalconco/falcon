/** One line of "The numbers". */
export type Reading = {
  name: string;
  /** As it is written: "+7.2%", "43", "0.84x". Null when it is not known. */
  now: string | null;
  /** Its place among all stocks: 0 the lowest, 1 the highest, and in words: "higher than 61 of 100". */
  among: { at: number; words: string } | null;
  /** The middle stock 20 trading days later against similar companies, in percent, and "could be chance", "ahead of the others" or "behind the others". Null with too few cases. */
  later: { percent: number; words: string } | null;
  cases: number;
};
