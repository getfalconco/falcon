/**
 * Crossing gates for Falcon's own AIS transit count (the chokepoint
 * nowcast), one per IMF PortWatch chokepoint (ids as in PortWatch's
 * PortWatch_chokepoints_database layer).
 *
 * A gate is a line segment [a, b] in [lon, lat] drawn across the strait or
 * canal, from land to land where there is land on both sides (Cape of Good
 * Hope runs from the coast out to sea). Every ship passing the chokepoint
 * has to cross it, so a ship's track crossing the segment is one transit.
 * Canals get one line across the canal itself, mid-way, rather than a pair
 * at the ends: a full transit crosses it exactly once, and a ship that
 * enters and turns back never does. Lines are drawn generously into land:
 * ships are only on water, and a long line also catches a ship whose track
 * jumps across the strait through a gap in AIS coverage.
 *
 * `dirs` names the two directions: [moving to the left of a->b, moving to
 * the right of a->b]. `reachKm` (default REACH_KM) is how far around the line
 * the hourly snapshot looks for ships that may have crossed since the last
 * run. Coordinates are approximate (hand-placed from charts); the per-gate
 * calibration against PortWatch absorbs a gate that sees a little more or
 * less traffic than PortWatch's own polygon.
 */

export type LonLat = [number, number];

export type Gate = {
  /** PortWatch chokepoint id, e.g. "chokepoint3". */
  id: string;
  name: string;
  a: LonLat;
  b: LonLat;
  /** [direction when the ship ends up left of a->b, when it ends up right of it]. */
  dirs: [string, string];
  reachKm?: number;
};

/** Around the line, the area the hourly snapshot reads: ships at 20 knots cover 37 km an hour. */
export const REACH_KM = 60;

export const GATES: Gate[] = [
  // Suez: east-west across the isthmus north of Lake Timsah (El Ballah, both the old canal and the 2015 bypass).
  { id: "chokepoint1", name: "Suez Canal", a: [32.05, 30.75], b: [32.65, 30.75], dirs: ["northbound", "southbound"] },
  // Panama: across the Culebra (Gaillard) Cut between Gamboa and Pedro Miguel, perpendicular to the cut.
  { id: "chokepoint2", name: "Panama Canal", a: [-79.678, 9.018], b: [-79.602, 9.082], dirs: ["northbound", "southbound"], reachKm: 40 },
  // Bosporus: the southern mouth, Sarayburnu to Salacak. Open Waters hears the strait only up to about
  // 41.03 N (AISHub), so the gate sits where both directions are heard, not mid-strait.
  { id: "chokepoint3", name: "Bosporus Strait", a: [28.983, 41.01], b: [29.015, 41.012], dirs: ["northbound", "southbound"], reachKm: 40 },
  // Bab el-Mandeb: Djibouti coast to Yemen through Perim island, both channels.
  { id: "chokepoint4", name: "Bab el-Mandeb Strait", a: [43.25, 12.45], b: [43.55, 12.72], dirs: ["northbound", "southbound"] },
  // Malacca: across the strait off Batu Pahat (Malaysia) to the Riau islands off Sumatra, near PortWatch's point.
  { id: "chokepoint5", name: "Malacca Strait", a: [103.0, 1.9], b: [102.4, 1.35], dirs: ["southeastbound", "northwestbound"] },
  // Hormuz: Musandam (Oman) to the Iranian coast east of Bandar Abbas, across the traffic separation scheme.
  { id: "chokepoint6", name: "Strait of Hormuz", a: [56.3, 26.2], b: [56.62, 27.15], dirs: ["into the Gulf", "out of the Gulf"] },
  // Cape of Good Hope: south from Cape Agulhas (20 E) out to 38 S, where ships round Africa.
  { id: "chokepoint7", name: "Cape of Good Hope", a: [20.0, -34.8], b: [20.0, -38.0], dirs: ["eastbound", "westbound"], reachKm: 80 },
  // Gibraltar: the 5.70 W meridian from Morocco to Spain, west of Tarifa and the Algeciras to Tanger Med ferries.
  { id: "chokepoint8", name: "Gibraltar Strait", a: [-5.7, 35.78], b: [-5.7, 36.1], dirs: ["westbound", "eastbound"] },
  // Dover: Dungeness to the French coast south of Boulogne, west of the Dover to Calais ferry lane.
  { id: "chokepoint9", name: "Dover Strait", a: [0.96, 50.93], b: [1.62, 50.62], dirs: ["northeastbound", "southwestbound"] },
  // Oresund: Dragor (Amager) to Klagshamn (Sweden), south of the Oresund bridge, both Drogden and Flinterenna.
  { id: "chokepoint10", name: "Oresund Strait", a: [12.66, 55.6], b: [12.95, 55.52], dirs: ["northbound", "southbound"], reachKm: 40 },
  // Taiwan Strait: Fujian coast near Putian to Taiwan's west coast north of Taichung.
  { id: "chokepoint11", name: "Taiwan Strait", a: [119.15, 25.15], b: [120.65, 24.35], dirs: ["northbound", "southbound"] },
  // Korea Strait: Geoje (Korea) through Tsushima to northern Kyushu.
  { id: "chokepoint12", name: "Korea Strait", a: [128.7, 34.9], b: [130.3, 33.55], dirs: ["northeastbound", "southwestbound"] },
  // Tsugaru: Cape Tappi (Honshu) to Cape Shirakami (Hokkaido), the western neck.
  { id: "chokepoint13", name: "Tsugaru Strait", a: [140.4, 41.22], b: [140.15, 41.45], dirs: ["westbound", "eastbound"], reachKm: 40 },
  // Luzon Strait: Taiwan's southern tip (Eluanbi) to Luzon's north coast, all channels west of Batanes.
  { id: "chokepoint14", name: "Luzon Strait", a: [120.85, 21.95], b: [121.6, 18.45], dirs: ["eastbound", "westbound"], reachKm: 80 },
  // Lombok: Bali to Lombok at 8.40 S, north of the Padangbai to Lembar ferries.
  { id: "chokepoint15", name: "Lombok Strait", a: [115.55, -8.4], b: [116.1, -8.4], dirs: ["northbound", "southbound"] },
  // Ombai: Timor's north coast to Alor along 125.10 E.
  { id: "chokepoint16", name: "Ombai Strait", a: [125.1, -9.05], b: [125.1, -7.95], dirs: ["westbound", "eastbound"] },
  // Bohai Strait: Lushun (Liaodong) to Penglai (Shandong) across the Miaodao islands.
  { id: "chokepoint17", name: "Bohai Strait", a: [121.2, 38.8], b: [120.75, 37.78], dirs: ["eastbound", "westbound"] },
  // Torres: Cape York (Bamaga) to the Papua New Guinea coast along 142.45 E, Prince of Wales Channel included.
  { id: "chokepoint18", name: "Torres Strait", a: [142.45, -10.95], b: [142.45, -9.05], dirs: ["westbound", "eastbound"] },
  // Sunda: Sumatra near Kalianda to Java near Anyer, south of the Merak to Bakauheni ferries.
  { id: "chokepoint19", name: "Sunda Strait", a: [105.62, -5.9], b: [105.92, -6.12], dirs: ["northbound", "southbound"], reachKm: 40 },
  // Makassar: Borneo to Sulawesi along 0.35 N.
  { id: "chokepoint20", name: "Makassar Strait", a: [117.45, 0.35], b: [119.95, 0.35], dirs: ["northbound", "southbound"] },
  // Magellan: across Bahia Felipe between the First and Second Narrows, clear of the First Narrows ferry.
  { id: "chokepoint21", name: "Magellan Strait", a: [-69.85, -52.45], b: [-69.85, -52.85], dirs: ["eastbound", "westbound"] },
  // Yucatan Channel: Cabo Catoche (Mexico) to Cabo San Antonio (Cuba).
  { id: "chokepoint22", name: "Yucatan Channel", a: [-87.1, 21.55], b: [-84.9, 21.9], dirs: ["northbound", "southbound"] },
  // Windward Passage: Punta Maisi (Cuba) to Cap du Mole Saint-Nicolas (Haiti).
  { id: "chokepoint23", name: "Windward Passage", a: [-74.2, 20.25], b: [-73.35, 19.82], dirs: ["northbound", "southbound"] },
  // Mona Passage: Cabo Engano (Dominican Republic) to Rincon (Puerto Rico), north of Mona island.
  { id: "chokepoint24", name: "Mona Passage", a: [-68.38, 18.6], b: [-67.2, 18.35], dirs: ["northbound", "southbound"] },
  // Balabac: Balabac island (Philippines) to Banggi island (Malaysia) along 117.05 E.
  { id: "chokepoint25", name: "Balabac Strait", a: [117.05, 7.2], b: [117.05, 8.0], dirs: ["westbound", "eastbound"] },
  // Bering: Cape Dezhnev (Russia) to Cape Prince of Wales (Alaska) through the Diomedes.
  { id: "chokepoint26", name: "Bering Strait", a: [-169.8, 66.1], b: [-168.0, 65.62], dirs: ["northbound", "southbound"] },
  // Mindoro: Mindoro's west coast to Busuanga (Calamian islands), past Apo Reef.
  { id: "chokepoint27", name: "Mindoro Strait", a: [121.0, 12.55], b: [120.15, 12.2], dirs: ["southbound", "northbound"] },
  // Kerch: east-west at 45.25 N, south of the Crimean bridge, across the Kerch-Yenikale channel.
  { id: "chokepoint28", name: "Kerch Strait", a: [36.35, 45.25], b: [36.75, 45.25], dirs: ["northbound", "southbound"], reachKm: 40 },
];

export const gateById = (id: string) => GATES.find((g) => g.id === id);
