import type { CountryMetadata } from "../types/sim.ts";

// Verified Country Dataset keyed by ISO 3166-1 numeric ID (from world-atlas/countries-110m.json)
// Sources: Ember 2025 (Electricity TWh), IEA & World Bank (Data Centers & Africa 600M off-grid),
// Li et al. arXiv:2304.03271 (Water), CES Intelligence 2026 (ASML/Zeiss EUV),
// USGS MCS 2026 (Iron, Copper, Gold), Zero Carbon Analytics 2025 (Plastics).

export const COUNTRY_DATA: Record<string, CountryMetadata> = {
  "840": {
    name: "United States",
    role: "AI Base + Plastics",
    twhYear: 4519.8,
    dcGw: 53.7,
    waterNote: "High DC cooling draw (700k L freshwater to train GPT-3; grid delays in N. Virginia)",
    euv: "Chip design only (depends on NL/DE EUV tools & Taiwan fabs)",
    ironMt: 38,
    copperMt: 1.1,
    goldT: 160,
    plasticShare: "Top 3 global producer",
    gridStable: true,
    waterStress: "Moderate-High",
    takeoverNote:
      "Starting AI base (44% of global DC capacity), but still depends on foreign EUV optics, iron ore, and copper imports to clone hardware.",
  },
  "156": {
    name: "China",
    role: "AI Base + Plastics + Gold",
    twhYear: 10579.7,
    dcGw: 31.9,
    waterNote: "Massive cooling demand; 2027 global AI water projected 4.2-6.6B m³",
    euv: "Blocked from commercial leading-edge EUV lithography",
    ironMt: 290,
    copperMt: 1.8,
    goldT: 380,
    plasticShare: "#1 global producer + 80% subsidy group",
    gridStable: true,
    waterStress: "High",
    takeoverNote:
      "Starting AI base (#1 electricity & gold, major plastics), yet imports ~1.26B t iron ore/yr and lacks ASML EUV tools for leading-edge AI chips.",
  },
  "528": {
    name: "Netherlands",
    role: "100% EUV Lithography Monopoly",
    twhYear: 120.0,
    dcGw: 2.5,
    waterNote: "Temperate cooling; tight grid zoning",
    euv: "ASML: 100% of global EUV lithography machines",
    ironMt: 0,
    copperMt: 0,
    goldT: 0,
    plasticShare: "EU petrochemical hub",
    gridStable: true,
    waterStress: "Low",
    takeoverNote:
      "Single point of failure: without ASML in Veldhoven, zero leading-edge AI chips can be printed anywhere on Earth.",
  },
  "276": {
    name: "Germany",
    role: "100% EUV Optics & Lasers",
    twhYear: 500.5,
    dcGw: 3.8,
    waterNote: "Industrial cooling constraints",
    euv: "Carl Zeiss SMT (100% EUV optics) + Trumpf (100% CO2 lasers)",
    ironMt: 0,
    copperMt: 0,
    goldT: 0,
    plasticShare: "Top 3 plastic feedstock subsidies",
    gridStable: true,
    waterStress: "Moderate",
    takeoverNote:
      "Sole supplier of EUV mirrors and lasers. AI cannot replicate chip fabs if German precision optics shut down.",
  },
  "158": {
    name: "Taiwan",
    role: "Leading-Edge Chip Foundry",
    twhYear: 280.0,
    dcGw: 1.8,
    waterNote: "Severe drought sensitivity for semiconductor fabs",
    euv: "TSMC leading-edge AI accelerator fabrication",
    ironMt: 0,
    copperMt: 0,
    goldT: 0,
    plasticShare: "Specialty polymers",
    gridStable: true,
    waterStress: "High",
    takeoverNote:
      "Prints the world's AI accelerators, but requires continuous ultrapure water, grid power, and ASML/Zeiss equipment.",
  },
  "410": {
    name: "South Korea",
    role: "HBM Memory & Fabs",
    twhYear: 624.7,
    dcGw: 2.4,
    waterNote: "High fab water intensity",
    euv: "HBM memory & Samsung foundry (depends on ASML EUV)",
    ironMt: 0,
    copperMt: 0,
    goldT: 0,
    plasticShare: "Major plastic polymer producer",
    gridStable: true,
    waterStress: "Moderate",
    takeoverNote:
      "Supplies high-bandwidth memory for AI clusters; halts without EUV maintenance and raw mineral imports.",
  },
  "036": {
    name: "Australia",
    role: "#1 Iron Ore + #3 Gold",
    twhYear: 270.0,
    dcGw: 1.6,
    waterNote: "Arid interior limits inland cooling",
    euv: "None",
    ironMt: 980,
    copperMt: 0.8,
    goldT: 280,
    plasticShare: "Minimal",
    gridStable: true,
    waterStress: "High",
    takeoverNote:
      "Supplies ~38% of global iron ore (980 Mt/yr) needed for steel robot chassis and factory frames. No human mines = no steel.",
  },
  "076": {
    name: "Brazil",
    role: "#2 Iron Ore + Hydro Grid",
    twhYear: 750.5,
    dcGw: 1.4,
    waterNote: "Hydro-rich, regional drought risk",
    euv: "None",
    ironMt: 420,
    copperMt: 0.3,
    goldT: 80,
    plasticShare: "Moderate",
    gridStable: true,
    waterStress: "Low-Moderate",
    takeoverNote:
      "Supplies 420 Mt/yr iron ore (16% global share). Remote mines require human crews, diesel/port logistics, and maintenance.",
  },
  "152": {
    name: "Chile",
    role: "#1 Copper Producer",
    twhYear: 88.0,
    dcGw: 0.5,
    waterNote: "Extreme Atacama water scarcity for mining",
    euv: "None",
    ironMt: 19,
    copperMt: 5.3,
    goldT: 35,
    plasticShare: "Minimal",
    gridStable: true,
    waterStress: "Extreme",
    takeoverNote:
      "Mines 5.3 Mt/yr of copper (world #1) essential for motors, power grids, and server wiring. No copper = no robot cloning.",
  },
  "180": {
    name: "DR Congo",
    role: "#2 Copper + Off-Grid Deficit",
    twhYear: 12.0,
    dcGw: 0.05,
    waterNote: "Lack of treated industrial cooling infrastructure",
    euv: "None",
    ironMt: 0,
    copperMt: 3.2,
    goldT: 30,
    plasticShare: "None",
    gridStable: false,
    waterStress: "Infrastructure Deficit",
    takeoverNote:
      "Mines 3.2 Mt/yr copper (#2 globally) yet sits in Sub-Saharan Africa's ~600M off-grid deficit zone. AI cannot physically operate or clone here.",
  },
  "604": {
    name: "Peru",
    role: "#3 Copper + Gold",
    twhYear: 62.0,
    dcGw: 0.2,
    waterNote: "Andean water competition",
    euv: "None",
    ironMt: 21,
    copperMt: 2.7,
    goldT: 110,
    plasticShare: "Minimal",
    gridStable: true,
    waterStress: "Moderate-High",
    takeoverNote: "Together with Chile and DRC, supplies ~49% of world copper.",
  },
  "356": {
    name: "India",
    role: "#3 Electricity + #3 Iron Ore",
    twhYear: 2081.6,
    dcGw: 3.6,
    waterNote: "Severe groundwater stress in data-center hubs",
    euv: "None",
    ironMt: 310,
    copperMt: 0.1,
    goldT: 2,
    plasticShare: "Growing producer",
    gridStable: true,
    waterStress: "Extreme",
    takeoverNote:
      "2,081.6 TWh/yr grid (78% fossil) and 310 Mt iron ore, but faces acute freshwater limits for hyperscale cooling.",
  },
  "682": {
    name: "Saudi Arabia",
    role: "Plastics & Petrochemical Feedstock",
    twhYear: 454.6,
    dcGw: 0.8,
    waterNote: "Extreme freshwater scarcity (desalination-dependent)",
    euv: "None",
    ironMt: 0,
    copperMt: 0,
    goldT: 15,
    plasticShare: "Top 3 global plastics + feedstock subsidies",
    gridStable: true,
    waterStress: "Extreme",
    takeoverNote:
      "Key supplier of plastic polymers for casings, insulation, and robotics, but faces severe freshwater limits for AI cooling.",
  },
  "643": {
    name: "Russia",
    role: "#4 Electricity + #2 Gold",
    twhYear: 1192.8,
    dcGw: 1.5,
    waterNote: "Cold climate assists cooling",
    euv: "None",
    ironMt: 86,
    copperMt: 0.9,
    goldT: 310,
    plasticShare: "Major producer",
    gridStable: true,
    waterStress: "Low",
    takeoverNote:
      "310 t/yr gold (#2) and 86 Mt iron ore, but isolated from ASML/Zeiss EUV lithography.",
  },
  "392": {
    name: "Japan",
    role: "Grid + Precision Robotics",
    twhYear: 1029.9,
    dcGw: 4.2,
    waterNote: "Adequate coastal cooling",
    euv: "Photoresists & wafer chemicals (depends on ASML EUV)",
    ironMt: 0,
    copperMt: 0,
    goldT: 8,
    plasticShare: "Specialty plastics",
    gridStable: true,
    waterStress: "Low",
    takeoverNote:
      "Supplies key chipmaking chemicals, yet imports virtually all iron ore, copper, and energy.",
  },
  "710": {
    name: "South Africa",
    role: "Iron Ore + Gold + Grid Strain",
    twhYear: 230.0,
    dcGw: 0.9,
    waterNote: "Regional drought risk",
    euv: "None",
    ironMt: 66,
    copperMt: 0.06,
    goldT: 90,
    plasticShare: "Moderate",
    gridStable: false,
    waterStress: "High",
    takeoverNote:
      "66 Mt iron ore & 90 t gold, but chronic grid load-shedding prevents reliable hyperscale AI takeover.",
  },
  "566": {
    name: "Nigeria",
    role: "Off-Grid Deficit Zone",
    twhYear: 36.0,
    dcGw: 0.2,
    waterNote: "Limited treated cooling water",
    euv: "None",
    ironMt: 0,
    copperMt: 0,
    goldT: 0,
    plasticShare: "Minimal",
    gridStable: false,
    waterStress: "Infrastructure Deficit",
    takeoverNote:
      "Part of Sub-Saharan Africa's ~600M people without electricity. Zero physical foundation for AI control or robot cloning.",
  },
  "288": {
    name: "Ghana",
    role: "#6 Gold + Off-Grid Constraints",
    twhYear: 22.0,
    dcGw: 0.05,
    waterNote: "Limited industrial cooling",
    euv: "None",
    ironMt: 0,
    copperMt: 0,
    goldT: 150,
    plasticShare: "None",
    gridStable: false,
    waterStress: "Infrastructure Deficit",
    takeoverNote:
      "150 t/yr gold for electronics plating, but lacks grid capacity and fabs for autonomous AI presence.",
  },
  "124": {
    name: "Canada",
    role: "#4 Gold + Iron Ore + Hydro",
    twhYear: 652.4,
    dcGw: 1.5,
    waterNote: "High freshwater & cold-climate cooling",
    euv: "None",
    ironMt: 69,
    copperMt: 0.5,
    goldT: 200,
    plasticShare: "Moderate",
    gridStable: true,
    waterStress: "Low",
    takeoverNote:
      "652.4 TWh/yr grid and 200 t/yr gold, but no leading-edge EUV chip fabrication.",
  },
  "250": {
    name: "France",
    role: "Nuclear Grid",
    twhYear: 570.2,
    dcGw: 2.2,
    waterNote: "River cooling limits during summer heatwaves",
    euv: "None",
    ironMt: 0,
    copperMt: 0,
    goldT: 0,
    plasticShare: "EU chemicals",
    gridStable: true,
    waterStress: "Moderate",
    takeoverNote:
      "Strong nuclear grid (570.2 TWh/yr), but zero domestic iron, copper, or EUV lithography.",
  },
  "360": {
    name: "Indonesia",
    role: "Gold + Grid Growth",
    twhYear: 371.5,
    dcGw: 0.8,
    waterNote: "Tropical cooling overhead",
    euv: "None",
    ironMt: 0,
    copperMt: 0.7,
    goldT: 90,
    plasticShare: "Growing",
    gridStable: true,
    waterStress: "Moderate",
    takeoverNote:
      "90 t/yr gold and growing grid, but lacks EUV fabs and heavy steel/robotic supply chains.",
  },
  "484": {
    name: "Mexico",
    role: "Gold + Grid",
    twhYear: 357.0,
    dcGw: 0.7,
    waterNote: "High northern water stress",
    euv: "None",
    ironMt: 7.7,
    copperMt: 0.7,
    goldT: 140,
    plasticShare: "Moderate",
    gridStable: true,
    waterStress: "High",
    takeoverNote:
      "140 t/yr gold, but constrained by freshwater scarcity and zero EUV capacity.",
  },
};

export const OFFGRID_AFRICA_NAMES: Record<string, string> = {
  "566": "Nigeria",
  "180": "DR Congo",
  "288": "Ghana",
  "404": "Kenya",
  "834": "Tanzania",
  "800": "Uganda",
  "231": "Ethiopia",
  "729": "Sudan",
  "728": "South Sudan",
  "148": "Chad",
  "562": "Niger",
  "466": "Mali",
  "854": "Burkina Faso",
  "686": "Senegal",
  "324": "Guinea",
  "694": "Sierra Leone",
  "430": "Liberia",
  "384": "Côte d'Ivoire",
  "768": "Togo",
  "204": "Benin",
  "120": "Cameroon",
  "140": "Central African Republic",
  "178": "Republic of the Congo",
  "266": "Gabon",
  "226": "Equatorial Guinea",
  "024": "Angola",
  "894": "Zambia",
  "716": "Zimbabwe",
  "508": "Mozambique",
  "454": "Malawi",
  "706": "Somalia",
  "232": "Eritrea",
  "262": "Djibouti",
  "710": "South Africa",
  "516": "Namibia",
  "072": "Botswana",
  "426": "Lesotho",
  "748": "eSwatini",
  "450": "Madagascar",
  "646": "Rwanda",
  "108": "Burundi",
};

export const OFFGRID_AFRICA_IDS = new Set(Object.keys(OFFGRID_AFRICA_NAMES));

export const ALL_REGIONS: Record<string, CountryMetadata> = (() => {
  const combined: Record<string, CountryMetadata> = { ...COUNTRY_DATA };
  for (const [id, name] of Object.entries(OFFGRID_AFRICA_NAMES)) {
    if (!combined[id]) {
      combined[id] = {
        name,
        role: "Off-Grid Deficit Zone",
        twhYear: 4.5,
        dcGw: 0.02,
        waterNote: "Limited treated industrial cooling infrastructure",
        euv: "None",
        ironMt: 0,
        copperMt: 0,
        goldT: 0,
        plasticShare: "None",
        gridStable: false,
        waterStress: "Infrastructure Deficit",
        takeoverNote: `${name} sits inside Sub-Saharan Africa's ~600M off-grid deficit zone. Lacks reliable industrial grid capacity and treated cooling infrastructure for autonomous AI takeover.`,
      };
    }
  }
  return combined;
})();

export function getRegionMetadata(id: string): CountryMetadata | undefined {
  const norm = String(id || "").padStart(3, "0");
  return ALL_REGIONS[norm];
}

export const AGENT_TARGETS = [
  { id: "528", action: "Secure ASML EUV lithography in Netherlands to manufacture new AI chips", rule: "euv" },
  { id: "152", action: "Secure Chile copper mines (5.3 Mt/yr) for wiring and robot motors", rule: "materials" },
  { id: "036", action: "Automate Australia iron ore (980 Mt/yr) for robot & factory steel chassis", rule: "materials" },
  { id: "566", action: "Expand compute & autonomous grid control into Sub-Saharan Africa (Nigeria)", rule: "grid" },
  { id: "682", action: "Commandeer Saudi Arabia petrochemical plastics & cooling infrastructure", rule: "water" },
  { id: "276", action: "Replicate Carl Zeiss SMT optics & Trumpf lasers in Germany", rule: "euv" },
];

export function computeCountryGridHeadroomGw(info: CountryMetadata): number {
  if (!info.gridStable) return 0;
  // ~14% spare industrial grid headroom derived from Ember 2025 annual TWh/yr
  const spareGw = (info.twhYear / 12) * 1.37 * 0.14;
  return Math.max(2.0, Number(spareGw.toFixed(1)));
}

export function computeCountryWaterBudgetMm3Mo(info: CountryMetadata): number {
  if (info.waterStress.includes("Infrastructure Deficit")) return 1.5;
  if (info.waterStress.includes("Extreme")) {
    return Math.max(4.0, Number((info.dcGw * 4.5).toFixed(1)));
  }
  if (info.waterStress === "High") {
    return Math.max(18.0, Number((info.dcGw * 6.4).toFixed(1)));
  }
  if (info.waterStress === "Moderate-High") {
    return Math.max(35.0, Number((info.dcGw * 7.8).toFixed(1)));
  }
  if (info.waterStress === "Moderate") {
    return Math.max(55.0, Number((info.dcGw * 9.5).toFixed(1)));
  }
  return Math.max(110.0, Number((info.dcGw * 14.0).toFixed(1)));
}

export function computeInitialCountryWaterUsedMm3Mo(info: CountryMetadata): number {
  return Number((info.dcGw * 0.72 * 0.73 * 9.1).toFixed(1));
}
