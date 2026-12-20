import localFont from "next/font/local";

/**
 * The site's web fonts, self-hosted from the @fontsource packages instead of
 * next/font/google. Same families and weights as before; the build no longer
 * has to reach Google Fonts (which is unreachable from some networks), and
 * visitors' browsers never call Google either.
 *
 * Import this module from app/layout.tsx only. The root layout puts every
 * font's `.variable` class on <html>, so nested layouts and pages already
 * inherit the CSS variables. If a nested layout imports it too, Next 14 on
 * Windows can assign the @font-face CSS to that nested layout instead of the
 * root one (its CSS dedupe sorts by "/" depth, and Windows paths use "\"),
 * and app/layout.css then ships without these fonts.
 */

/**
 * Inter, the site's sans (body, /app, /admin). Two faces of one family split
 * the way Google Fonts does it: Latin, plus Latin Extended for Turkish
 * letters (ş, ğ, İ) that the Latin file lacks. The browser downloads the
 * extended file only when a page shows one of those letters.
 * app/globals.css joins both into `--font-inter`, which Tailwind's `font-sans`
 * and the inline `var(--font-inter)` styles read. The variable font covers
 * every weight (100 to 900) and keeps Inter's tabular figures (`tnum`), so
 * `tabular-nums` works.
 */
export const interLatin = localFont({
  src: "../node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2",
  weight: "100 900",
  style: "normal",
  variable: "--font-inter-latin",
  display: "swap",
  // The metric-matched fallback goes after the extended face (below), so a
  // Turkish letter reaches Inter before Arial.
  adjustFontFallback: false,
  declarations: [
    {
      prop: "unicode-range",
      value:
        "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD",
    },
  ],
});

export const interLatinExt = localFont({
  src: "../node_modules/@fontsource-variable/inter/files/inter-latin-ext-wght-normal.woff2",
  weight: "100 900",
  style: "normal",
  variable: "--font-inter-latin-ext",
  display: "swap",
  preload: false,
  declarations: [
    {
      prop: "unicode-range",
      value:
        "U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C0, U+2113, U+2C60-2C7F, U+A720-A7FF",
    },
  ],
});

/**
 * Playfair Display, the serif, split like Inter: Latin, then Latin Extended
 * for the Turkish letters (ş, ğ, İ). Tailwind's `font-serif` lists both, so a
 * Turkish letter reaches Playfair before Georgia.
 */
export const playfair = localFont({
  src: "../node_modules/@fontsource-variable/playfair-display/files/playfair-display-latin-wght-normal.woff2",
  weight: "400 900",
  style: "normal",
  variable: "--font-serif",
  display: "swap",
  adjustFontFallback: false,
  declarations: [
    {
      prop: "unicode-range",
      value:
        "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD",
    },
  ],
});

export const playfairLatinExt = localFont({
  src: "../node_modules/@fontsource-variable/playfair-display/files/playfair-display-latin-ext-wght-normal.woff2",
  weight: "400 900",
  style: "normal",
  variable: "--font-serif-latin-ext",
  display: "swap",
  preload: false,
  declarations: [
    {
      prop: "unicode-range",
      value:
        "U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C0, U+2113, U+2C60-2C7F, U+A720-A7FF",
    },
  ],
});

export const libreBaskerville = localFont({
  src: [
    { path: "../node_modules/@fontsource/libre-baskerville/files/libre-baskerville-latin-400-normal.woff2", weight: "400", style: "normal" },
    { path: "../node_modules/@fontsource/libre-baskerville/files/libre-baskerville-latin-500-normal.woff2", weight: "500", style: "normal" },
    { path: "../node_modules/@fontsource/libre-baskerville/files/libre-baskerville-latin-700-normal.woff2", weight: "700", style: "normal" },
  ],
  variable: "--font-libre-baskerville",
  display: "swap",
});

/**
 * Carlito, the presentation's sans (app/presentation/Deck.tsx): the open
 * font drawn to Calibri's metrics, so the slides set like the PowerPoint
 * deck, whose theme font is Calibri. Split like Inter: Latin, then Latin
 * Extended for the Turkish letters. Not preloaded: only /presentation uses it.
 */
export const carlito = localFont({
  src: [
    { path: "../node_modules/@fontsource/carlito/files/carlito-latin-400-normal.woff2", weight: "400", style: "normal" },
    { path: "../node_modules/@fontsource/carlito/files/carlito-latin-700-normal.woff2", weight: "700", style: "normal" },
  ],
  variable: "--font-carlito",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    {
      prop: "unicode-range",
      value:
        "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD",
    },
  ],
});

export const carlitoLatinExt = localFont({
  src: [
    { path: "../node_modules/@fontsource/carlito/files/carlito-latin-ext-400-normal.woff2", weight: "400", style: "normal" },
    { path: "../node_modules/@fontsource/carlito/files/carlito-latin-ext-700-normal.woff2", weight: "700", style: "normal" },
  ],
  variable: "--font-carlito-latin-ext",
  display: "swap",
  preload: false,
  declarations: [
    {
      prop: "unicode-range",
      value:
        "U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C0, U+2113, U+2C60-2C7F, U+A720-A7FF",
    },
  ],
});
