import { writeFile } from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { heroChartSource, parseHeroChart } from "@/app/components/hero-story/hero-chart-schema";

/**
 * Development only: the home page's chart tuner (?tune=1) saves here, and
 * this rewrites app/components/hero-story/hero-chart-config.ts from a strictly
 * checked config (numbers in range, #rrggbb colors, nothing else). Any other
 * environment answers 404.
 */

export const dynamic = "force-dynamic";

const CONFIG_FILE = path.join(process.cwd(), "app", "components", "hero-story", "hero-chart-config.ts");

export async function POST(request: Request) {
  if (process.env.NODE_ENV !== "development") return new NextResponse(null, { status: 404 });
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "bad json" }, { status: 400 });
  }
  const cfg = parseHeroChart(body);
  if (!cfg) return NextResponse.json({ error: "bad config" }, { status: 400 });
  await writeFile(CONFIG_FILE, heroChartSource(cfg), "utf8");
  return NextResponse.json({ ok: true });
}
