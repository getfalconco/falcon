"use client";

import { useId } from "react";
import { Cell, Label, Pie, PieChart } from "recharts";
import { ChartContainer, ChartTooltip, type ChartConfig } from "@/components/ui/chart";
import { cn } from "@/lib/utils";

/**
 * A donut of shares (shadcn's rounded, padded pie pattern over recharts):
 * rounded slices with a gap in the surface colour between them, each filled
 * with a soft top to bottom gradient of its colour, a soft drop shadow under
 * the ring, a big number and a small caption in the centre, and a tooltip
 * with the slice's colour, name and value. Data driven: the caller passes the
 * slices and their colours (one colour, or a light and a dark step).
 */

export type DonutSlice = {
  key: string;
  label: string;
  value: number;
  color: string | { light: string; dark: string };
};

/** recharts and CSS variable names: letters, digits, dashes only. */
const safe = (key: string) => key.replace(/[^a-zA-Z0-9-]/g, "-");

export function AllocationDonut({
  slices,
  centerValue,
  centerCaption,
  size = 160,
  formatValue = (v) => `${v.toFixed(1)}%`,
  label = "Allocation",
  className,
}: {
  slices: readonly DonutSlice[];
  centerValue: string;
  centerCaption: string;
  /** The chart's square side in px; the ring keeps room inside it for the shadow. */
  size?: number;
  formatValue?: (value: number) => string;
  /** The chart's accessible name. */
  label?: string;
  className?: string;
}) {
  const uid = useId().replace(/:/g, "");
  const data = slices.map((s) => ({ ...s, id: safe(s.key) }));
  const config: ChartConfig = Object.fromEntries(
    data.map((s) => [s.id, typeof s.color === "string" ? { label: s.label, color: s.color } : { label: s.label, theme: s.color }]),
  );
  // 65 / 95 of the pattern, scaled to the chart, with room for the shadow below.
  const outer = Math.round(size / 2 - 10);
  const inner = Math.round(outer * (65 / 95));
  return (
    <ChartContainer
      config={config}
      role="img"
      aria-label={`${label}: ${slices.map((s) => `${s.label} ${formatValue(s.value)}`).join(", ")}`}
      className={cn(
        "aspect-square shrink-0 [&_.recharts-sector]:stroke-surface dark:[&_.recharts-sector]:stroke-raised [&_.recharts-surface]:overflow-visible [&_.recharts-wrapper]:overflow-visible",
        className,
      )}
      style={{ width: size, height: size }}
    >
      <PieChart margin={{ top: 0, right: 0, bottom: 0, left: 0 }}>
        <defs>
          <filter id={`donut-shadow-${uid}`} x="-30%" y="-30%" width="160%" height="170%">
            <feDropShadow dx="0" dy="8" stdDeviation="5" floodOpacity="0.2" />
          </filter>
          {data.map((s) => (
            <linearGradient key={s.id} id={`donut-fill-${uid}-${s.id}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={`var(--color-${s.id})`} stopOpacity={1} />
              <stop offset="100%" stopColor={`var(--color-${s.id})`} stopOpacity={0.8} />
            </linearGradient>
          ))}
        </defs>
        <ChartTooltip cursor={false} isAnimationActive={false} content={<DonutTooltip formatValue={formatValue} />} />
        <Pie
          data={data}
          dataKey="value"
          nameKey="id"
          innerRadius={inner}
          outerRadius={outer}
          cornerRadius={8}
          paddingAngle={data.length > 1 ? 4 : 0}
          strokeWidth={4}
          startAngle={90}
          endAngle={-270}
          filter={`url(#donut-shadow-${uid})`}
        >
          {data.map((s) => (
            <Cell key={s.id} fill={`url(#donut-fill-${uid}-${s.id})`} />
          ))}
          <Label
            content={({ viewBox }) => {
              if (!viewBox || !("cx" in viewBox) || viewBox.cx === undefined || viewBox.cy === undefined) return null;
              return (
                <text x={viewBox.cx} y={viewBox.cy} textAnchor="middle" dominantBaseline="middle">
                  <tspan x={viewBox.cx} y={viewBox.cy - 6} className="fill-fore text-[22px] font-bold tabular-nums">
                    {centerValue}
                  </tspan>
                  <tspan x={viewBox.cx} y={viewBox.cy + 15} className="fill-quiet text-[12px]">
                    {centerCaption}
                  </tspan>
                </text>
              );
            }}
          />
        </Pie>
      </PieChart>
    </ChartContainer>
  );
}

type TooltipItem = { payload?: { label?: string; value?: number; id?: string } };

/** The slice under the pointer: its colour, name and value. */
function DonutTooltip({ active, payload, formatValue }: { active?: boolean; payload?: TooltipItem[]; formatValue: (v: number) => string }) {
  const item = active ? payload?.[0]?.payload : undefined;
  if (!item || item.value === undefined) return null;
  return (
    <div className="flex items-center gap-2 whitespace-nowrap rounded-lg border border-line/[0.08] bg-raised px-2.5 py-1.5 text-fs-12 shadow-[0_4px_16px_-4px_rgba(0,0,0,0.18)]">
      <span aria-hidden className="h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ background: `var(--color-${item.id})` }} />
      <span className="font-medium text-fore">{item.label}</span>
      <span className="tabular-nums text-quiet">{formatValue(item.value)}</span>
    </div>
  );
}

export default AllocationDonut;
