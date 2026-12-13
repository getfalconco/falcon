/**
 * Circular flags, drawn inline. Each is the full flag geometry cropped to a
 * square around its emblem and clipped to a circle.
 */

/** Union Jack on the standard 60 x 30 grid; the centre 30 x 30 square shows. */
export function UkFlag({ className }: { className?: string }) {
  return (
    <svg viewBox="15 0 30 30" className={className} aria-hidden="true" focusable="false">
      <defs>
        <clipPath id="pf-uk-circle">
          <circle cx="30" cy="15" r="15" />
        </clipPath>
        <clipPath id="pf-uk-diag">
          <path d="M30,15 h30 v15 z v15 h-30 z h-30 v-15 z v-15 h30 z" />
        </clipPath>
      </defs>
      <g clipPath="url(#pf-uk-circle)">
        <path d="M0,0 v30 h60 v-30 z" fill="#012169" />
        <path d="M0,0 L60,30 M60,0 L0,30" stroke="#FFFFFF" strokeWidth="6" />
        <path d="M0,0 L60,30 M60,0 L0,30" clipPath="url(#pf-uk-diag)" stroke="#C8102E" strokeWidth="4" />
        <path d="M30,0 v30 M0,15 h60" stroke="#FFFFFF" strokeWidth="10" />
        <path d="M30,0 v30 M0,15 h60" stroke="#C8102E" strokeWidth="6" />
      </g>
    </svg>
  );
}

/**
 * Turkish flag on a 1200 x 800 grid (G = 800): crescent circles of 0.5 G and
 * 0.4 G, 1/16 G apart, and a star in a 0.25 G circle. The square around the
 * crescent and star shows.
 */
export function TurkeyFlag({ className }: { className?: string }) {
  return (
    <svg viewBox="104 0 800 800" className={className} aria-hidden="true" focusable="false">
      <defs>
        <clipPath id="pf-tr-circle">
          <circle cx="504" cy="400" r="400" />
        </clipPath>
      </defs>
      <g clipPath="url(#pf-tr-circle)">
        <rect width="1200" height="800" fill="#E30A17" />
        <circle cx="425" cy="400" r="200" fill="#FFFFFF" />
        <circle cx="475" cy="400" r="160" fill="#E30A17" />
        <path
          fill="#FFFFFF"
          d="M583.334 400l180.901 58.779-111.804-153.885v190.212l111.804-153.885z"
        />
      </g>
    </svg>
  );
}
