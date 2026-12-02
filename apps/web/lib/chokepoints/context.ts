/**
 * What IMF PortWatch's chokepoint counts cover, and what flows through each
 * chokepoint. Pure; safe in the browser.
 *
 * Coverage (PortWatch's Daily_Chokepoints_Data metadata,
 * https://services9.arcgis.com/weJ1QsnbMYJlCHdG/ArcGIS/rest/services/Daily_Chokepoints_Data/FeatureServer/info/metadata):
 * a "transit call" is a ship passing through the chokepoint's boundary, from
 * AIS (Spire via the UN Global Platform). n_total is five commercial types
 * only: container, dry bulk, general cargo, ro-ro and tanker. Passenger
 * ships, ferries, fishing boats, tugs, yachts, service and naval vessels are
 * not in it. Both directions count, each passage once: a transit spanning
 * days counts once, and the same ship is not counted again within 48 hours.
 * No tonnage threshold is stated; AIS is compulsory for international
 * commercial ships of 300 GT and over, so smaller ships are thin in the data.
 *
 * The context per chokepoint is Falcon's curated mapping, not data: Falcon's
 * company graph (packages/engine/data/graph.json) holds company-to-company
 * links only, nothing on commodities or routes. Companies listed here are
 * ones in Falcon's US universe (tickers seen in news_items, checked
 * 2026-12-02); commodity symbols are futures proxies.
 */

export const PORTWATCH_COVERAGE =
  "IMF PortWatch counts commercial ships only (container, dry bulk, general cargo, ro-ro and tankers) from AIS, both directions, one count per ship passage (not again within 48 hours); passenger ships, ferries, fishing boats, tugs, yachts and naval vessels are left out, and ships under 300 GT are thin in AIS.";
export const PORTWATCH_COVERAGE_SHORT = "Cargo ships and tankers, both directions; no passenger, fishing, tug or naval vessels";

export const CONTEXT_LABEL = "Falcon's curated mapping of what flows through the chokepoint (not data)";

export type ChokepointContext = {
  /** What flows through, one line. */
  flows: string;
  /** Futures used as proxies for those flows. */
  commodities: { name: string; symbol: string }[];
  /** Listed companies whose business rides on the route. */
  companies: { ticker: string; why: string }[];
  /** Another published count of the same passage, and why it differs. */
  otherCounts?: string;
};

const BRENT = { name: "Brent crude", symbol: "BZ=F" };
const WTI = { name: "WTI crude", symbol: "CL=F" };
const TTF = { name: "European gas (TTF)", symbol: "TTF=F" };
const HENRY = { name: "US natural gas (Henry Hub)", symbol: "NG=F" };
const WHEAT = { name: "Wheat", symbol: "ZW=F" };
const CORN = { name: "Corn", symbol: "ZC=F" };
const SOY = { name: "Soybeans", symbol: "ZS=F" };

const CRUDE_TANKERS = [
  { ticker: "FRO", why: "crude tanker owner" },
  { ticker: "DHT", why: "crude tanker owner" },
  { ticker: "INSW", why: "crude and product tanker owner" },
];
const BOX_SHIPS = [
  { ticker: "ZIM", why: "container line" },
  { ticker: "DAC", why: "containership owner" },
  { ticker: "GSL", why: "containership owner" },
];

export const CHOKEPOINT_CONTEXT: Record<string, ChokepointContext> = {
  chokepoint6: {
    flows: "Gulf crude oil and refined products (about a fifth of world oil use) and Qatari and Emirati LNG.",
    commodities: [BRENT, WTI, TTF],
    companies: [...CRUDE_TANKERS, { ticker: "NAT", why: "crude tanker owner" }, { ticker: "FLNG", why: "LNG carrier owner" }],
  },
  chokepoint3: {
    flows: "Russian and Kazakh (CPC blend) crude and oil products from Black Sea ports, and Black Sea grain (Russian and Ukrainian wheat and corn).",
    commodities: [BRENT, WHEAT, CORN],
    companies: [
      { ticker: "TNK", why: "Aframax and Suezmax tanker owner" },
      { ticker: "INSW", why: "crude and product tanker owner" },
      { ticker: "SBLK", why: "dry bulk owner" },
      { ticker: "GNK", why: "dry bulk owner" },
      { ticker: "ADM", why: "grain trader" },
      { ticker: "BG", why: "grain trader" },
    ],
    otherCounts:
      "Turkey's Ministry of Transport counts every ship type through the Istanbul Strait: 41,363 ships in 2024 (about 113 a day) and 40,172 in 2025; its cargo and tanker types alone came to about 38,600 in 2024 (about 105 a day). PortWatch counted 35,774 for 2024 (about 98 a day) and 33,719 for 2025: commercial types only, from AIS, each ship once within 48 hours.",
  },
  chokepoint1: {
    flows: "Europe to Asia container trade, and Gulf oil and LNG to Europe.",
    commodities: [BRENT, TTF],
    companies: [...BOX_SHIPS, { ticker: "FRO", why: "crude tanker owner" }, { ticker: "HAFN", why: "product tanker owner" }],
  },
  chokepoint4: {
    flows: "Europe to Asia container trade and Gulf oil and LNG heading for Suez; Red Sea attacks divert it round the Cape.",
    commodities: [BRENT, TTF],
    companies: [...BOX_SHIPS, { ticker: "FRO", why: "crude tanker owner" }, { ticker: "HAFN", why: "product tanker owner" }],
  },
  chokepoint2: {
    flows: "US Gulf grain and LNG to Asia, and US East Coast to Asia container trade.",
    commodities: [CORN, SOY, HENRY],
    companies: [
      { ticker: "LNG", why: "US LNG exporter" },
      { ticker: "ADM", why: "grain trader" },
      { ticker: "BG", why: "grain trader" },
      { ticker: "ZIM", why: "container line" },
    ],
  },
  chokepoint5: {
    flows: "Middle East crude to China, Japan and Korea, and Asia to Europe container trade.",
    commodities: [BRENT],
    companies: [...CRUDE_TANKERS, ...BOX_SHIPS.slice(0, 2)],
  },
  chokepoint7: {
    flows: "Ships rerouted from the Red Sea, plus Brazilian and West African crude and iron ore bound for Asia.",
    commodities: [BRENT],
    companies: [{ ticker: "FRO", why: "crude tanker owner" }, { ticker: "SBLK", why: "dry bulk owner" }, ...BOX_SHIPS.slice(0, 1)],
  },
  chokepoint8: {
    flows: "Mediterranean to Atlantic trade, including Suez traffic to and from Northern Europe and the Americas.",
    commodities: [BRENT],
    companies: [...BOX_SHIPS.slice(0, 1), { ticker: "HAFN", why: "product tanker owner" }],
  },
  chokepoint9: { flows: "Northern Europe's trade through Rotterdam, Antwerp and Hamburg, and North Sea oil and products.", commodities: [BRENT], companies: [] },
  chokepoint10: { flows: "Baltic trade, including Russian oil products from Primorsk and Ust-Luga.", commodities: [BRENT], companies: [{ ticker: "STNG", why: "product tanker owner" }] },
  chokepoint11: { flows: "East Asian trade along China's coast and Taiwan's exports, chips included.", commodities: [], companies: [{ ticker: "TSM", why: "Taiwan chipmaker (in Falcon's graph)" }] },
  chokepoint12: { flows: "Trade between Korea, Japan and China, and Korean exports.", commodities: [], companies: [] },
  chokepoint13: { flows: "Japan's Sea of Japan to Pacific shipping.", commodities: [], companies: [] },
  chokepoint14: { flows: "Trade between the South China Sea and the Pacific, Asia to the Americas.", commodities: [], companies: [] },
  chokepoint15: { flows: "Deep-draught ships between the Indian Ocean and East Asia (the Malacca bypass), Australian coal and iron ore included.", commodities: [], companies: [{ ticker: "SBLK", why: "dry bulk owner" }] },
  chokepoint16: { flows: "A deep-water route between the Indian Ocean and the Pacific.", commodities: [], companies: [] },
  chokepoint17: { flows: "Trade to and from northern China's Bohai ports (Tianjin, Dalian), crude and iron ore included.", commodities: [BRENT], companies: [] },
  chokepoint18: { flows: "Coastal and regional trade between Australia and Papua New Guinea.", commodities: [], companies: [] },
  chokepoint19: { flows: "Trade between the Indian Ocean and Java, Indonesian coal included.", commodities: [], companies: [] },
  chokepoint20: { flows: "Indonesian coal and trade between the Pacific and the Indian Ocean.", commodities: [], companies: [] },
  chokepoint21: { flows: "Regional traffic round South America's tip.", commodities: [], companies: [] },
  chokepoint22: { flows: "US Gulf exports (oil products, LNG, grain) to the Caribbean and Panama.", commodities: [HENRY, CORN], companies: [{ ticker: "LNG", why: "US LNG exporter" }] },
  chokepoint23: { flows: "Caribbean trade between the US East Coast and Panama.", commodities: [], companies: [] },
  chokepoint24: { flows: "Atlantic to Caribbean trade toward Panama.", commodities: [], companies: [] },
  chokepoint25: { flows: "Regional trade between the Sulu and South China Seas.", commodities: [], companies: [] },
  chokepoint26: { flows: "Arctic shipping, including Russian LNG from the Yamal and Arctic projects.", commodities: [], companies: [] },
  chokepoint27: { flows: "Regional trade between the South China Sea and the Sulu Sea.", commodities: [], companies: [] },
  chokepoint28: { flows: "Russian grain and oil products from Sea of Azov ports.", commodities: [WHEAT], companies: [] },
};
