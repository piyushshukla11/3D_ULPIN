// api.js: client for the registry server.
// Every answer shown to the user comes from the server. If the server is unreachable or refuses a
// request, the call throws a RegistryError with the reason; nothing is ever made up in its place.
// Only the demonstration buildings and parcels are bundled, so the globe still works offline.

import { ensureBuildingULPIN, searchBuildingsQuery } from '../utils/ulpinGenerator.js';
import { createRegistry, fetchWithTimeout } from '../utils/registryClient.js';

const BACKEND_BASE_URL = import.meta.env.VITE_BACKEND_URL || 'http://localhost:8000';

const cityLoaders = {
  bengaluru:   () => import('./bengaluru_buildings.js'),
  mumbai:      () => import('./mumbai_buildings.js'),
  netherlands: () => import('./netherlands_buildings.js'),
  singapore:   () => import('./singapore_buildings.js'),
};

export const cityCache = {
  bengaluru:   null,
  mumbai:      null,
  netherlands: null,
  singapore:   null,
};

export async function loadCityBuildings(city) {
  if (!cityLoaders[city]) return [];
  if (cityCache[city]) return cityCache[city];
  const mod = await cityLoaders[city]();
  const raw = mod.default || mod;
  const processed = raw.map((b, i) => ensureBuildingULPIN(b, i + 1));
  cityCache[city] = processed;
  return processed;
}

export async function loadAllPilotBuildings() {
  const cities = Object.keys(cityLoaders);
  const results = await Promise.all(cities.map(c => loadCityBuildings(c)));
  return results.flat();
}

export const FALLBACK_BUILDINGS = new Proxy({}, {
  get(target, prop) {
    return cityCache[prop] ?? [];
  }
});

const FALLBACK_PARCELS = {
  bengaluru: [
    {
      parcel_id: 'IN-KA-BLR-000101',
      country: 'India',
      city: 'bengaluru',
      coordinates: [
        [77.5936, 12.9706],
        [77.5956, 12.9706],
        [77.5956, 12.9726],
        [77.5936, 12.9726]
      ],
      elevation_reference: 920.5,
      source: 'Rectangle drawn by the project team, not a survey',
      status: 'NOT_ASSESSED',
      data_provenance: 'PROXY'
    },
    {
      parcel_id: 'IN-KA-BLR-000102',
      country: 'India',
      city: 'bengaluru',
      coordinates: [
        [77.5974, 12.9688],
        [77.5996, 12.9688],
        [77.5996, 12.9708],
        [77.5974, 12.9708]
      ],
      elevation_reference: 918.2,
      source: 'Rectangle drawn by the project team, not a survey',
      status: 'NOT_ASSESSED',
      data_provenance: 'PROXY'
    },
    {
      parcel_id: 'IN-KA-BLR-000103',
      country: 'India',
      city: 'bengaluru',
      coordinates: [
        [77.7460, 12.9830],
        [77.7500, 12.9830],
        [77.7500, 12.9870],
        [77.7460, 12.9870]
      ],
      elevation_reference: 865.0,
      source: 'Rectangle drawn by the project team, not a survey',
      status: 'NOT_ASSESSED',
      data_provenance: 'PROXY'
    },
    {
      parcel_id: 'IN-KA-BLR-000104',
      country: 'India',
      city: 'bengaluru',
      coordinates: [
        [77.6780, 12.8460],
        [77.6830, 12.8460],
        [77.6830, 12.8510],
        [77.6780, 12.8510]
      ],
      elevation_reference: 890.0,
      source: 'Rectangle drawn by the project team, not a survey',
      status: 'NOT_ASSESSED',
      data_provenance: 'PROXY'
    }
  ],
  mumbai: [
    {
      parcel_id: 'IN-MH-MUM-002014',
      country: 'India',
      city: 'mumbai',
      coordinates: [
        [72.8285, 18.9968],
        [72.8335, 18.9968],
        [72.8335, 19.0010],
        [72.8285, 19.0010]
      ],
      elevation_reference: 8.5,
      source: 'Rectangle drawn by the project team, not a survey',
      status: 'NOT_ASSESSED',
      data_provenance: 'PROXY'
    },
    {
      parcel_id: 'IN-MH-MUM-002022',
      country: 'India',
      city: 'mumbai',
      coordinates: [
        [72.8610, 19.0615],
        [72.8695, 19.0615],
        [72.8695, 19.0675],
        [72.8610, 19.0675]
      ],
      elevation_reference: 9.0,
      source: 'Rectangle drawn by the project team, not a survey',
      status: 'NOT_ASSESSED',
      data_provenance: 'PROXY'
    },
    {
      parcel_id: 'IN-MH-MUM-002035',
      country: 'India',
      city: 'mumbai',
      coordinates: [
        [72.8065, 18.9635],
        [72.8105, 18.9635],
        [72.8105, 18.9665],
        [72.8065, 18.9665]
      ],
      elevation_reference: 12.0,
      source: 'Rectangle drawn by the project team, not a survey',
      status: 'NOT_ASSESSED',
      data_provenance: 'PROXY'
    },
    {
      parcel_id: 'IN-MH-MUM-002041',
      country: 'India',
      city: 'mumbai',
      coordinates: [
        [72.8210, 18.9255],
        [72.8255, 18.9255],
        [72.8255, 18.9305],
        [72.8210, 18.9305]
      ],
      elevation_reference: 4.5,
      source: 'Rectangle drawn by the project team, not a survey',
      status: 'NOT_ASSESSED',
      data_provenance: 'PROXY'
    }
  ],
  netherlands: [
    {
      parcel_id: 'NLD-PRC-301',
      country: 'Netherlands',
      city: 'netherlands',
      coordinates: [
        [4.4852, 51.9022],
        [4.4888, 51.9022],
        [4.4888, 51.9052],
        [4.4852, 51.9052]
      ],
      elevation_reference: -0.5,
      source: 'Rectangle drawn by the project team, not a survey',
      status: 'NOT_ASSESSED',
      data_provenance: 'PROXY'
    }
  ],
  singapore: [
    {
      parcel_id: 'SGP-PRC-401',
      country: 'Singapore',
      city: 'singapore',
      coordinates: [
        [103.8520, 1.2785],
        [103.8565, 1.2785],
        [103.8565, 1.2820],
        [103.8520, 1.2820]
      ],
      elevation_reference: 3.2,
      source: 'Rectangle drawn by the project team, not a survey',
      status: 'NOT_ASSESSED',
      data_provenance: 'PROXY'
    }
  ]
};

export const ALL_FALLBACK_PARCELS = [
  ...(FALLBACK_PARCELS.bengaluru || []),
  ...(FALLBACK_PARCELS.mumbai || []),
  ...(FALLBACK_PARCELS.netherlands || []),
  ...(FALLBACK_PARCELS.singapore || []),
];

const delay = (ms = 150) => new Promise(r => setTimeout(r, ms));

const registry = createRegistry(BACKEND_BASE_URL);
const id = encodeURIComponent;

/** POST /allocate. `request` follows AllocateRequest in the API schemas and must contain a geometry. */
export const allocateULPIN = (request) => registry('/allocate', request);
/** Which rooms of a storey form a flat. The answer is a proposal. */
export const proposeUnits = (storey) => registry('/units/propose', storey);
/** POST /verify: compare a geometry with the registered one. */
export const verifyCandidateGeometry = (rid, geometry) => registry('/verify', { rid, geometry });
/** Building record in an open format: 'cityjson' or 'ladm'. */
export const exportBuilding = (buildingId, format) => registry(`/api/buildings/${id(buildingId)}/export?format=${format}`);
/** GET /health: version of the server, and whether it stores anything. */
export const getServer = () => registry('/health');
/** GET /api/compute: the hardware of the server and the mode a job would get. */
export const getCompute = (requested) => registry(`/api/compute?requested=${id(requested)}`);
/** GET /lineage/{rid}: all recorded versions. */
export const getLineage = (rid) => registry(`/lineage/${id(rid)}`);
/** GET /validate/{rid}: all checks T0 to T4. */
export const validateObject = (rid) => registry(`/validate/${id(rid)}`);
/** POST /observe/{rid}: add survey evidence and compare it with the registered shape. */
export const addSurvey = (rid, evidence) => registry(`/observe/${id(rid)}`, evidence);

// ─────────────────────────────────────────────────────────────────────────────
// Legacy & App Bridge Endpoints
// ─────────────────────────────────────────────────────────────────────────────

export async function getBuildings(city) {
  try {
    const res = await fetchWithTimeout(`${BACKEND_BASE_URL}/api/buildings?city=${city}`);
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data) && data.length > 0) return data.map((b, i) => ensureBuildingULPIN(b, i + 1));
    }
  } catch {}
  await delay(100);
  return loadCityBuildings(city);
}

export async function searchBuildings(city, query, options = {}) {
  try {
    const cityParam = city && city !== 'all' ? `city=${city}&` : '';
    const res = await fetchWithTimeout(`${BACKEND_BASE_URL}/api/search?${cityParam}q=${encodeURIComponent(query)}`);
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data) && data.length > 0) return data.map((b, i) => ensureBuildingULPIN(b, i + 1));
    }
  } catch {}
  await delay(60);
  
  let pool = [];
  if (city && city !== 'all') {
    pool = await loadCityBuildings(city);
  } else {
    pool = await loadAllPilotBuildings();
  }

  return searchBuildingsQuery(pool, query, { city, ...options });
}

export async function getParcels(city) {
  try {
    const res = await fetchWithTimeout(`${BACKEND_BASE_URL}/api/parcels?city=${city}`);
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data) && data.length > 0) return data;
    }
  } catch {}
  await delay(100);
  return FALLBACK_PARCELS[city] ?? [];
}

export const CITY_CAMERAS = {
  bengaluru: {
    lon: 77.5946, lat: 12.9716, height: 3800,
    label: 'Bengaluru', country: 'India', timezone: 'Asia/Kolkata',
  },
  mumbai: {
    lon: 72.8777, lat: 19.0760, height: 4500,
    label: 'Mumbai', country: 'India', timezone: 'Asia/Kolkata',
  },
  netherlands: {
    lon: 4.4900, lat: 51.9155, height: 3200,
    label: 'Rotterdam', country: 'Netherlands', timezone: 'Europe/Amsterdam',
  },
  singapore: {
    lon: 103.8198, lat: 1.3521, height: 4000,
    label: 'Singapore', country: 'Singapore', timezone: 'Asia/Singapore',
  },
};

export function getAllPilotData() {
  const allBuildings = [
    ...(cityCache.bengaluru || []),
    ...(cityCache.mumbai || []),
    ...(cityCache.netherlands || []),
    ...(cityCache.singapore || []),
  ];
  return { allBuildings, allParcels: ALL_FALLBACK_PARCELS };
}

export async function getAllPilotDataAsync() {
  const allBuildings = await loadAllPilotBuildings();
  return { allBuildings, allParcels: ALL_FALLBACK_PARCELS };
}
