/** Which SIC codes are studied, and in which sector group. */
/** Banks, thrifts, blank-check companies, commodity trusts and drug developers: they do not report operating metrics of the kind studied. */
export const EXCLUDED_SIC = (sic: string): boolean => {
  const n = Number(sic);
  return !n || (n >= 6020 && n <= 6099) || n === 6221 || n === 6189 || n === 6770 || n === 6726 || n === 2833 || n === 2834 || n === 2836 || n === 8731;
};
export function sectorOf(sic: string): string {
  const n = Number(sic);
  if ((n >= 1000 && n < 1500 && n !== 1389) || (n >= 2900 && n < 3000) || (n >= 1300 && n < 1400) || (n >= 4600 && n < 4700) || (n >= 4920 && n < 4930) || n === 5171 || n === 5172 || n === 3533) return "energy and mining";
  if (n >= 4900 && n < 5000) return "utilities";
  if ((n >= 1500 && n < 1800) || (n >= 6500 && n < 6600) || n === 6798 || n === 2451 || n === 2452) return n >= 6500 ? "real estate" : "construction and homebuilding";
  if ((n >= 7370 && n < 7380) || n === 7389 || (n >= 4800 && n < 4900) || (n >= 2700 && n < 2800) || (n >= 7800 && n < 7900)) return "software, internet and media";
  if ((n >= 3570 && n < 3580) || (n >= 3600 && n < 3700) || (n >= 3810 && n < 3830) || n === 3559) return "technology hardware";
  if ((n >= 8000 && n < 8100) || (n >= 3840 && n < 3860) || n === 2835 || n === 5047 || n === 5122 || n === 6324) return "health care";
  if ((n >= 5200 && n < 6000) || (n >= 7000 && n < 7100) || (n >= 7900 && n < 8000) || (n >= 7200 && n < 7300) || (n >= 8200 && n < 8300) || n === 7990) return "retail, leisure and consumer services";
  if (n >= 6000 && n < 6500) return "financials";
  if (n >= 4000 && n < 4800) return "transportation";
  if ((n >= 100 && n < 1000) || (n >= 2000 && n < 2400) || (n >= 2500 && n < 2600) || (n >= 2840 && n < 2850) || (n >= 3000 && n < 3200) || (n >= 3900 && n < 4000) || (n >= 3710 && n < 3717) || (n >= 5000 && n < 5200)) return "consumer goods and distribution";
  if (n >= 7300 && n < 9000) return "business services";
  return "industrials and materials";
}
