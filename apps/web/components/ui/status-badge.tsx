import { CircleCheck, CircleDashed, CircleX, Clock5, ScanSearch, TriangleAlert, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/** The statuses of the reference badge set; colors and icons as in the original StatusDemo. */
export type BadgeStatus = "pending" | "failed" | "success" | "in-progress" | "in-review" | "expired" | "submitted";

const STYLE: Record<BadgeStatus, { bg: string; fg: string; Icon: LucideIcon; label: string }> = {
  pending: { bg: "bg-orange-50", fg: "text-[#EAA65D]", Icon: TriangleAlert, label: "Pending" },
  failed: { bg: "bg-rose-50", fg: "text-[#D57463]", Icon: CircleX, label: "Failed" },
  success: { bg: "bg-emerald-50", fg: "text-[#57BC6C]", Icon: CircleCheck, label: "Success" },
  "in-progress": { bg: "bg-sky-100", fg: "text-[#008AF5]", Icon: CircleDashed, label: "In progress" },
  "in-review": { bg: "bg-yellow-50", fg: "text-[#F0B13D]", Icon: ScanSearch, label: "In review" },
  expired: { bg: "bg-zinc-100", fg: "text-[#777777]", Icon: Clock5, label: "Expired" },
  submitted: { bg: "bg-violet-50", fg: "text-[#6C3CF0]", Icon: Clock5, label: "Submitted" },
};

export type StatusBadgeProps = {
  status: BadgeStatus;
  /** Overrides the default label ("Healthy" instead of "Success"). */
  label?: string;
  /** Hide the icon (very tight rows). */
  iconless?: boolean;
  className?: string;
  title?: string;
};

/** A compact status pill: tinted background, colored icon and label. Sized for table rows. */
export function StatusBadge({ status, label, iconless = false, className, title }: StatusBadgeProps) {
  const s = STYLE[status];
  return (
    <span
      title={title}
      data-status={status}
      className={cn("inline-flex h-6 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 text-[12px] font-semibold leading-none", s.bg, s.fg, className)}
    >
      {iconless ? null : <s.Icon aria-hidden className="h-3.5 w-3.5" strokeWidth={2.75} />}
      {label ?? s.label}
    </span>
  );
}

export default StatusBadge;
