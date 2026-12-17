"use client";

/**
 * The decorative globe on the right of the Today page: a large dotted sphere cut off by the frame's right edge and
 * running off the top, with the cities of the major stock exchanges marked and a sparse network of links between
 * them. It opens on the North Atlantic and Europe (New York, London, Frankfurt, Istanbul) and turns slowly east. Not
 * interactive; sits behind the page content and clear of the text block. The globe code loads lazily.
 */

import dynamic from "next/dynamic";

import type { GlobeLayout, GlobeLocation } from "@/components/ui/geo-globe";

const GeoGlobe = dynamic(() => import("@/components/ui/geo-globe").then((m) => m.GeoGlobe), { ssr: false });

/** Cities with a major stock exchange. */
export const EXCHANGE_CITIES: readonly GlobeLocation[] = [
  { id: "new-york", label: "New York (NYSE, Nasdaq)", lat: 40.71, lon: -74.01 },
  { id: "toronto", label: "Toronto (TSX)", lat: 43.65, lon: -79.38 },
  { id: "sao-paulo", label: "Sao Paulo (B3)", lat: -23.55, lon: -46.63 },
  { id: "london", label: "London (LSE)", lat: 51.51, lon: -0.09 },
  { id: "paris", label: "Paris (Euronext)", lat: 48.86, lon: 2.35 },
  { id: "amsterdam", label: "Amsterdam (Euronext)", lat: 52.37, lon: 4.9 },
  { id: "frankfurt", label: "Frankfurt (Deutsche Boerse)", lat: 50.11, lon: 8.68 },
  { id: "zurich", label: "Zurich (SIX)", lat: 47.37, lon: 8.54 },
  { id: "istanbul", label: "Istanbul (Borsa Istanbul)", lat: 41.01, lon: 28.98 },
  { id: "johannesburg", label: "Johannesburg (JSE)", lat: -26.2, lon: 28.05 },
  { id: "mumbai", label: "Mumbai (NSE, BSE)", lat: 19.08, lon: 72.88 },
  { id: "shanghai", label: "Shanghai (SSE)", lat: 31.23, lon: 121.47 },
  { id: "shenzhen", label: "Shenzhen (SZSE)", lat: 22.54, lon: 114.06 },
  { id: "hong-kong", label: "Hong Kong (HKEX)", lat: 22.28, lon: 114.16 },
  { id: "seoul", label: "Seoul (KRX)", lat: 37.57, lon: 126.98 },
  { id: "tokyo", label: "Tokyo (TSE)", lat: 35.68, lon: 139.77 },
  { id: "sydney", label: "Sydney (ASX)", lat: -33.87, lon: 151.21 },
];

/** A sparse network between the main hubs, not every pair. */
export const EXCHANGE_LINKS: readonly (readonly [string, string])[] = [
  ["new-york", "london"],
  ["new-york", "toronto"],
  ["new-york", "sao-paulo"],
  ["london", "paris"],
  ["london", "frankfurt"],
  ["london", "johannesburg"],
  ["paris", "amsterdam"],
  ["zurich", "frankfurt"],
  ["frankfurt", "istanbul"],
  ["istanbul", "mumbai"],
  ["johannesburg", "mumbai"],
  ["mumbai", "hong-kong"],
  ["shenzhen", "shanghai"],
  ["hong-kong", "shanghai"],
  ["shanghai", "tokyo"],
  ["tokyo", "seoul"],
  ["hong-kong", "sydney"],
];

/** Gap kept between the text block's right edge and the globe. */
const CLEARANCE = 32;
/** Below this many visible pixels the globe is a sliver; it is left out. */
const MIN_VISIBLE = 140;

/**
 * A sphere a quarter of the frame wide in radius, cut off by the frame's right edge and running off the top, its
 * centre an eighth of the frame width down, so it reaches about to the Daily summary heading. Its left edge sits at 65%
 * of the frame width, or further right when the text block (the next element) reaches past that, so text never
 * covers it.
 */
const globeRadius = (width: number) => Math.min(width * 0.25, 420);
const globeCenterY = (width: number) => width * 0.13;

/** How far down the frame the globe reaches at most, for anything placed under it (the Today page's corner card). */
export const globeBottom = (width: number) => globeCenterY(width) + globeRadius(width);

const placeGlobe: GlobeLayout = (width, _height, root) => {
  const radius = globeRadius(width);
  let left = width * 0.65;
  const block = root.nextElementSibling;
  if (block) {
    const frame = root.getBoundingClientRect();
    left = Math.max(left, block.getBoundingClientRect().right - frame.left + CLEARANCE);
  }
  if (width - left < MIN_VISIBLE) return { radius: 0, cx: 0, cy: 0 };
  return { radius, cx: left + radius, cy: globeCenterY(width) };
};

export function TodayGlobe() {
  return (
    <GeoGlobe
      locations={EXCHANGE_CITIES}
      links={EXCHANGE_LINKS}
      defaultCenter={{ lat: 42, lon: 18 }}
      autoRotate={1.2}
      density="regular"
      layout={placeGlobe}
      className="!absolute inset-0 z-0 overflow-hidden"
    />
  );
}
