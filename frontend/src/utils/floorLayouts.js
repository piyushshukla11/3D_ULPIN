// ── Floor Type Metadata & Architectural Room Layout Generator ─────────────

import { getFloorULPIN } from './ulpinGenerator.js';

/**
 * The storey number of a floor: 0 is the ground floor, basements are negative. Its place in the list says something else, because
 * the list starts with the lowest basement. Structures that lie wholly underground have no ground floor, so there the place counts.
 */
export const levelOf = (building, floor, place) => (building?.is_underground ? place : floor?.level_index ?? place);

const HOMES = /lodha|palais|imperial|antilia|prestige|sobha|karle|falcon|meenakshi|sky forest|avighna|minerva|royale|one park|three sixty|tower|residences/;
const PARKING = /parking|car park|car storage|garage/;
const LEISURE = /pool|club|garden|urban park/;
const NO_HOMES = /tech park|it park|office|bank|headquarters|metro|station/;
const isHomeTower = (building) => { const n = (building?.name || '').toLowerCase(); return HOMES.test(n) && !NO_HOMES.test(n); };

/** What a floor of this building is used for in the example layouts, so that the label says the same as the rooms. */
export function floorKind(building, floor, place, total) {
  const kind = floorMeta(floor?.label, place, total, levelOf(building, floor, place));
  return isHomeTower(building) && ['Commercial', 'Office'].includes(kind.type) ? { type: 'Residential', color: '#c2c2c2', category: 'Residential Suites' } : kind;
}

export function floorMeta(label = '', idx = 0, total = 1, level = idx) {
  const l = (label || '').toLowerCase();
  if (level < 0) return { type: 'Basement', color: '#525252', category: 'Basement' };
  if (l.includes('ground') || level === 0)         return { type: 'Ground Floor', color: '#919191', category: 'Ground & Lobby' };
  if (l.includes('roof') || idx === total - 1)   return { type: 'Rooftop',      color: '#a6a6a6', category: 'Rooftop & Sky' };
  if (PARKING.test(l))                           return { type: 'Parking',      color: '#737373', category: 'Parking' };
  if (l.includes('mech') || l.includes('plant')) return { type: 'Mechanical',   color: '#a3a3a3', category: 'Mechanical & Plant' };
  if (l.includes('lobby') || l.includes('recep'))return { type: 'Lobby',        color: '#bdbdbd', category: 'Entrance Lobby' };
  if (l.includes('sky') || l.includes('observ')) return { type: 'Sky Level',    color: '#c2c2c2', category: 'Sky Lounge' };
  if (LEISURE.test(l))                           return { type: 'Amenity',      color: '#d4d4d4', category: 'Amenities & Club' };
  if (l.includes('base') || l.includes('sub')) return { type: 'Basement', color: '#525252', category: 'Basement' };
  if (idx < total * 0.25) return { type: 'Commercial', color: '#d4d4d4', category: 'Retail & Commercial' };
  if (idx < total * 0.55) return { type: 'Office',     color: '#a3a3a3', category: 'Commercial Office' };
  return { type: 'Residential', color: '#c2c2c2', category: 'Residential Suites' };
}

export function typeColor(type) {
  const map = {
    apt: '#d4d4d4', room: '#b3b3b3', corridor: '#404040', core: '#737373',
    stair: '#525252', service: '#262626', lobby: '#bdbdbd', lounge: '#c2c2c2',
    exit: '#ef4444', pool: '#d4d4d4', gym: '#adadad', spa: '#a6a6a6',
    parking: '#404040', ramp: '#262626', mech: '#a3a3a3', elec: '#a6a6a6',
    fire: '#ef4444', water: '#d4d4d4', control: '#e5e5e5', deck: '#a6a6a6',
    office: '#a3a3a3', meeting: '#d4d4d4', dining: '#939393', play: '#939393',
    sport: '#919191', default: '#e5e5e5',
  };
  return map[type] || '#e5e5e5';
}

function parkingBays() {
  const bays = [];
  ['A', 'B', 'C', 'D', 'E'].forEach((col, ci) => {
    [1, 2, 3].forEach((row) => {
      bays.push({ x: 1 + ci * 7, z: 1 + (row - 1) * 7, w: 5.5, d: 5.5,
        label: `Bay ${col}-${String(row).padStart(2, '0')}`, area: 30, color: '#404040', type: 'parking' });
    });
  });
  bays.push({ x: 36, z: 1, w: 4, d: 20, label: 'Drive Ramp', area: 80, color: '#262626', type: 'ramp' });
  bays.push({ x: 1, z: 22, w: 35, d: 3, label: 'Service Corridor', area: 105, color: '#525252', type: 'corridor' });
  return bays;
}

// Generates the architectural room layout for a given floor in a building
// Coordinates are in meters within a standard 38m x 26m floor plate
export function getFloorRooms(building, floor, floorIndex, totalFloors) {
  if (!building) return [];
  const n = (building.name || '').toLowerCase();
  const fi = floorIndex;
  const level = levelOf(building, floor, fi);
  const lbl = ((floor && floor.label) || '').toLowerCase();
  const meta = floorMeta(lbl, fi, totalFloors, level);

  const isResidential = isHomeTower(building) || meta.type === 'Residential';

  const isHotel = /ritz|marriott|hyatt|intercontinental|hilton|palace|suites|resort/.test(n) || meta.type === 'Hospitality';
  const isParking = meta.type === 'Parking';
  const isBasement = level < 0 || lbl.includes('base') || lbl.includes('sub') || meta.type === 'Basement';
  const isMech = lbl.includes('mech') || lbl.includes('plant') || lbl.includes('utility') || meta.type === 'Mechanical';
  const isGround = level === 0 || lbl.includes('ground') || lbl.includes('lobby') || meta.type === 'Ground Floor';
  const isRoof = fi === totalFloors - 1 || lbl.includes('roof') || lbl.includes('sky') || meta.type === 'Rooftop' || meta.type === 'Sky Level';
  const isAmenity = LEISURE.test(lbl) || lbl.includes('gym') || meta.type === 'Amenity';

  const F = (floor && floor.level_index) ?? fi;
  const aptSuffix = (s) => `${F}${s}`;

  // Below the ground floor nobody lives, whatever the building is.
  if (level < 0) return parkingBays();

  // 1. Residential High-Rise Floor Plate
  if (isResidential && !isGround && !isRoof && !isAmenity && !isMech && !isParking) {
    return [
      { x: 15, z: 10,  w: 8, d: 8,  label: 'Lift Core',           area: 64,  color: '#737373', type: 'core'  },
      { x: 13, z: 10,  w: 2, d: 4,  label: 'Staircase A',         area: 8,   color: '#525252', type: 'stair' },
      { x: 23, z: 10,  w: 2, d: 4,  label: 'Staircase B',         area: 8,   color: '#525252', type: 'stair' },
      { x: 1,  z: 10,  w: 12, d: 2.5, label: 'Corridor (North)',  area: 30,  color: '#404040', type: 'corridor' },
      { x: 25, z: 10,  w: 12, d: 2.5, label: 'Corridor (South)', area: 30,  color: '#404040', type: 'corridor' },
      { x: 1,  z: 0.5, w: 13, d: 8.5, label: `Apt ${aptSuffix('A')} — 3BHK (NE Wing)`, area: 111, color: '#d4d4d4', type: 'apt' },
      // Lobby corridor along the north flats, so every front door opens onto it.
      { x: 1,  z: 9,   w: 36, d: 1,  label: 'Lift Lobby Corridor', area: 36, color: '#404040', type: 'corridor' },
      { x: 16, z: 0.5, w: 10, d: 8.5, label: `Apt ${aptSuffix('B')} — 2BHK (NW Wing)`, area: 85,  color: '#b3b3b3', type: 'apt' },
      { x: 1,  z: 13,  w: 10, d: 9,  label: `Apt ${aptSuffix('C')} — 2BHK (SE Wing)`, area: 90,  color: '#e5e5e5', type: 'apt' },
      { x: 14, z: 13,  w: 9,  d: 9,  label: `Apt ${aptSuffix('D')} — 1BHK (SW Wing)`, area: 81,  color: '#c2c2c2', type: 'apt' },
      { x: 25, z: 13,  w: 12, d: 9,  label: `Apt ${aptSuffix('E')} — 3BHK (Corner)`, area: 108, color: '#8f8f8f', type: 'apt' },
      { x: 25, z: 0.5, w: 12, d: 8.5, label: `Apt ${aptSuffix('F')} — Penthouse Suite`, area: 102, color: '#a3a3a3', type: 'apt' },
      { x: 13, z: 14.5,w: 2, d: 7.5, label: 'Service Shaft',      area: 15,  color: '#262626', type: 'service' },
      { x: 23, z: 14.5,w: 2, d: 7.5, label: 'Utility Room',       area: 15,  color: '#262626', type: 'service' },
    ];
  }

  // 2. Hotel Floor Plate
  if (isHotel && !isGround && !isRoof) {
    // Five rooms a side, 5.6 m wide, clear of the service rooms at x = 33.
    const rooms = [];
    rooms.push({ x: 1, z: 10, w: 36, d: 3, label: 'Main Corridor', area: 108, color: '#404040', type: 'corridor' });
    ['101','102','103','104','105'].forEach((rnum, i) => {
      rooms.push({ x: 2 + i * 6.2, z: 1, w: 5.6, d: 8, label: `Room ${F}${rnum.slice(1)}`, area: 45, color: '#d4d4d4', type: 'room' });
    });
    ['106','107','108','109','110'].forEach((rnum, i) => {
      rooms.push({ x: 2 + i * 6.2, z: 14, w: 5.6, d: 8, label: `Room ${F}${rnum.slice(1)}`, area: 45, color: '#b3b3b3', type: 'room' });
    });
    rooms.push({ x: 33, z: 1,  w: 4, d: 8,  label: 'Housekeeping', area: 32, color: '#525252', type: 'service' });
    rooms.push({ x: 33, z: 14, w: 4, d: 8,  label: 'Linen Store',   area: 32, color: '#404040', type: 'service' });
    rooms.push({ x: 33, z: 10, w: 4, d: 3,  label: 'Lift Lobby',    area: 12, color: '#737373', type: 'core'    });
    return rooms;
  }

  // 3. Ground / Entrance Lobby
  if (isGround) {
    return [
      { x: 1,  z: 1,  w: 22, d: 11, label: 'Grand Lobby',           area: 242, color: '#e5e5e5', type: 'lobby'   },
      { x: 25, z: 1,  w: 10, d: 6,  label: 'Reception Counter',      area: 60,  color: '#bdbdbd', type: 'service' },
      { x: 25, z: 8,  w: 5,  d: 4,  label: 'Security Desk',          area: 20,  color: '#737373', type: 'service' },
      { x: 31, z: 8,  w: 4,  d: 4,  label: 'Visitor Lounge',         area: 16,  color: '#d4d4d4', type: 'lounge'  },
      { x: 1,  z: 13, w: 10, d: 8,  label: 'Lift Lobby (Residential)',area: 80,  color: '#404040', type: 'core'    },
      { x: 13, z: 13, w: 8,  d: 8,  label: 'Lift Lobby (Commercial)', area: 64,  color: '#262626', type: 'core'    },
      { x: 23, z: 13, w: 6,  d: 4,  label: 'Fire Exit A',            area: 24,  color: '#ef4444', type: 'exit'    },
      { x: 23, z: 18, w: 6,  d: 3,  label: 'Fire Exit B',            area: 18,  color: '#ef4444', type: 'exit'    },
      { x: 30, z: 13, w: 6,  d: 4,  label: 'Concierge',              area: 24,  color: '#adadad', type: 'service' },
      { x: 30, z: 18, w: 6,  d: 3,  label: 'Parcel Room',            area: 18,  color: '#525252', type: 'service' },
      { x: 25, z: 13, w: 4,  d: 8,  label: 'Staircase A',            area: 32,  color: '#525252', type: 'stair'   },
    ];
  }

  // 4. Rooftop / Sky Deck
  if (isRoof) {
    return [
      { x: 2,  z: 1,  w: 18, d: 12, label: 'Sky Observation Deck',   area: 216, color: '#a6a6a6', type: 'deck'    },
      { x: 22, z: 1,  w: 14, d: 8,  label: 'Infinity Pool',          area: 112, color: '#d4d4d4', type: 'pool'    },
      { x: 2,  z: 15, w: 10, d: 6,  label: 'Sky Bar & Lounge',        area: 60,  color: '#c2c2c2', type: 'lounge'  },
      { x: 14, z: 15, w: 12, d: 6,  label: 'Fine Dining Restaurant',  area: 72,  color: '#939393', type: 'dining'  },
      { x: 28, z: 10, w: 8,  d: 11, label: 'Mechanical Roof Plant',   area: 88,  color: '#525252', type: 'mech'    },
      { x: 22, z: 10, w: 5,  d: 4,  label: 'Lift Machine Room',       area: 20,  color: '#404040', type: 'core'    },
      { x: 2,  z: 22, w: 8,  d: 4,  label: 'Fire Refuge Area',        area: 32,  color: '#ef4444', type: 'exit'    },
      { x: 12, z: 22, w: 6,  d: 4,  label: 'Telecom Tower Access',    area: 24,  color: '#737373', type: 'service' },
    ];
  }

  // 5. Amenity Level
  if (isAmenity) {
    return [
      { x: 1,  z: 1,  w: 16, d: 10, label: 'Swimming Pool',           area: 160, color: '#d4d4d4', type: 'pool'    },
      { x: 19, z: 1,  w: 10, d: 10, label: 'Fitness Centre',          area: 100, color: '#adadad', type: 'gym'     },
      { x: 30, z: 1,  w: 6,  d: 10, label: 'Squash Court',            area: 60,  color: '#919191', type: 'sport'   },
      { x: 1,  z: 13, w: 8,  d: 8,  label: 'Sauna & Steam Room',      area: 64,  color: '#a6a6a6', type: 'spa'     },
      { x: 11, z: 13, w: 10, d: 8,  label: 'Clubhouse Lounge',        area: 80,  color: '#d4d4d4', type: 'lounge'  },
      { x: 23, z: 13, w: 8,  d: 8,  label: 'Children\'s Play Area',   area: 64,  color: '#939393', type: 'play'    },
      { x: 33, z: 13, w: 4,  d: 8,  label: 'Changing Rooms',          area: 32,  color: '#525252', type: 'service' },
      { x: 1,  z: 22, w: 6,  d: 4,  label: 'Pool Equipment Room',     area: 24,  color: '#404040', type: 'mech'    },
    ];
  }

  // 6. Basement / Parking
  if (isBasement || isParking) return parkingBays();

  // 7. Mechanical Level
  if (isMech) {
    return [
      { x: 1,  z: 1,  w: 14, d: 10, label: 'HVAC Plant Room',         area: 140, color: '#a3a3a3', type: 'mech'    },
      { x: 17, z: 1,  w: 10, d: 10, label: 'HV Electrical Panel',     area: 100, color: '#a6a6a6', type: 'elec'    },
      { x: 29, z: 1,  w: 8,  d: 10, label: 'Transformer Room',        area: 80,  color: '#898989', type: 'elec'    },
      { x: 1,  z: 13, w: 10, d: 8,  label: 'Generator Set A',         area: 80,  color: '#737373', type: 'mech'    },
      { x: 13, z: 13, w: 10, d: 8,  label: 'Generator Set B',         area: 80,  color: '#525252', type: 'mech'    },
      { x: 25, z: 13, w: 8,  d: 8,  label: 'Fire Pump Room',          area: 64,  color: '#ef4444', type: 'fire'    },
      { x: 35, z: 13, w: 4,  d: 8,  label: 'Water Storage Tank',      area: 32,  color: '#d4d4d4', type: 'water'   },
      { x: 1,  z: 22, w: 8,  d: 4,  label: 'BMS Control Room',        area: 32,  color: '#e5e5e5', type: 'control' },
    ];
  }

  // 8. Office / Commercial Floor Plate (Default)
  return [
    { x: 15, z: 8,  w: 8, d: 8,  label: 'Lift Core',               area: 64,  color: '#737373', type: 'core'    },
    { x: 13, z: 8,  w: 2, d: 4,  label: 'Stairwell A',             area: 8,   color: '#525252', type: 'stair'   },
    { x: 23, z: 8,  w: 2, d: 4,  label: 'Stairwell B',             area: 8,   color: '#525252', type: 'stair'   },
    { x: 1,  z: 10, w: 12, d: 2.5, label: 'Main Corridor (East)',  area: 30,  color: '#404040', type: 'corridor' },
    { x: 25, z: 10, w: 12, d: 2.5, label: 'Main Corridor (West)', area: 30,  color: '#404040', type: 'corridor' },
    { x: 1,  z: 0.5,w: 26, d: 7,  label: 'Open Office — Zone A',   area: 182, color: '#a3a3a3', type: 'office'  },
    { x: 29, z: 0.5,w: 8,  d: 7,  label: 'Director\'s Suite',      area: 56,  color: '#b3b3b3', type: 'office'  },
    { x: 1,  z: 13, w: 8,  d: 6,  label: 'Conf Room A',            area: 48,  color: '#d4d4d4', type: 'meeting' },
    { x: 11, z: 13, w: 8,  d: 6,  label: 'Conf Room B',            area: 48,  color: '#8f8f8f', type: 'meeting' },
    { x: 21, z: 13, w: 6,  d: 6,  label: 'Meeting Pod C',          area: 36,  color: '#a3a3a3', type: 'meeting' },
    { x: 29, z: 13, w: 5,  d: 3,  label: 'Pantry',                 area: 15,  color: '#adadad', type: 'service' },
    { x: 29, z: 17, w: 5,  d: 3,  label: 'Server Room',            area: 15,  color: '#e5e5e5', type: 'service' },
    { x: 1,  z: 20, w: 36, d: 3,  label: 'Open Office — Zone B',   area: 108, color: '#7a7a7a', type: 'office'  },
  ];
}

// ── Build a COMPLETE floor list from a building object ────────────────────────
// When building.floors has only key/representative floors (e.g., 8 out of 117),
// this synthesizes the full list using floor_count and overlays named data.
export function buildFullFloorList(building) {
  if (!building) return [];
  const totalAboveGround = building.floor_count || 10;
  const absH    = Math.abs(building.height || 40);
  const gElev   = building.ground_elevation || 0;
  const floorH  = absH / Math.max(totalAboveGround, 1);

  // Map from level_index → named floor object
  const namedByLevel = {};
  (building.floors || []).forEach(f => { namedByLevel[f.level_index] = f; });

  const result = [];

  // 1. Basements first (negative level_index, e.g. -3, -2, -1)
  const basementIdxs = Object.keys(namedByLevel)
    .map(Number)
    .filter(n => n < 0)
    .sort((a, b) => a - b); // B3 first, B1 last
  basementIdxs.forEach((idx, bi) => {
    const f = namedByLevel[idx];
    const floorUlpin = f.canonical_rid || f.ulpin || getFloorULPIN(building, -(bi + 1));
    result.push({ ...f, ulpin: floorUlpin, canonical_rid: floorUlpin });
  });

  // 2. Above-ground floors 0 → totalAboveGround-1
  for (let i = 0; i < totalAboveGround; i++) {
    const floorUlpin = getFloorULPIN(building, i);
    if (namedByLevel[i]) {
      // Use named floor data (has real label, z_min, z_max)
      result.push({
        ...namedByLevel[i],
        ulpin: namedByLevel[i].canonical_rid || namedByLevel[i].ulpin || floorUlpin,
        canonical_rid: namedByLevel[i].canonical_rid || namedByLevel[i].ulpin || floorUlpin,
      });
    } else {
      // Synthesize from geometry
      const label = i === 0
        ? 'Ground Floor'
        : i === totalAboveGround - 1
        ? `Floor ${i} — Rooftop`
        : `Floor ${i}`;

      const fIdxPad = String(i).padStart(2, '0');
      const strataUnits = building.bim_enabled ? [
        {
          unit_id: `Example ${fIdxPad}-A`,
          name: `Suite ${fIdxPad}-A (East Wing)`,
          gross_area_sqm: 184.5,
          net_internal_area_sqm: 168.2,
          ceiling_height: +(floorH * 0.85).toFixed(1),
          rooms: [
            { name: "Primary Commercial Suite", area_sqm: 112.0 },
            { name: "Executive Meeting Room", area_sqm: 36.2 },
            { name: "IT Server Alcove", area_sqm: 20.0 }
          ]
        },
        {
          unit_id: `Example ${fIdxPad}-B`,
          name: `Suite ${fIdxPad}-B (West Wing)`,
          gross_area_sqm: 198.0,
          net_internal_area_sqm: 181.4,
          ceiling_height: +(floorH * 0.85).toFixed(1),
          rooms: [
            { name: "Collaborative Open Office", area_sqm: 126.4 },
            { name: "Conference Room Alpha", area_sqm: 39.0 },
            { name: "Breakout Lounge", area_sqm: 16.0 }
          ]
        }
      ] : [];

      result.push({
        floor_id:    `${building.building_id}_GEN_F${i}`,
        level_index: i,
        label,
        ulpin:       floorUlpin,
        canonical_rid: floorUlpin,
        z_min: gElev + i * floorH,
        z_max: gElev + (i + 1) * floorH,
        unit_count: strataUnits.length,
        strata_units: strataUnits,
        confidence: 'INFERRED',
        status: 'NOT_ASSESSED',
      });
    }
  }

  return result;
}
