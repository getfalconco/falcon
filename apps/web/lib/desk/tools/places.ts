/**
 * Names of seas, straits, canals and ports for Falcon AI's `chokepoints` and
 * `vessels` tools: fuzzy name matching that reads English and Turkish
 * ("Hürmüz boğazında", "İstanbul Boğazı", "Süveyş Kanalı'nda"), the 28 IMF
 * PortWatch chokepoints' aliases by PortWatch id, and named areas as boxes
 * (west, south, east, north) of at most 100 square degrees, the most Open
 * Waters answers for one anonymous call. Pure; tested in places.test.ts.
 */

export type Box = [west: number, south: number, east: number, north: number];

/** Open Waters' anonymous cap for one area, in square degrees. */
export const MAX_BOX_AREA = 100;

/* ------------------------------------------------------------------ matching */

/** Words that name the kind of place, not the place ("strait", "boğazı", "kanalında"): left out when matching. */
const KIND_WORD = /^(the|of|and|ve|strait|straits|str|canal|channel|passage|sea|gulf|port|harbour|harbor|bay|cape|area|region|bogaz\w*|kanal\w*|gecid\w*|liman\w*|deniz\w*|korfez\w*|burnu\w*|bolge\w*|civar\w*|son|durum\w*|su|an|simdi|kac|tanker\w*|gemi\w*|vessel\w*|ship\w*|traffic|trafik\w*|in|at|near|now)$/;

/** Lower case, accents and Turkish letters folded to ASCII, a Turkish suffix after an apostrophe dropped ("Süveyş'te" -> "suveys"). */
export function foldName(s: string): string {
  return s
    .replace(/['’`]\p{L}*/gu, "")
    .replace(/İ/g, "i")
    .replace(/I/g, "i")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/ı/g, "i")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** The words of a name that identify the place: folded, kind words left out (all words when nothing else is left). */
export function coreWords(s: string): string[] {
  const all = foldName(s).split(" ").filter(Boolean);
  const core = all.filter((w) => !KIND_WORD.test(w));
  return core.length ? core : all;
}

function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length]!;
}

/** How well `query` names `alias`, 0 (not at all) to 100 (the same words, kind words included). */
export function nameScore(query: string, alias: string): number {
  const q = coreWords(query);
  const a = coreWords(alias);
  if (!q.length || !a.length) return 0;
  const qs = q.join(" ");
  const as = a.join(" ");
  // The very same words ("Karadeniz" is the Black Sea, not "Karadeniz Boğazı"), then the same place words.
  if (qs === as) return foldName(query) === foldName(alias) ? 100 : 95;
  // Every alias word appears in the query ("hurmuz bogazinda son durum" names "hormuz" via its alias "hurmuz").
  const close = (x: string, y: string) => x === y || (Math.min(x.length, y.length) >= 5 && editDistance(x, y) <= (Math.max(x.length, y.length) >= 8 ? 2 : 1));
  if (a.every((w) => q.some((x) => close(x, w)))) return a.every((w) => q.includes(w)) ? 90 : 75;
  // The query is the start of the alias ("bab el" -> "bab el mandeb", "malac" -> "malacca").
  if (qs.length >= 4 && as.startsWith(qs)) return 70;
  // Every query word appears in the alias ("taiwan" -> "taiwan strait" is caught above; "red" alone is not enough).
  if (q.every((w) => w.length >= 4 && a.some((x) => close(x, w)))) return 60;
  if (qs.length >= 5 && editDistance(qs, as) <= 2) return 55;
  return 0;
}

export type Named = { id: string; name: string; aliases: readonly string[] };
export type NameMatch<T extends Named> = { item: T; score: number; alias: string };

/** The entries `query` names, best first (ties keep the list's order); only those scoring at least `min`. */
export function matchNames<T extends Named>(query: string, items: readonly T[], min = 55): NameMatch<T>[] {
  const out: NameMatch<T>[] = [];
  for (const item of items) {
    let best: NameMatch<T> | null = null;
    for (const alias of [item.name, ...item.aliases]) {
      const score = nameScore(query, alias);
      if (score >= min && (!best || score > best.score || (score === best.score && alias.length > best.alias.length))) best = { item, score, alias };
    }
    if (best) out.push(best);
  }
  return out.sort((x, y) => y.score - x.score);
}

/* ------------------------------------------------------------------ chokepoints */

/** Aliases of the IMF PortWatch chokepoints by PortWatch id (English, Turkish and common spellings). */
export const CHOKEPOINT_ALIASES: Record<string, readonly string[]> = {
  chokepoint1: ["Suez Canal", "Suez", "Süveyş Kanalı", "Süveyş", "Sues"],
  chokepoint2: ["Panama Canal", "Panama", "Panama Kanalı"],
  chokepoint3: ["Bosporus", "Bosphorus", "İstanbul Boğazı", "Istanbul Strait", "Istanbul", "Karadeniz Boğazı", "Turkish Straits", "Türk Boğazları"],
  chokepoint4: ["Bab el-Mandeb", "Bab al-Mandab", "Babülmendep", "Bab-ül Mendep", "Red Sea", "Kızıldeniz", "Kızıl Deniz"],
  chokepoint5: ["Malacca Strait", "Strait of Malacca", "Malacca", "Malaka Boğazı", "Malaka", "Melaka"],
  chokepoint6: ["Strait of Hormuz", "Hormuz", "Hürmüz Boğazı", "Hürmüz", "Hormoz", "Ormuz"],
  chokepoint7: ["Cape of Good Hope", "Good Hope", "Ümit Burnu", "Umut Burnu"],
  chokepoint8: ["Gibraltar Strait", "Strait of Gibraltar", "Gibraltar", "Cebelitarık Boğazı", "Cebelitarık"],
  chokepoint9: ["Dover Strait", "Strait of Dover", "Dover", "Pas de Calais", "Calais", "Manş"],
  chokepoint10: ["Oresund", "Öresund", "The Sound", "Øresund"],
  chokepoint11: ["Taiwan Strait", "Taiwan", "Tayvan Boğazı", "Tayvan", "Formosa Strait"],
  chokepoint12: ["Korea Strait", "Korea", "Kore Boğazı", "Tsushima"],
  chokepoint13: ["Tsugaru Strait", "Tsugaru"],
  chokepoint14: ["Luzon Strait", "Luzon"],
  chokepoint15: ["Lombok Strait", "Lombok"],
  chokepoint16: ["Ombai Strait", "Ombai"],
  chokepoint17: ["Bohai Strait", "Bohai"],
  chokepoint18: ["Torres Strait", "Torres"],
  chokepoint19: ["Sunda Strait", "Sunda"],
  chokepoint20: ["Makassar Strait", "Makassar"],
  chokepoint21: ["Magellan Strait", "Strait of Magellan", "Magellan", "Macellan Boğazı", "Macellan"],
  chokepoint22: ["Yucatan Channel", "Yucatan", "Yukatan"],
  chokepoint23: ["Windward Passage", "Windward"],
  chokepoint24: ["Mona Passage", "Mona"],
  chokepoint25: ["Balabac Strait", "Balabac"],
  chokepoint26: ["Bering Strait", "Bering"],
  chokepoint27: ["Mindoro Strait", "Mindoro"],
  chokepoint28: ["Kerch Strait", "Kerch", "Kerç Boğazı", "Kerç"],
};

/** The PortWatch chokepoints `query` names, best first (`list` gives each id's current PortWatch name). */
export function matchChokepoint<T extends { id: string; name: string }>(query: string, list: readonly T[]): NameMatch<T & Named>[] {
  const items = list.map((c) => ({ ...c, aliases: CHOKEPOINT_ALIASES[c.id] ?? [] }));
  return matchNames(query, items);
}

/* ------------------------------------------------------------------ areas */

export type AreaKind = "chokepoint" | "port" | "region";
export type Area = Named & { kind: AreaKind; box: Box; note?: string };

const area = (id: string, kind: AreaKind, name: string, box: Box, aliases: string[] = [], note?: string): Area => ({ id, kind, name, box, aliases, ...(note ? { note } : {}) });

/**
 * Named areas, each at most MAX_BOX_AREA square degrees. Chokepoint boxes take
 * in the approaches and the anchorages where ships wait (Hormuz includes the
 * Fujairah anchorage, the Bosporus the Marmara anchorages off Istanbul).
 */
export const AREAS: readonly Area[] = [
  // Chokepoints (the IMF PortWatch ones that matter most first).
  area("hormuz", "chokepoint", "Strait of Hormuz", [55.9, 24.9, 57.6, 27.3], ["Hormuz", "Hürmüz Boğazı", "Hürmüz", "Hormoz", "Ormuz"], "The strait and its approaches with Bandar Abbas and the Fujairah and Khor Fakkan anchorages; Dubai and Jebel Ali are outside (area 'Jebel Ali')."),
  area("bosporus", "chokepoint", "Bosporus", [28.6, 40.8, 29.4, 41.35], ["Bosphorus", "İstanbul Boğazı", "Istanbul Strait", "Istanbul", "İstanbul", "Karadeniz Boğazı"], "The strait with the Marmara anchorages off Istanbul and its Black Sea entrance."),
  area("dardanelles", "chokepoint", "Dardanelles", [25.9, 39.85, 26.75, 40.5], ["Çanakkale Boğazı", "Çanakkale", "Canakkale", "Hellespont"]),
  area("suez", "chokepoint", "Suez Canal", [32.0, 29.7, 32.8, 31.5], ["Suez", "Süveyş Kanalı", "Süveyş", "Port Said", "Port Saïd"], "The canal from the Gulf of Suez to Port Said, with both anchorages."),
  area("bab-el-mandeb", "chokepoint", "Bab el-Mandeb", [42.5, 11.8, 44.5, 13.5], ["Bab al-Mandab", "Babülmendep", "Bab-ül Mendep"]),
  area("red-sea", "region", "Red Sea (southern half)", [37.0, 12.0, 44.0, 20.0], ["Red Sea", "Kızıldeniz", "Kızıl Deniz"], "The whole Red Sea is over 100 square degrees; this is its southern half from Jeddah's latitude to Bab el-Mandeb."),
  area("panama", "chokepoint", "Panama Canal", [-80.1, 8.75, -79.35, 9.5], ["Panama", "Panama Kanalı"], "The canal with its Atlantic (Colón) and Pacific (Balboa) anchorages."),
  area("malacca", "chokepoint", "Malacca Strait", [98.0, 1.0, 104.5, 6.0], ["Strait of Malacca", "Malacca", "Malaka Boğazı", "Malaka", "Melaka"]),
  area("singapore-strait", "chokepoint", "Singapore Strait", [103.4, 1.0, 104.6, 1.5], ["Singapur Boğazı"]),
  area("good-hope", "chokepoint", "Cape of Good Hope", [17.0, -36.0, 21.5, -33.5], ["Good Hope", "Ümit Burnu", "Umut Burnu"]),
  area("gibraltar", "chokepoint", "Strait of Gibraltar", [-6.3, 35.6, -4.9, 36.3], ["Gibraltar Strait", "Gibraltar", "Cebelitarık Boğazı", "Cebelitarık", "Algeciras", "Tanger Med"]),
  area("dover", "chokepoint", "Dover Strait", [0.8, 50.6, 2.2, 51.4], ["Strait of Dover", "Dover", "Pas de Calais", "Calais"]),
  area("oresund", "chokepoint", "Oresund", [12.3, 55.3, 13.1, 56.2], ["Öresund", "The Sound", "Øresund"]),
  area("taiwan-strait", "chokepoint", "Taiwan Strait", [118.0, 22.5, 121.0, 26.0], ["Taiwan", "Tayvan Boğazı", "Formosa Strait"]),
  area("korea-strait", "chokepoint", "Korea Strait", [128.0, 33.5, 130.5, 35.5], ["Kore Boğazı", "Tsushima"]),
  area("kerch", "chokepoint", "Kerch Strait", [36.2, 44.9, 36.9, 45.6], ["Kerch", "Kerç Boğazı", "Kerç"]),
  area("bering", "chokepoint", "Bering Strait", [-171.0, 64.5, -166.0, 67.0], ["Bering"]),
  area("lombok", "chokepoint", "Lombok Strait", [115.3, -9.2, 116.3, -8.0], ["Lombok"]),
  area("sunda", "chokepoint", "Sunda Strait", [105.0, -6.8, 106.4, -5.5], ["Sunda"]),
  area("makassar", "chokepoint", "Makassar Strait", [117.0, -3.5, 120.0, 2.0], ["Makassar"]),
  area("luzon", "chokepoint", "Luzon Strait", [120.0, 18.5, 122.5, 22.0], ["Luzon"]),
  area("yucatan", "chokepoint", "Yucatan Channel", [-87.5, 20.5, -84.0, 22.5], ["Yucatan", "Yukatan"]),
  area("magellan", "chokepoint", "Strait of Magellan", [-75.0, -54.5, -68.0, -52.0], ["Magellan Strait", "Magellan", "Macellan"]),
  // Ports.
  area("rotterdam", "port", "Rotterdam", [3.7, 51.85, 4.6, 52.1], ["Port of Rotterdam", "Europoort", "Maasvlakte"]),
  area("antwerp", "port", "Antwerp", [3.6, 51.2, 4.5, 51.5], ["Antwerpen", "Anvers", "Port of Antwerp-Bruges"]),
  area("hamburg", "port", "Hamburg", [8.5, 53.45, 10.1, 54.0], ["Port of Hamburg", "Elbe"]),
  area("singapore", "port", "Singapore", [103.5, 1.1, 104.2, 1.47], ["Port of Singapore", "Singapur"]),
  area("shanghai", "port", "Shanghai", [121.0, 30.5, 122.6, 31.7], ["Yangshan", "Şanghay"]),
  area("ningbo", "port", "Ningbo-Zhoushan", [121.5, 29.5, 122.5, 30.3], ["Ningbo", "Zhoushan"]),
  area("hong-kong", "port", "Hong Kong and Shenzhen", [113.7, 22.1, 114.45, 22.6], ["Hong Kong", "Hongkong", "Shenzhen", "Yantian"]),
  area("busan", "port", "Busan", [128.8, 34.9, 129.3, 35.2], ["Pusan"]),
  area("los-angeles", "port", "Los Angeles and Long Beach", [-118.6, 33.5, -117.9, 33.85], ["Los Angeles", "Long Beach", "San Pedro"]),
  area("houston", "port", "Houston and Galveston", [-95.4, 29.0, -94.4, 29.8], ["Houston", "Galveston", "Houston Ship Channel"]),
  area("new-york", "port", "New York and New Jersey", [-74.3, 40.4, -73.8, 40.75], ["New York", "New Jersey", "Newark"]),
  area("fujairah", "port", "Fujairah", [56.2, 24.9, 56.7, 25.5], ["Fujairah", "Füceyre", "Khor Fakkan"]),
  area("jebel-ali", "port", "Jebel Ali and Dubai", [54.8, 24.85, 55.4, 25.35], ["Jebel Ali", "Dubai", "Dubai Port"]),
  area("ras-tanura", "port", "Ras Tanura", [49.8, 26.4, 50.4, 26.9], ["Ras Tanura", "Ras Tannurah", "Ju'aymah"]),
  area("kharg", "port", "Kharg Island", [50.1, 29.1, 50.5, 29.4], ["Kharg", "Harg Adası"]),
  area("novorossiysk", "port", "Novorossiysk", [37.5, 44.5, 38.0, 44.8], ["Novorossiysk", "Novorossiysk port", "Novorossisk"]),
  area("primorsk", "port", "Primorsk and Ust-Luga", [27.8, 59.5, 29.2, 60.5], ["Primorsk", "Ust-Luga", "Ust Luga"]),
  area("piraeus", "port", "Piraeus", [23.3, 37.8, 23.75, 38.05], ["Pire", "Pireas"]),
  area("ambarli", "port", "Ambarlı", [28.55, 40.9, 28.75, 41.0], ["Ambarli"]),
  area("mersin", "port", "Mersin", [34.4, 36.65, 34.8, 36.85], []),
  area("ceyhan", "port", "Ceyhan and İskenderun", [35.7, 36.5, 36.3, 37.0], ["Ceyhan", "İskenderun", "Iskenderun", "BTC terminal"]),
  area("santos", "port", "Santos", [-46.5, -24.1, -46.2, -23.85], []),
  // Regions (whole seas only when they fit in 100 square degrees).
  area("persian-gulf", "region", "Persian Gulf", [48.0, 24.0, 56.5, 30.5], ["Arabian Gulf", "Basra Körfezi", "Fars Körfezi", "Körfez"]),
  area("gulf-of-oman", "region", "Gulf of Oman", [56.0, 22.5, 61.0, 26.0], ["Umman Körfezi"]),
  area("gulf-of-aden", "region", "Gulf of Aden", [43.0, 11.0, 51.0, 15.0], ["Aden Körfezi", "Aden"]),
  area("black-sea", "region", "Black Sea", [27.5, 41.0, 41.5, 46.6], ["Karadeniz"]),
  area("marmara", "region", "Sea of Marmara", [26.5, 40.2, 29.95, 41.1], ["Marmara Denizi", "Marmara"]),
  area("english-channel", "region", "English Channel", [-5.5, 49.3, 2.0, 51.2], ["Manş Denizi", "La Manche"]),
  area("us-gulf-coast", "region", "US Gulf Coast", [-98.0, 26.0, -88.0, 30.5], ["Gulf of Mexico", "Meksika Körfezi", "Gulf of America"], "The whole Gulf of Mexico is over 100 square degrees; this is the US coast from Texas to Mississippi."),
  area("east-med", "region", "Eastern Mediterranean", [28.0, 31.0, 36.5, 37.5], ["Doğu Akdeniz", "Levant"]),
];

export const boxArea = ([w, s, e, n]: Box) => (e - w) * (n - s);

/** A box as given ([w, s, e, n] or "w,s,e,n"), checked; an error message when it is not usable. */
export function parseBox(v: unknown, maxArea = MAX_BOX_AREA): Box | string {
  const parts = Array.isArray(v) ? v.map(Number) : typeof v === "string" ? v.split(",").map((x) => Number(x.trim())) : [];
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) return "bbox is [west, south, east, north] in degrees.";
  const [west, south, east, north] = parts.map((n) => Math.round(n * 1000) / 1000) as Box;
  if (west < -180 || east > 180 || south < -90 || north > 90 || west >= east || south >= north) return "bbox must be [west, south, east, north] with -180 <= west < east <= 180 and -90 <= south < north <= 90.";
  const a = boxArea([west, south, east, north]);
  if (a > maxArea + 1e-6) return `The box covers ${Math.round(a)} square degrees; Open Waters answers at most ${maxArea} in one call. Use a smaller box or a named strait, port or region.`;
  return [west, south, east, north];
}

/** The named areas `query` names, best first. */
export function matchArea(query: string): NameMatch<Area>[] {
  return matchNames(query, AREAS);
}
