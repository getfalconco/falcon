const HEADING_FONT = "var(--font-libre-baskerville), Georgia, serif";
const MONO = "var(--font-geist-mono), monospace";

const GRAIN =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='140' height='140'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='2' stitchTiles='stitch'/%3E%3CfeColorMatrix type='saturate' values='0'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E\")";

const POLKA =
  "radial-gradient(rgba(0,0,0,var(--polka-alpha)) var(--polka-dot), transparent var(--polka-dot))";

export type TeamMember = {
  name: string;
  role: string;
  linkedin: string;
  photo: string | null;
  crop?: string;
  /** Scale down inside the square frame so tall portraits fit (0–1). */
  photoScale?: number;
  placeholder?: boolean;
};

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join("");
}

function EmptyCell({ className = "aspect-square" }: { className?: string }) {
  return (
    <div
      aria-hidden
      className={`rounded-2xl bg-[#f5f5f2] ${className}`}
      style={{ backgroundImage: POLKA, backgroundSize: "var(--polka-gap) var(--polka-gap)" }}
    />
  );
}

function Portrait({
  name,
  role,
  linkedin,
  photo,
  crop,
  photoScale,
  placeholder,
}: {
  name: string;
  role: string;
  linkedin: string;
  photo: string | null;
  crop?: string;
  photoScale?: number;
  placeholder?: boolean;
}) {
  return (
    <div>
      <div
        className="relative flex aspect-square items-center justify-center overflow-hidden rounded-2xl bg-[#f5f5f2]"
        style={{ backgroundImage: POLKA, backgroundSize: "var(--polka-gap) var(--polka-gap)" }}
      >
        {photo && placeholder ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={photo} alt="" className="h-full w-full object-cover" />
        ) : photo ? (
          <>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={photo}
              alt={name}
              className="h-full w-full object-cover"
              style={{
                filter: "sepia(0.22) saturate(0.86) contrast(1.05) brightness(1.02)",
                objectPosition: crop ?? "50% 50%",
                ...(photoScale ? { transform: `scale(${photoScale})` } : {}),
              }}
            />
            <div
              aria-hidden
              className="pointer-events-none absolute inset-0 opacity-[0.5] mix-blend-overlay"
              style={{ backgroundImage: GRAIN, backgroundSize: "140px 140px" }}
            />
          </>
        ) : (
          <span
            aria-hidden
            className="text-[34px] text-[#b4b2ac]"
            style={{ fontFamily: HEADING_FONT, fontWeight: 400 }}
          >
            {initials(name)}
          </span>
        )}
      </div>

      <div
        className="mt-3 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1"
        style={{
          fontFamily: MONO,
          fontSize: "11px",
          lineHeight: "15px",
          letterSpacing: "0.04em",
        }}
      >
        <span className="text-[#6b7280]">
          {name ? (
            <>
              {name} <span>- {role}</span>
            </>
          ) : (
            role
          )}
        </span>
        {linkedin ? (
          <a
            href={linkedin}
            className="shrink-0 text-[#6b7280] underline decoration-black/25 underline-offset-4 transition-colors hover:text-[#1d1b1b] hover:decoration-black/60"
          >
            LinkedIn
          </a>
        ) : null}
      </div>
    </div>
  );
}

/**
 * Two columns, filled in order: members first, then dotted squares up to a
 * whole number of rows, so the grid never has a gap.
 */
export default function TeamGrid({ members }: { members: TeamMember[] }) {
  const seats = members.length + (members.length % 2);
  return (
    <div className="grid max-w-[490px] grid-cols-2 items-start gap-3 lg:pt-2">
      {Array.from({ length: seats }, (_, i) => {
        const member = members[i];
        return member ? <Portrait key={`member-${i}`} {...member} /> : <EmptyCell key={`empty-${i}`} />;
      })}
    </div>
  );
}
