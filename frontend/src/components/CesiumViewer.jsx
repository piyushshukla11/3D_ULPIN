import { ACTIVE_QUALITY, applyQualityToViewer, setActiveQuality } from '../utils/graphicsQuality.js';
import { useEffect, useRef, useCallback, useMemo } from 'react';
import { buildFullFloorList } from '../utils/floorLayouts.js';
import { ensureBuildingULPIN, getFloorULPIN } from '../utils/ulpinGenerator.js';
import {
  Viewer, Ion, Credit, ArcGisMapServerImageryProvider, Cartesian3, Cartographic, Color, HeightReference,
  VerticalOrigin, HorizontalOrigin, LabelStyle, Cartesian2,
  ScreenSpaceEventHandler, ScreenSpaceEventType,
  createOsmBuildingsAsync, createGooglePhotorealistic3DTileset,
  Cesium3DTileset,
  ClassificationType,
  Math as CesiumMath, NearFarScalar,
  PolygonHierarchy, ConstantProperty, ColorMaterialProperty,
  ShadowMode, EasingFunction, ImageryLayer,
  Terrain, IonWorldImageryStyle,
  BoundingSphere, HeadingPitchRange,
  sampleTerrainMostDetailed, RequestScheduler,
  GoogleMaps,
  DistanceDisplayCondition,
  SingleTileImageryProvider, Rectangle, Matrix4, Ellipsoid,
  TileMapServiceImageryProvider, EllipsoidTerrainProvider, buildModuleUrl,
} from 'cesium';
import 'cesium/Build/Cesium/Widgets/widgets.css';

// ── Cesium ion ───────────────────────────────────────────────────────────────
// The token comes only from the environment (VITE_CESIUM_ION_TOKEN in
// frontend/.env.local or the deploy settings). Without one the globe still
// works: ArcGIS World Imagery (keyless) and a smooth ellipsoid instead of ion
// imagery and terrain; OSM Buildings (ion only) are skipped, and the Google 3D
// mesh needs either ion or VITE_GOOGLE_MAPS_API_KEY.
const ION_TOKEN = import.meta.env.VITE_CESIUM_ION_TOKEN || '';
const ION_ENABLED = Boolean(ION_TOKEN);
if (ION_ENABLED) Ion.defaultAccessToken = ION_TOKEN;
const ARCGIS_WORLD_IMAGERY = 'https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer';

// ── Google Maps direct API key (optional) ────────────────────────────────────
// When VITE_GOOGLE_MAPS_API_KEY is set, CesiumJS streams tiles directly from
// tile.googleapis.com without routing through the Ion auth proxy, giving the
// lowest possible latency. Without the key the Ion proxy path (Asset 2275207)
// is used, which is equally authoritative.
const _gmapsKey = import.meta.env.VITE_GOOGLE_MAPS_API_KEY;
if (_gmapsKey) {
  try { GoogleMaps.defaultApiKey = _gmapsKey; } catch {}
}

// ── HTTP/2 tile-streaming concurrency limits ──────────────────────────────────
// Balanced per-host concurrency prevents main-thread tile decoding choke and network stalling
try {
  RequestScheduler.requestsByServer['tile.googleapis.com:443']          = 10;
  RequestScheduler.requestsByServer['assets.cesium.com:443']            = 10;
  RequestScheduler.requestsByServer['api.cesium.com:443']               = 8;
  RequestScheduler.requestsByServer['server.arcgisonline.com:443']      = 8;
  RequestScheduler.requestsByServer['services.arcgisonline.com:443']    = 8;
  RequestScheduler.requestsByServer['ibasemaps-api.arcgis.com:443']     = 8;
} catch {}

// ── Graphics quality ──────────────────────────────────────────────────────────
// Presets (low / balanced / high / ultra), detection and live application live in
// utils/graphicsQuality.js. `Q` is the live preset object; it is updated in place
// when the user changes quality, so reads below always see current values.
const Q = ACTIVE_QUALITY;

// Derive named constants from the active preset (keep call-sites readable)
const HOVER_PICK_MS   = 120;   // scene.pick() re-renders the scene; limit to ~8 Hz
const MB = 1024 * 1024;

// ── Cinematic city viewpoints ────────────────────────────────────────────────
// Low-altitude street & mid-tower perspective (380-480m) giving majestic architectural scale
const CITY_POSITIONS = {
  bengaluru: {
    // Oblique architectural viewpoint over CBD / UB City & MG Road (Ground elevation is 920m AMSL)
    lon: 77.5946, lat: 12.9716, height: 1370,
    pitchDeg: -24, headingDeg: 22,
  },
  mumbai: {
    // Oblique architectural viewpoint over Worli / Lower Parel supertall cluster & Arabian Sea
    lon: 72.8270, lat: 18.9990, height: 490,
    pitchDeg: -22, headingDeg: 28,
  },
  netherlands: {
    // Oblique architectural viewpoint on Kop van Zuid across Erasmusbrug & Nieuwe Maas
    lon: 4.4871, lat: 51.9038, height: 440,
    pitchDeg: -22, headingDeg: 14,
  },
  singapore: {
    // Oblique architectural viewpoint across Marina Bay waterfront towards MBFC & Raffles Place
    lon: 103.8560, lat: 1.2810, height: 460,
    pitchDeg: -22, headingDeg: -32,
  },
};

// ── Interactive Pilot City Pins on Earth Space Orbit View ────────────────────
const PILOT_PINS = [
  { id: 'bengaluru',   name: 'Bengaluru',      country: 'India',       code: 'BLR', lon: 77.5946,  lat: 12.9716, color: '#ffffff' },
  { id: 'mumbai',      name: 'Mumbai',         country: 'India',       code: 'BOM', lon: 72.8270,  lat: 18.9990, color: '#e5e5e5' },
  { id: 'netherlands', name: 'Rotterdam (NL)', country: 'Netherlands', code: 'RTM', lon: 4.4871,   lat: 51.9038, color: '#d4d4d4' },
  { id: 'singapore',   name: 'Singapore',      country: 'Singapore',   code: 'SIN', lon: 103.8540, lat: 1.2800,  color: '#c2c2c2' },
];

// ── Preemptive Preloader: Pilot Cities (Bengaluru, Mumbai, Rotterdam, Singapore) ──
// Without internet Cesium draws no globe at all: it waits for terrain and imagery. After a failure, or when nothing has
// come for a while, the ground becomes smooth and shows the small world map that CesiumJS brings along. Both give way
// if the real ones still arrive.
const PATIENCE_MS = 8000;
function showGlobeWhenOffline(viewer, baseLayer, terrain) {
  const once = (missing, act) => {
    let done = false;
    return () => { if (!done && !viewer.isDestroyed() && missing()) { done = true; act(); } };
  };
  const ownMap = once(() => !baseLayer.ready, () => viewer.imageryLayers.add(ImageryLayer.fromProviderAsync(
    TileMapServiceImageryProvider.fromUrl(buildModuleUrl('Assets/Textures/NaturalEarthII'))), 0));
  // Set on the globe itself: the setter of the viewer would stop waiting for the real terrain.
  const smoothGround = once(() => !viewer.terrainProvider, () => { viewer.scene.globe.terrainProvider = new EllipsoidTerrainProvider(); });
  baseLayer.errorEvent.addEventListener(ownMap);
  terrain?.errorEvent.addEventListener(smoothGround);
  setTimeout(() => { ownMap(); smoothGround(); }, PATIENCE_MS);
}

// Pre-warms high-res terrain elevation & satellite imagery tiles for the 4 focal zones,
// while letting the rest of the planet render with coarse/lightweight SSE (3.5).
function preloadPilotCities(viewer, baseLayer) {
  if (!Q.prewarm) return;
  if (!viewer || viewer.isDestroyed()) return;

  const pilotPositions = PILOT_PINS.map(p => Cartographic.fromDegrees(p.lon, p.lat));

  // 1. Preemptively fetch terrain elevation LODs for the 4 cities
  try {
    const tp = viewer.terrainProvider;
    if (tp && typeof sampleTerrainMostDetailed === 'function') {
      sampleTerrainMostDetailed(tp, pilotPositions).catch(() => {});
    }
  } catch {}

  // 2. Preemptively fetch satellite imagery tiles across zoom levels 8–19
  try {
    const ip = baseLayer?.imageryProvider;
    const scheme = ip?.tilingScheme;
    if (scheme && typeof ip.requestImage === 'function') {
      pilotPositions.forEach(carto => {
        [8, 11, 13, 15, 17, 18, 19].forEach(level => {
          try {
            const tileXY = scheme.positionToTileXY(carto, level);
            if (tileXY) {
              ip.requestImage(tileXY.x, tileXY.y, level);
            }
          } catch {}
        });
      });
    }
  } catch {}
}

// ── Deterministic hash from string ───────────────────────────────────────────
function strHash(s) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (Math.imul(31, h) + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

// ── Proportional architectural building footprints ───────────────────────────
function buildingFootprint(b) {
  if (b.footprint && Array.isArray(b.footprint) && b.footprint.length >= 3) {
    return b.footprint.map(([lon, lat]) => Cartesian3.fromDegrees(lon, lat, 0));
  }
  const id    = b.building_id || 'BLD000';
  const hash  = strHash(id);
  const shape = hash % 8;
  const { lon, lat } = b;
  const latRad = ((lat || 13) * Math.PI) / 180;
  const lonScale = 1 / Math.max(0.2, Math.cos(latRad));
  const baseScale = 0.00018 + (Math.min(b.floor_count || 10, 45) / 45) * 0.00010;
  const w = baseScale * lonScale;
  const h = baseScale;

  let pts;
  switch (shape) {
    case 0:
      pts = [[-w,-h],[w,-h],[w,h],[-w,h]];
      break;
    case 1:
      pts = [[-w*1.2,-h*0.8],[w*1.2,-h*0.8],[w*1.2,h*0.8],[-w*1.2,h*0.8]];
      break;
    case 2:
      pts = [[-w,-h],[w,-h],[w,0],[0,0],[0,h],[-w,h]];
      break;
    case 3:
      pts = [[-w*0.4,-h],[w*0.4,-h],[w*0.4,-h*0.25],[w,-h*0.25],[w,h*0.25],[w*0.4,h*0.25],[w*0.4,h],[-w*0.4,h],[-w*0.4,h*0.25],[-w,h*0.25],[-w,-h*0.25],[-w*0.4,-h*0.25]];
      break;
    case 4:
      pts = [[-w*0.35,-h],[w*0.35,-h],[w*0.35,-h*0.35],[w,-h*0.35],[w,h*0.35],[w*0.35,h*0.35],[w*0.35,h],[-w*0.35,h],[-w*0.35,h*0.35],[-w,h*0.35],[-w,-h*0.35],[-w*0.35,-h*0.35]];
      break;
    case 5:
      pts = [[-w*0.7,-h],[w*0.7,-h],[w,-h*0.7],[w,h*0.7],[w*0.7,h],[-w*0.7,h],[-w,h*0.7],[-w,-h*0.7]];
      break;
    case 6:
      pts = [[-w,-h*0.6],[w*0.4,-h],[w,-h*0.4],[w,h*0.6],[-w*0.4,h],[-w,h*0.4]];
      break;
    case 7:
      pts = [[-w*0.75,-h],[w*0.75,-h],[w*0.95,h],[-w*0.95,h]];
      break;
    default:
      pts = [[-w,-h],[w,-h],[w,h],[-w,h]];
  }

  const angleDeg = ((hash >> 4) % 24) - 12;
  const rad = (angleDeg * Math.PI) / 180;
  const cos = Math.cos(rad), sin = Math.sin(rad);

  return pts.map(([dx, dy]) => {
    const rx = dx * cos - dy * sin;
    const ry = dx * sin + dy * cos;
    return Cartesian3.fromDegrees(lon + rx, lat + ry, 0);
  });
}

// ── Per-floor BIM geometry (one floor at a time) ────────────────────────────
// Generates 3D architectural entities for a single floor: concrete slab, BIM
// strata unit partitions (IfcSpace), structural columns, corridors, and walls.
function buildSingleFloorBIM(b, f, fi, viewer) {
  const ents = [];
  const floorH = 3.4;
  const { lon, lat } = b;
  const latRad   = (lat * Math.PI) / 180;
  const lonScale = 1 / Math.max(0.2, Math.cos(latRad));
  const baseScale = 0.00010 + (Math.min(b.floor_count || 10, 45) / 45) * 0.00007;
  const bW = baseScale * lonScale;
  const bD = baseScale;

  const zBase = isFinite(f.z_min)
    ? Math.max(0, f.z_min - (b.ground_elevation || 0))
    : fi * floorH;
  const progress = fi / Math.max((b.floor_count || 10) - 1, 1);
  const hue = 0.50 + progress * 0.16;
  const slabFill = Color.fromCssColorString('#fafafa').withAlpha(0.85);

  // Concrete floor slab (0.35m thick)
  const slabPts = [
    Cartesian3.fromDegrees(lon - bW, lat - bD, 0),
    Cartesian3.fromDegrees(lon + bW, lat - bD, 0),
    Cartesian3.fromDegrees(lon + bW, lat + bD, 0),
    Cartesian3.fromDegrees(lon - bW, lat + bD, 0),
  ];
  ents.push(viewer.entities.add({
    name: `${b.name} · Slab F${fi + 1}`,
    polygon: {
      hierarchy: new ConstantProperty(new PolygonHierarchy(slabPts)),
      height: zBase,
      extrudedHeight: zBase + 0.35,
      heightReference: HeightReference.RELATIVE_TO_GROUND,
      extrudedHeightReference: HeightReference.RELATIVE_TO_GROUND,
      material: new ColorMaterialProperty(slabFill),
      outline: true,
      outlineColor: Color.fromCssColorString('#d4d4d4').withAlpha(0.75),
      outlineWidth: 1.2,
      shadows: ShadowMode.DISABLED,
    },
    properties: { building_id: b.building_id, bim_floor: true },
  }));

  // Central illuminated corridor
  const corrW = bW * 0.15;
  const corrPts = [
    Cartesian3.fromDegrees(lon - corrW, lat - bD * 0.92, 0),
    Cartesian3.fromDegrees(lon + corrW, lat - bD * 0.92, 0),
    Cartesian3.fromDegrees(lon + corrW, lat + bD * 0.92, 0),
    Cartesian3.fromDegrees(lon - corrW, lat + bD * 0.92, 0),
  ];
  ents.push(viewer.entities.add({
    name: `${b.name} · Corridor F${fi + 1}`,
    polygon: {
      hierarchy: new ConstantProperty(new PolygonHierarchy(corrPts)),
      height: zBase + 0.35,
      extrudedHeight: zBase + floorH - 0.20,
      heightReference: HeightReference.RELATIVE_TO_GROUND,
      extrudedHeightReference: HeightReference.RELATIVE_TO_GROUND,
      material: new ColorMaterialProperty(Color.fromCssColorString('#f5f5f5').withAlpha(0.40)),
      outline: true,
      outlineColor: Color.fromCssColorString('#ffffff').withAlpha(0.90),
      outlineWidth: 1.8,
      shadows: ShadowMode.DISABLED,
    },
    properties: { building_id: b.building_id, bim_floor: true },
  }));

  const isBim = b.bim_enabled || b.city === 'singapore';

  if (isBim) {
    // Structural concrete columns (IfcColumn) — 4 perimeter load-bearing columns
    [-0.65, 0.65].forEach(cx => {
      [-0.65, 0.65].forEach(cy => {
        const colSize = bW * 0.08;
        const colPts = [
          Cartesian3.fromDegrees(lon + cx * bW - colSize, lat + cy * bD - colSize, 0),
          Cartesian3.fromDegrees(lon + cx * bW + colSize, lat + cy * bD - colSize, 0),
          Cartesian3.fromDegrees(lon + cx * bW + colSize, lat + cy * bD + colSize, 0),
          Cartesian3.fromDegrees(lon + cx * bW - colSize, lat + cy * bD + colSize, 0),
        ];
        ents.push(viewer.entities.add({
          name: `${b.name} · Column (IfcColumn) F${fi + 1}`,
          polygon: {
            hierarchy: new ConstantProperty(new PolygonHierarchy(colPts)),
            height: zBase + 0.35,
            extrudedHeight: zBase + floorH - 0.20,
            heightReference: HeightReference.RELATIVE_TO_GROUND,
            extrudedHeightReference: HeightReference.RELATIVE_TO_GROUND,
            material: new ColorMaterialProperty(Color.fromCssColorString('#404040').withAlpha(0.95)),
            outline: true,
            outlineColor: Color.fromCssColorString('#737373').withAlpha(0.80),
            outlineWidth: 1.0,
            shadows: ShadowMode.DISABLED,
          },
          properties: { building_id: b.building_id, bim_floor: true },
        }));
      });
    });

    // Strata units — use units from floor data, else synthesise 4 quadrant defaults
    const units = f.strata_units && f.strata_units.length > 0
      ? f.strata_units.slice(0, 4).map((u, i) => {
          const qs = [[-0.55, 0.48], [0.55, 0.48], [-0.55, -0.48], [0.55, -0.48]];
          const cols = ['#d4d4d4', '#a3a3a3', '#8f8f8f', '#c2c2c2'];
          return { ...qs[i] ? { dx: qs[i][0], dy: qs[i][1] } : { dx: 0, dy: 0 }, color: cols[i % 4], lot: u.unit_id, name: u.name };
        })
      : [
          { dx: -0.55, dy:  0.48, color: '#d4d4d4', lot: `MK01-U${String(fi + 1).padStart(2, '0')}01A`, name: 'Suite A (NW)' },
          { dx:  0.55, dy:  0.48, color: '#a3a3a3', lot: `MK01-U${String(fi + 1).padStart(2, '0')}02B`, name: 'Suite B (NE)' },
          { dx: -0.55, dy: -0.48, color: '#8f8f8f', lot: `MK01-U${String(fi + 1).padStart(2, '0')}03C`, name: 'Suite C (SW)' },
          { dx:  0.55, dy: -0.48, color: '#c2c2c2', lot: `MK01-U${String(fi + 1).padStart(2, '0')}04D`, name: 'Suite D (SE)' },
        ];

    units.forEach(q => {
      const qW = bW * 0.42;
      const qD = bD * 0.42;
      const qX = lon + q.dx * bW * 0.52;
      const qY = lat + q.dy * bD * 0.52;
      const qPts = [
        Cartesian3.fromDegrees(qX - qW, qY - qD, 0),
        Cartesian3.fromDegrees(qX + qW, qY - qD, 0),
        Cartesian3.fromDegrees(qX + qW, qY + qD, 0),
        Cartesian3.fromDegrees(qX - qW, qY + qD, 0),
      ];
      ents.push(viewer.entities.add({
        name: `${b.name} · ${q.name} (${q.lot})`,
        polygon: {
          hierarchy: new ConstantProperty(new PolygonHierarchy(qPts)),
          height: zBase + 0.35,
          extrudedHeight: zBase + floorH - 0.20,
          heightReference: HeightReference.RELATIVE_TO_GROUND,
          extrudedHeightReference: HeightReference.RELATIVE_TO_GROUND,
          material: new ColorMaterialProperty(Color.fromCssColorString(q.color).withAlpha(0.26)),
          outline: true,
          outlineColor: Color.fromCssColorString(q.color).withAlpha(0.90),
          outlineWidth: 1.5,
          shadows: ShadowMode.DISABLED,
        },
        properties: { building_id: b.building_id, unit_id: q.lot, ifc_type: 'IfcSpace', bim_floor: true },
      }));

      // Interior drywall partition (IfcWallStandardCase)
      const wallPts = [
        Cartesian3.fromDegrees(qX - qW * 0.95, qY, 0),
        Cartesian3.fromDegrees(qX + qW * 0.40, qY, 0),
        Cartesian3.fromDegrees(qX + qW * 0.40, qY + 0.00001, 0),
        Cartesian3.fromDegrees(qX - qW * 0.95, qY + 0.00001, 0),
      ];
      ents.push(viewer.entities.add({
        name: `${b.name} · Partition Wall (IfcWall) ${q.lot}`,
        polygon: {
          hierarchy: new ConstantProperty(new PolygonHierarchy(wallPts)),
          height: zBase + 0.35,
          extrudedHeight: zBase + floorH - 0.20,
          heightReference: HeightReference.RELATIVE_TO_GROUND,
          extrudedHeightReference: HeightReference.RELATIVE_TO_GROUND,
          material: new ColorMaterialProperty(Color.fromCssColorString('#d4d4d4').withAlpha(0.75)),
          outline: true,
          outlineColor: Color.fromCssColorString('#a3a3a3').withAlpha(0.90),
          outlineWidth: 1.0,
          shadows: ShadowMode.DISABLED,
        },
        properties: { building_id: b.building_id, bim_floor: true },
      }));
    });

    // Subterranean MRT link (basement / ground floors only)
    if (f.level_index < 0 || fi === 0) {
      const mrtPts = [
        Cartesian3.fromDegrees(lon - bW * 1.8, lat - bD * 0.4, 0),
        Cartesian3.fromDegrees(lon - bW,        lat - bD * 0.4, 0),
        Cartesian3.fromDegrees(lon - bW,        lat + bD * 0.4, 0),
        Cartesian3.fromDegrees(lon - bW * 1.8,  lat + bD * 0.4, 0),
      ];
      ents.push(viewer.entities.add({
        name: `${b.name} · Subterranean MRT Concourse Link`,
        polygon: {
          hierarchy: new ConstantProperty(new PolygonHierarchy(mrtPts)),
          height: zBase + 0.2,
          extrudedHeight: zBase + floorH - 0.1,
          heightReference: HeightReference.RELATIVE_TO_GROUND,
          extrudedHeightReference: HeightReference.RELATIVE_TO_GROUND,
          material: new ColorMaterialProperty(Color.fromCssColorString('#8f8f8f').withAlpha(0.35)),
          outline: true,
          outlineColor: Color.fromCssColorString('#e5e5e5').withAlpha(0.95),
          outlineWidth: 2.0,
          shadows: ShadowMode.DISABLED,
        },
        properties: { building_id: b.building_id, easement: 'SLA Subterranean Transit Easement', bim_floor: true },
      }));
    }
  } else {
    // Non-BIM buildings: two room suites per floor
    const roomFill = Color.fromHsl(hue, 0.85, 0.50).withAlpha(0.22);
    [-1, 1].forEach((side, si) => {
      const rX = lon + side * (bW * 0.55);
      const roomPts = [
        Cartesian3.fromDegrees(rX - bW * 0.33, lat - bD * 0.90, 0),
        Cartesian3.fromDegrees(rX + bW * 0.33, lat - bD * 0.90, 0),
        Cartesian3.fromDegrees(rX + bW * 0.33, lat + bD * 0.90, 0),
        Cartesian3.fromDegrees(rX - bW * 0.33, lat + bD * 0.90, 0),
      ];
      ents.push(viewer.entities.add({
        name: `${b.name} · Suite ${si === 0 ? 'West' : 'East'} F${fi + 1}`,
        polygon: {
          hierarchy: new ConstantProperty(new PolygonHierarchy(roomPts)),
          height: zBase + 0.35,
          extrudedHeight: zBase + floorH - 0.20,
          heightReference: HeightReference.RELATIVE_TO_GROUND,
          extrudedHeightReference: HeightReference.RELATIVE_TO_GROUND,
          material: new ColorMaterialProperty(roomFill),
          outline: true,
          outlineColor: Color.fromCssColorString('#d4d4d4').withAlpha(0.70),
          outlineWidth: 1.0,
          shadows: ShadowMode.DISABLED,
        },
        properties: { building_id: b.building_id, bim_floor: true },
      }));
    });
  }

  // Floor label
  ents.push(viewer.entities.add({
    position: Cartesian3.fromDegrees(lon + bW * 1.05, lat - bD * 0.95, zBase + floorH * 0.5),
    label: {
      text: f.label || `F${fi + 1}`,
      font: '600 11px Inter, -apple-system, sans-serif',
      fillColor: Color.fromCssColorString('#e5e5e5'),
      outlineColor: Color.fromCssColorString('#0a0a0a'),
      outlineWidth: 3.0,
      style: LabelStyle.FILL_AND_OUTLINE,
      verticalOrigin: VerticalOrigin.CENTER,
      horizontalOrigin: HorizontalOrigin.LEFT,
      heightReference: HeightReference.RELATIVE_TO_GROUND,
      disableDepthTestDistance: Number.POSITIVE_INFINITY,
      showBackground: true,
      backgroundColor: Color.fromCssColorString('#050505').withAlpha(0.85),
      backgroundPadding: new Cartesian2(6, 3),
      translucencyByDistance: new NearFarScalar(50, 1.0, 1500, 0.0),
    },
    properties: { building_id: b.building_id, bim_floor: true },
  }));

  return ents;
}

// ── Build all entities for ONE building (returns them so they can be removed/rebuilt
//    individually instead of wiping the whole scene on every click) ──────────────
function addBuildingEntities(viewer, b, { isSelected, currentFloorIdx, layers }) {
  const ents = [];
  const add = (opts) => { const e = viewer.entities.add(opts); ents.push(e); return e; };
          const isUnderground = !!b.is_underground;

        if (!layers.buildings   && !isUnderground) return ents;
        if (!layers.underground && isUnderground)  return ents;

        const absH = Math.abs(b.height);
        const footprint = buildingFootprint(b);

        // Architectural body material — original clean stone beige matching the city's 3D models
        const architecturalColor = Color.fromCssColorString('#ded8c4');
        const outlineColor = isSelected
          ? Color.fromCssColorString('#ffffff')
          : Color.fromCssColorString('#d4d4d4');

        if (isUnderground) {
          // Subsurface lot: render subterranean envelope
          add({
            name: b.name,
            polygon: {
              hierarchy:               new ConstantProperty(new PolygonHierarchy(footprint)),
              extrudedHeight:          0,
              height:                  -absH,
              heightReference:         HeightReference.RELATIVE_TO_GROUND,
              extrudedHeightReference: HeightReference.RELATIVE_TO_GROUND,
              material:                new ColorMaterialProperty(Color.fromCssColorString('#8f8f8f').withAlpha(0.25)),
              outline:                 true,
              outlineColor:            Color.fromCssColorString('#e5e5e5'),
              outlineWidth:            2.0,
              shadows:                 ShadowMode.DISABLED,
              closeTop:                true,
              closeBottom:             true,
            },
            position: Cartesian3.fromDegrees(b.lon, b.lat, -absH / 2),
            properties: { building_id: b.building_id },
          });
        } else if (isSelected) {
          // Surface ULPIN building: When SELECTED, expand into interactive multi-storey architectural form showing individual floors!
          const floorCount = Math.min(Math.max(b.floor_count || Math.round(absH / 3.6), 2), 40);
          const floorH = absH / floorCount;

          for (let fi = 0; fi < floorCount; fi++) {
            const zMin = fi * floorH;
            const zMax = (fi + 1) * floorH;
            const isFloorActive = currentFloorIdx === fi;
            const floorUlpin = getFloorULPIN(b, fi);
            const floorLabel = fi === 0 ? 'Ground Floor' : `Floor ${fi + 1}`;

            add({
              name: `${b.name} · ${floorLabel} · ${floorUlpin}`,
              polygon: {
                hierarchy:               new ConstantProperty(new PolygonHierarchy(footprint)),
                height:                  zMin,
                extrudedHeight:          zMax,
                heightReference:         HeightReference.RELATIVE_TO_GROUND,
                extrudedHeightReference: HeightReference.RELATIVE_TO_GROUND,
                material:                new ColorMaterialProperty(
                  isFloorActive
                    ? Color.fromCssColorString('#e5e5e5').withAlpha(0.95)
                    : fi % 2 === 0
                      ? Color.fromCssColorString('#d4d4d4').withAlpha(0.75)
                      : Color.fromCssColorString('#a3a3a3').withAlpha(0.75)
                ),
                outline:                 true,
                outlineColor:            isFloorActive
                  ? Color.fromCssColorString('#ffffff')
                  : Color.fromCssColorString('#e5e5e5'),
                outlineWidth:            isFloorActive ? 3.0 : 1.5,
                shadows:                 ShadowMode.DISABLED,
                closeTop:                true,
                closeBottom:             true,
              },
              position: Cartesian3.fromDegrees(b.lon, b.lat, (zMin + zMax) / 2),
              properties: {
                building_id: b.building_id,
                floor_index: fi,
                floor_ulpin: floorUlpin,
                floor_label: floorLabel,
              },
            });
          }
        } else {
          // Unselected Surface Building: Single high-performance extruded architectural envelope!
          // Drastically cuts entity count from 1000+ to ~25, eliminating CPU/GPU bottlenecks and 60 FPS stutter!
          add({
            name: b.name,
            polygon: {
              hierarchy:               new ConstantProperty(new PolygonHierarchy(footprint)),
              height:                  0,
              extrudedHeight:          absH,
              heightReference:         HeightReference.RELATIVE_TO_GROUND,
              extrudedHeightReference: HeightReference.RELATIVE_TO_GROUND,
              material:                new ColorMaterialProperty(architecturalColor),
              outline:                 true,
              outlineColor:            outlineColor,
              outlineWidth:            2.0,
              shadows:                 ShadowMode.DISABLED,
              closeTop:                true,
              closeBottom:             true,
            },
            position: Cartesian3.fromDegrees(b.lon, b.lat, absH / 2),
            properties: {
              building_id: b.building_id,
              floor_index: 0,
            },
          });
        }

        // ── Class L Vertical Storey Slabs (layers.volumes) ──────────────────
        if (layers?.volumes && !isUnderground && !isSelected) {
          const totalFloors = b.floor_count || Math.max(2, Math.round(absH / 3.4));
          const maxBands = Math.min(totalFloors, absH > 150 ? 14 : 8);
          const slabStep = Math.max(1, Math.ceil(totalFloors / maxBands));
          for (let fi = slabStep; fi < totalFloors; fi += slabStep) {
            const zBase = (fi / totalFloors) * absH;
            add({
              polygon: {
                hierarchy:               new ConstantProperty(new PolygonHierarchy(footprint)),
                height:                  zBase,
                extrudedHeight:          zBase + 0.50,
                heightReference:         HeightReference.RELATIVE_TO_GROUND,
                extrudedHeightReference: HeightReference.RELATIVE_TO_GROUND,
                material:                new ColorMaterialProperty(Color.fromCssColorString('#e5e5e5').withAlpha(0.55)),
                outline:                 true,
                outlineColor:            Color.fromCssColorString('#ffffff').withAlpha(0.85),
                // `high`: no distance limit (slabs visible at any zoom).
                // `balanced`: hide beyond Q.slabDist for perf.
                ...(isFinite(Q.slabDist) ? { distanceDisplayCondition: new DistanceDisplayCondition(0, Q.slabDist) } : {}),
                shadows:                 ShadowMode.DISABLED,
                closeTop:                true,
                closeBottom:             true,
              },
              position: Cartesian3.fromDegrees(b.lon, b.lat, zBase + 0.25),
              properties: { building_id: b.building_id, volume_slab: fi },
            });
          }
        }

        // ── Cadastral Identifier Label: Name + 3D ULPIN / RID ──────────
        if (layers.buildings) {
          const ulpinCode = b.canonical_rid || b.ulpin || b.prototype_3d_id || 'ULPIN-CADASTRE';
          const labelText = isSelected
            ? `${b.name}\n${ulpinCode}\n${isUnderground ? `Subsurface · -${absH.toFixed(0)}m` : `${absH.toFixed(0)} m · ${b.floor_count} floors · ${b.validation_status}`}`
            : `${b.name}\n${ulpinCode}`;

          const labelHeight = isUnderground ? 6 : absH + 8;
          add({
            position: Cartesian3.fromDegrees(b.lon, b.lat, labelHeight),
            label: {
              text:          labelText,
              font:          isSelected ? '600 12px Inter, sans-serif' : '500 10.5px Inter, sans-serif',
              fillColor:     isSelected
                ? Color.fromCssColorString('#e5e5e5')
                : Color.fromCssColorString('#fafafa'),
              outlineColor:  Color.fromCssColorString('#0a0a0a'),
              outlineWidth:  2.5,
              style:         LabelStyle.FILL_AND_OUTLINE,
              verticalOrigin:   VerticalOrigin.BOTTOM,
              horizontalOrigin: HorizontalOrigin.CENTER,
              pixelOffset:      new Cartesian2(0, -8),
              heightReference:  HeightReference.RELATIVE_TO_GROUND,
              disableDepthTestDistance: Number.POSITIVE_INFINITY,
              showBackground:  true,
              backgroundColor: Color.fromCssColorString('#171717').withAlpha(0.92),
              backgroundPadding: new Cartesian2(8, 4),
              translucencyByDistance: new NearFarScalar(150, 1.0, 9500, 0.0),
              // `high`: labels always visible. `balanced`: hide beyond Q.labelDist for perf.
              ...(isSelected ? {} : (isFinite(Q.labelDist) ? { distanceDisplayCondition: new DistanceDisplayCondition(0, Q.labelDist) } : {})),
            },
            properties: { building_id: b.building_id },
          });
        }

  return ents;
}

// ── Drone surveys on the globe ───────────────────────────────────────────────
// ODM heights follow the photos' GPS altitude (usually above mean sea level);
// Cesium works in ellipsoid heights, so a mesh can sit tens of metres off.
// Sample the terrain at the survey centre and lift the tileset so the survey's
// ground lands on it. With no terrain (no ion token) the ground goes to the
// ellipsoid, matching the flat globe.
async function alignSurveyTileset(viewer, tileset, survey) {
  const t = survey.tileset;
  let [lon, lat] = t.center || [];
  if (lon == null) {
    const c = Cartographic.fromCartesian(tileset.boundingSphere.center);
    lon = CesiumMath.toDegrees(c.longitude);
    lat = CesiumMath.toDegrees(c.latitude);
  }
  let terrainHeight = 0;
  try {
    const [sample] = await sampleTerrainMostDetailed(viewer.terrainProvider, [Cartographic.fromDegrees(lon, lat)]);
    if (Number.isFinite(sample?.height)) terrainHeight = sample.height;
  } catch { /* ellipsoid terrain has nothing to sample */ }
  if (t.groundElevation == null || viewer.isDestroyed() || tileset.isDestroyed()) return;
  const offset = terrainHeight - t.groundElevation;
  const up = Ellipsoid.WGS84.geodeticSurfaceNormal(Cartesian3.fromDegrees(lon, lat, 0), new Cartesian3());
  tileset.modelMatrix = Matrix4.fromTranslation(Cartesian3.multiplyByScalar(up, offset, new Cartesian3()));
  viewer.scene.requestRender();
}

function addSurveyToViewer(viewer, survey, visible) {
  const entry = { imagery: null, tileset: null, removed: false, visible };
  if (survey.orthophoto) {
    const [w, s, e, n] = survey.orthophoto.bounds;
    entry.imagery = ImageryLayer.fromProviderAsync(
      SingleTileImageryProvider.fromUrl(survey.orthophoto.url, { rectangle: Rectangle.fromDegrees(w, s, e, n) }));
    entry.imagery.show = visible;
    viewer.imageryLayers.add(entry.imagery);
  }
  if (survey.tileset) {
    Cesium3DTileset.fromUrl(survey.tileset.url, { maximumScreenSpaceError: Q.googleSse })
      .then(async (ts) => {
        if (entry.removed || viewer.isDestroyed()) { ts.destroy(); return; }
        ts.show = entry.visible;          // the layer may have been toggled while loading
        viewer.scene.primitives.add(ts);
        entry.tileset = ts;
        await alignSurveyTileset(viewer, ts, survey);
      })
      .catch(err => console.warn(`Survey ${survey.jobId} 3D Tiles:`, err?.message || err));
  }
  return entry;
}

function removeSurveyFromViewer(viewer, entry) {
  entry.removed = true;
  if (viewer.isDestroyed()) return;
  if (entry.imagery) viewer.imageryLayers.remove(entry.imagery, true);
  if (entry.tileset) viewer.scene.primitives.remove(entry.tileset);
}

export default function CesiumViewer({
  city, flyTimestamp, buildings, parcels = [], allBuildings, allParcels = [], layers, selectedBuilding, onBuildingClick, onCitySelect, _explodedFloor,
  onFlyToFloorReady, interiorMode, currentFloorIdx = 0, onCameraControlsReady,
  quality, paused = false, surveys = [], prewarm = false,
}) {
  const containerRef         = useRef(null);
  const creditsRef = useRef(null);
  const viewerRef            = useRef(null);
  const entityMapRef         = useRef({});
  const googleOkRef          = useRef(null); // null = loading, true = ok, false = failed
  const googleInitRef        = useRef(null); // starts the Google tileset on demand
  // Latest props mirrored into refs so effects can read them without re-running
  const layersRef            = useRef(layers);
  const selectedIdRef        = useRef(selectedBuilding?.building_id ?? null);
  const currentFloorIdxRef   = useRef(currentFloorIdx);
  const buildingGroupsRef    = useRef(new Map()); // building_id -> { ents, isSelected, floorIdx }
  // Declared before the effects that read these refs, so it runs first each commit
  useEffect(() => {
    layersRef.current          = layers;
    selectedIdRef.current      = selectedBuilding?.building_id ?? null;
    currentFloorIdxRef.current = currentFloorIdx;
  });
  const pendingCityRef       = useRef(city);
  const dynamicBuildings = useMemo(
    () => (buildings || []).filter(b => !(allBuildings || []).some(ab => ab.building_id === b.building_id)),
    [buildings, allBuildings]
  );
  const targetBuildings = useMemo(
    () => [...dynamicBuildings, ...(allBuildings || [])],
    [dynamicBuildings, allBuildings]
  );
  const dynamicParcels = useMemo(
    () => (parcels || []).filter(p => !(allParcels || []).some(ap => ap.parcel_id === p.parcel_id)),
    [parcels, allParcels]
  );
  const targetParcels = useMemo(
    () => [...dynamicParcels, ...(allParcels || [])],
    [dynamicParcels, allParcels]
  );
  const buildingsRef         = useRef(targetBuildings);
  const tilesetRef           = useRef(null);
  const googleTilesetRef     = useRef(null);
  const interiorEntRef       = useRef([]);
  const singleFloorEntRef    = useRef([]);  // on-demand floor BIM entities (current floor only)
  const cityEntitiesRef      = useRef([]);  // all ULPIN entities for the active city view
  const tileReadyRef         = useRef(false); // true once Google 3D tiles have initially loaded
  const flyToFloorRef        = useRef(null);
  const isFlyingRef          = useRef(false);
  // ── Stable callback refs — prevent stale-closure in the one-time setup effect ──
  const onBuildingClickRef   = useRef(onBuildingClick);
  const onCitySelectRef      = useRef(onCitySelect);
  const cityRef              = useRef(city);

  useEffect(() => { buildingsRef.current      = targetBuildings; }, [targetBuildings]);
  useEffect(() => { onBuildingClickRef.current = onBuildingClick; }, [onBuildingClick]);
  useEffect(() => { onCitySelectRef.current    = onCitySelect;    }, [onCitySelect]);
  useEffect(() => { cityRef.current            = city;            }, [city]);

  // ── Silky-Smooth Cinematic Camera Flight ──────────────────────────────────
  // Uses preRender-loop frame-by-frame animation for ZERO phase-break stutters.
  // A single continuous animation drives the camera along a bezier altitude arc
  // with no chained flyTo callbacks and no 1-frame pauses between phases.
  const prewarmRef = useRef(prewarm);
  useEffect(() => { prewarmRef.current = prewarm; }, [prewarm]);
  const flyToTarget = useCallback((targetCity) => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed()) {
      pendingCityRef.current = targetCity;
      return;
    }

    viewer.camera.cancelFlight();
    isFlyingRef.current = true;

    // Moderate globe LOD (SSE 2.0 is Cesium's default and loads ~4x more tiles
    // than SSE 4; it was being forced on permanently after the first flight).
    const globeSSE = targetCity ? Q.globeSseCity : Q.globeSseOrbit;
    if (viewer.scene?.globe) {
      viewer.scene.globe.maximumScreenSpaceError = globeSSE;
    }

    const onFlightEnd = () => {
      isFlyingRef.current = false;
      if (viewer && !viewer.isDestroyed() && viewer.scene?.globe) {
        viewer.scene.globe.maximumScreenSpaceError = globeSSE;
      }
    };

    if (!targetCity && prewarmRef.current) {
      // Behind the landing page the city preload owns the camera; it puts
      // the camera back in orbit when it finishes or is stopped.
      onFlightEnd();
      return;
    }

    if (!targetCity) {
      // Back to globe space orbit (12,500 km)
      viewer.camera.flyTo({
        destination: Cartesian3.fromDegrees(75.0, 19.0, 12500000),
        orientation: { heading: 0, pitch: CesiumMath.toRadians(-89.9), roll: 0 },
        duration: 3.8,
        easingFunction: EasingFunction.CUBIC_IN_OUT,
        complete: onFlightEnd,
        cancel:   onFlightEnd,
      });
      return;
    }

    const pos = CITY_POSITIONS[targetCity];
    if (!pos) { onFlightEnd(); return; }

    const curAlt = viewer.camera.positionCartographic?.height ?? 12500000;
    const isFromOrbit = curAlt > 2000000; // Orbit view is > 2,000 km (typically 12,500 km)

    if (isFromOrbit) {
      // ── Space Orbit → City: Direct descent from orbit into city viewpoint ──
      viewer.camera.flyTo({
        destination: Cartesian3.fromDegrees(pos.lon, pos.lat, pos.height),
        orientation: {
          heading: CesiumMath.toRadians(pos.headingDeg ?? 0),
          pitch:   CesiumMath.toRadians(pos.pitchDeg   ?? -24),
          roll:    0.0,
        },
        duration: 5.2,
        easingFunction: EasingFunction.CUBIC_IN_OUT,
        complete: onFlightEnd,
        cancel:   onFlightEnd,
      });
      return;
    }

    // ── City → City: Single continuous Great Circle flight across Earth ───────
    // Key design elements:
    // 1. Calculated maximumHeight (260km - 950km):
    //    - Stays in low Earth orbit where the Earth fills 100% of the screen.
    //    - NEVER enters deep space (which happens at 12,000km).
    //    - NEVER skims low at 35km (which causes blurry texture smear artifacts).
    //    - Uses crisp, pre-cached global satellite textures at altitude.
    // 2. Cesium's native flyTo engine:
    //    - Pre-streams destination 3D building tiles during flight (preloadFlightCamera).
    //    - Follows a true Great Circle geodesic arc on the WGS84 ellipsoid.
    //    - Zero phase breaks, zero sudden pauses, silky-smooth 60fps.
    const startPos = viewer.camera.position;
    const targetPos = Cartesian3.fromDegrees(pos.lon, pos.lat, pos.height);
    const dist = Cartesian3.distance(startPos, targetPos);
    const distKm = dist / 1000;

    // Suborbital peak altitude:
    // Short hop  (BLR <-> BOM ~840km):  ~260km  (Indian peninsula fills viewport)
    // Medium hop (BOM <-> SIN ~3850km): ~600km  (Asia-Pacific curvature fills viewport)
    // Long hop   (India <-> RTM ~7000km): ~950km (Eurasian landmass fills viewport)
    const peakHeight = Math.min(1000000, Math.max(260000, 100000 + Math.pow(distKm, 0.75) * 1150));
    const duration = Math.min(6.8, Math.max(4.6, 4.0 + Math.pow(distKm, 0.5) * 0.035));

    viewer.camera.flyTo({
      destination: targetPos,
      orientation: {
        heading: CesiumMath.toRadians(pos.headingDeg ?? 0),
        pitch:   CesiumMath.toRadians(pos.pitchDeg   ?? -24),
        roll:    0.0,
      },
      duration,
      maximumHeight: peakHeight,
      easingFunction: EasingFunction.CUBIC_IN_OUT,
      complete: onFlightEnd,
      cancel:   onFlightEnd,
    });
  }, []);


  // ── First-person interior camera: fly inside building at exact floor level ──
  const flyToFloor = useCallback((building, floorIdx, floorsList) => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed() || !building) return;

    const { lon, lat } = building;
    const absH = Math.abs(building.height || 40);
    const totalFloors = floorsList?.length || building.floor_count || 10;
    const floorH = absH / Math.max(totalFloors, 1);
    const floorBase = floorsList?.[floorIdx]?.z_min
      ? Math.max(0, floorsList[floorIdx].z_min - (building.ground_elevation || 0))
      : floorIdx * floorH;

    // ── True terrain elevation at building coordinate (ellipsoid height) ────
    const carto = Cartographic.fromDegrees(lon, lat);
    let terrainElev = viewer.scene.globe.getHeight(carto);
    if (terrainElev === undefined || terrainElev === null || isNaN(terrainElev) || terrainElev < -50) {
      if (typeof building.ground_elevation === 'number' && building.ground_elevation > 0) {
        terrainElev = building.ground_elevation;
      } else if (lat > 12.5 && lat < 13.5) {
        terrainElev = 920; // Bengaluru Deccan plateau elevation
      } else if (lat > 18.5 && lat < 19.5) {
        terrainElev = 12;  // Mumbai coastal elevation
      } else if (lat > 1.1 && lat < 1.5) {
        terrainElev = 15;  // Singapore
      } else {
        terrainElev = 2;
      }
    }

    // Stand in the corridor: 1.7m above the floor slab (human eye height)
    // Terrain elevation must be added to floor elevation so camera stays above ground surface!
    const camZ = terrainElev + (building.is_underground ? -Math.abs(floorBase) : floorBase) + 1.7;

    const baseScale = 0.00010 + (Math.min(building.floor_count || 10, 45) / 45) * 0.00007;
    const bD = baseScale;

    // Position: stand at the south end of the central corridor looking north along the hallway
    const camLat = lat - bD * 0.45;

    viewer.camera.cancelFlight();
    viewer.camera.flyTo({
      destination: Cartesian3.fromDegrees(lon, camLat, camZ),
      orientation: {
        // Look straight along the corridor axis (+lat direction = north)
        heading: CesiumMath.toRadians(0),
        pitch:   CesiumMath.toRadians(-2),  // Human eye level looking straight forward down the hallway
        roll:    0,
      },
      duration: 1.8,
      easingFunction: EasingFunction.SINUSOIDAL_IN_OUT,
    });
  }, []);

  // Expose flyToFloor via callback so App.jsx can trigger it
  useEffect(() => {
    flyToFloorRef.current = flyToFloor;
    if (onFlyToFloorReady) onFlyToFloorReady(flyToFloor);
  }, [flyToFloor, onFlyToFloorReady]);

  // ── Camera Zoom and Reset controls for Workbench Cockpit ────────────────────
  const handleZoomIn = useCallback(() => {
    const v = viewerRef.current;
    if (!v || v.isDestroyed()) return;
    const h = v.camera.positionCartographic?.height || 10000;
    v.camera.zoomIn(Math.max(50, h * 0.35));
  }, []);

  const handleZoomOut = useCallback(() => {
    const v = viewerRef.current;
    if (!v || v.isDestroyed()) return;
    const h = v.camera.positionCartographic?.height || 10000;
    v.camera.zoomOut(Math.max(50, h * 0.45));
  }, []);

  const handleResetCamera = useCallback(() => {
    const v = viewerRef.current;
    if (!v || v.isDestroyed()) return;
    flyToTarget(cityRef.current);
  }, [flyToTarget]);

  const handleFlyToCoords = useCallback(({ lon, lat, height = 500, pitch = -35, heading = 0 }) => {
    const v = viewerRef.current;
    if (!v || v.isDestroyed()) return;
    v.camera.flyTo({
      destination: Cartesian3.fromDegrees(lon, lat, height),
      orientation: {
        heading: CesiumMath.toRadians(heading),
        pitch: CesiumMath.toRadians(pitch),
        roll: 0.0,
      },
      duration: 4.8,
      easingFunction: EasingFunction.SINUSOIDAL_IN_OUT,
    });
  }, []);

  // ── Slant view: cinematic 45° oblique angle from current position ────────
  const handleSlantView = useCallback(() => {
    const v = viewerRef.current;
    if (!v || v.isDestroyed()) return;
    const carto = v.camera.positionCartographic;
    const h = Math.max(carto?.height || 1000, 400);
    const lon = CesiumMath.toDegrees(carto?.longitude || 0);
    const lat = CesiumMath.toDegrees(carto?.latitude  || 0);
    v.camera.flyTo({
      destination: Cartesian3.fromDegrees(lon, lat, h),
      orientation: {
        heading: v.camera.heading,
        pitch:   CesiumMath.toRadians(-35),
        roll:    0,
      },
      duration: 1.4,
      easingFunction: EasingFunction.SINUSOIDAL_IN_OUT,
    });
  }, []);

  // ── Top view: straight-down nadir / map view from current position ───────
  const handleTopView = useCallback(() => {
    const v = viewerRef.current;
    if (!v || v.isDestroyed()) return;
    const carto = v.camera.positionCartographic;
    const h = Math.max(carto?.height || 1000, 400);
    const lon = CesiumMath.toDegrees(carto?.longitude || 0);
    const lat = CesiumMath.toDegrees(carto?.latitude  || 0);
    v.camera.flyTo({
      destination: Cartesian3.fromDegrees(lon, lat, h),
      orientation: {
        heading: v.camera.heading,
        pitch:   CesiumMath.toRadians(-89.9),
        roll:    0,
      },
      duration: 1.4,
      easingFunction: EasingFunction.SINUSOIDAL_IN_OUT,
    });
  }, []);

  useEffect(() => {
    if (onCameraControlsReady) {
      onCameraControlsReady({
        zoomIn:      handleZoomIn,
        zoomOut:     handleZoomOut,
        resetCamera: handleResetCamera,
        flyToCoords: handleFlyToCoords,
        slantView:   handleSlantView,
        topView:     handleTopView,
      });
    }
  }, [handleZoomIn, handleZoomOut, handleResetCamera, handleFlyToCoords, handleSlantView, handleTopView, onCameraControlsReady]);

  // ── Initialize Cesium Viewer once on mount ──────────────────────────────────
  useEffect(() => {
    if (!containerRef.current || viewerRef.current) return;

    // High-resolution photorealistic satellite imagery via ESRI World Imagery (Maxar/DigitalGlobe sub-meter)
    // Delivers 30cm to 1m per-pixel crisp optical satellite photography worldwide (including Bengaluru, Mumbai, Netherlands, Singapore)
    const baseLayer = ION_ENABLED
      ? ImageryLayer.fromWorldImagery({ style: IonWorldImageryStyle.AERIAL })
      : ImageryLayer.fromProviderAsync(ArcGisMapServerImageryProvider.fromUrl(ARCGIS_WORLD_IMAGERY, {
          credit: new Credit('Powered by <a href="https://www.esri.com" target="_blank" rel="noreferrer">Esri</a>', true),
        }));

    // 3D elevation terrain with realistic water masking (ion only; else the ellipsoid)
    const terrain = ION_ENABLED
      ? Terrain.fromWorldTerrain({
          requestWaterMask: true,
          requestVertexNormals: false, // only needed for globe lighting, which is disabled
        })
      : undefined;

    const viewer = new Viewer(containerRef.current, {
      animation:            false,
      baseLayerPicker:      false,
      fullscreenButton:     false,
      geocoder:             false,
      homeButton:           false,
      infoBox:              false,
      navigationHelpButton: false,
      sceneModePicker:      false,
      selectionIndicator:   false,
      timeline:             false,
      shadows:              false,
      creditContainer:      creditsRef.current,   // the providers of map and models require it to be visible
      baseLayer,
      terrain,
      // ── Performance: render on-demand, but always render during camera movement ──
      // requestRenderMode stops Cesium burning CPU when scene is idle.
      // maximumRenderTimeChange:1/60 ensures at least 60fps during active camera use.
      requestRenderMode:          true,
      maximumRenderTimeChange:    1 / 60,
      contextOptions: {
        webgl: {
          antialias:                 Q.antialias, // high: true (original); balanced: false (FXAA-only)
          powerPreference:           'high-performance',
          preserveDrawingBuffer:     false, // true forces a buffer copy every frame
        },
      },
    });

    viewerRef.current = viewer;
    window.__CESIUM_VIEWER__ = viewer;

    // Preemptively pre-warm elevation and satellite tiles for Bengaluru, Mumbai, Rotterdam, Singapore
    showGlobeWhenOffline(viewer, baseLayer, terrain);
    preloadPilotCities(viewer, baseLayer);

    // ── Resolution scaling (preset-driven) ────────────────────────────────────
    // useBrowserRecommendedResolution=false lets us set resolutionScale explicitly.
    // `high` preset: Infinity → no cap → native DPR → resolutionScale = 1.0.
    // `balanced` preset: cap at 1.5 → fewer pixels on HiDPI screens.
    // Resolution scale, MSAA, HDR, FXAA, globe detail, water, atmosphere: from the preset.
    applyQualityToViewer(viewer, Q);
    // Add ?perf to the URL to show the FPS counter
    if (new URLSearchParams(window.location.search).has('perf')) {
      viewer.scene.debugShowFramesPerSecond = true;

      // Dev-only perf measurement helper
      window.__perfReport = () => {
        return new Promise((resolve) => {
          console.log('[perfReport] Sampling scene.postRender for 5 seconds...');
          const frameDeltas = [];
          let lastTime = performance.now();
          const removeListener = viewer.scene.postRender.addEventListener(() => {
            const now = performance.now();
            const delta = now - lastTime;
            lastTime = now;
            if (delta > 0 && delta < 5000) {
              frameDeltas.push(delta);
            }
          });

          setTimeout(() => {
            removeListener();
            frameDeltas.sort((a, b) => a - b);
            const count = frameDeltas.length;
            const totalMs = frameDeltas.reduce((a, b) => a + b, 0);
            const avgFps = count > 0 && totalMs > 0 ? (count / (totalMs / 1000)) : 0;
            const p50 = count > 0 ? frameDeltas[Math.floor(count * 0.50)] : 0;
            const p95 = count > 0 ? frameDeltas[Math.floor(count * 0.95)] : 0;
            const entCount = viewer.entities?.values?.length ?? 0;
            const primCount = viewer.scene?.primitives?.length ?? 0;

            console.log(
              `[perfReport] 5s summary:\n` +
              `  Average FPS: ${avgFps.toFixed(1)}\n` +
              `  Frame Time p50: ${p50.toFixed(2)} ms\n` +
              `  Frame Time p95: ${p95.toFixed(2)} ms\n` +
              `  Entities: ${entCount}\n` +
              `  Primitives: ${primCount}`
            );
            resolve({
              avgFps: Number(avgFps.toFixed(1)),
              p50: Number(p50.toFixed(2)),
              p95: Number(p95.toFixed(2)),
              entities: entCount,
              primitives: primCount,
            });
          }, 5000);
        });
      };
    }

    // Fog: disable so ocean/land stays photorealistic-sharp at all distances
    try {
      if (viewer.scene.fog) {
        viewer.scene.fog.enabled               = false;
        viewer.scene.fog.density               = 0.0;
        viewer.scene.fog.screenSpaceErrorFactor = 0.0;
      }
    } catch {}

    // Anisotropic filtering — sharp textures at oblique angles (8x, not max, for perf)
    try {
      if (viewer.scene?.context?.maximumTextureFilterAnisotropy) {
        baseLayer.maximumAnisotropy = Math.min(
          viewer.scene.context.maximumTextureFilterAnisotropy, 8
        );
      }
    } catch {}

    // Post-processing: FXAA on (cheap anti-alias). Bloom OFF — expensive GPU pass.
    if (viewer.scene.postProcessStages?.fxaa) {
      viewer.scene.postProcessStages.fxaa.enabled = Q.fxaa;
    }
    try {
      if (viewer.scene.postProcessStages?.bloom) {
        viewer.scene.postProcessStages.bloom.enabled = false; // Disabled: expensive GPU render pass
      }
    } catch {}
    if (viewer.scene.postProcessStages?.ambientOcclusion) {
      viewer.scene.postProcessStages.ambientOcclusion.enabled = false;
    }

    // ── Camera controller: Responsive & fluid navigation ────────────────────
    const ctrl = viewer.scene.screenSpaceCameraController;
    if (ctrl) {
      ctrl.enableCollisionDetection = false; // No terrain collision raycasts during movement
      ctrl.inertiaSpin          = 0.75; // Responsive spin — lower = less sluggish
      ctrl.inertiaTranslate     = 0.75; // Responsive pan
      ctrl.inertiaZoom          = 0.70; // Responsive zoom
      ctrl.zoomFactor           = 2.0;  // Gentler zoom speed (was 3.0)
      ctrl.minimumZoomDistance  = 0.5;  // Allow camera inside buildings
      ctrl.maximumZoomDistance  = 35000000;
      ctrl.bounceAnimationTime  = 0.5;
    }

    // ── Globe: Balanced photorealistic settings ─────────────────────────────
    const globe = viewer.scene.globe;
    globe.baseColor                 = Color.fromCssColorString('#090909');
    globe.preloadAncestors          = true;
    globe.preloadSiblings           = false;  // Never load off-screen tiles (main cause of stutter)
    globe.tileCacheSize             = Q.tileCacheSize; // preset-driven memory budget
    globe.loadingDescendantLimit    = 4;      // Fewer simultaneous LOD levels = less threadlock
    globe.maximumScreenSpaceError   = Q.globeSseOrbit; // preset-driven detail
    globe.depthTestAgainstTerrain   = false;  // Required: keeps extruded polygons above terrain
    globe.enableLighting            = false; // Full illumination — true satellite daylight everywhere
    globe.showGroundAtmosphere      = true;  // Natural atmospheric haze on limb horizon
    // Enable water animation/shimmer on ocean surfaces
    try { globe.showWaterEffect = Q.water; } catch {}
    // Occlusion culling for underground features
    try { globe.undergroundColor = Color.fromCssColorString('#000000').withAlpha(0.0); } catch {}

    // Sky atmosphere: more vibrant, richer blue rim + sunrise/sunset hues
    if (viewer.scene.skyAtmosphere) {
      viewer.scene.skyAtmosphere.show              = true;  // Luminous Earth atmospheric rim
      viewer.scene.skyAtmosphere.brightnessShift   = 0.20;  // Brighter, more vivid limb glow
      viewer.scene.skyAtmosphere.saturationShift   = 0.45;  // Rich saturated blue sky at horizon
      viewer.scene.skyAtmosphere.hueShift          = 0.0;   // Pure natural hue
      try { viewer.scene.skyAtmosphere.perFragmentAtmosphere = Q.atmosphere; } catch {} // Per-pixel smooth gradient
    }

    // SkyBox: keep default Cesium stars for authentic deep space look in orbit view
    // (Cesium uses its own built-in star catalog — no override needed)

    // ── Ambient Globe Auto-Rotation in Space Orbit ────────────────────────────
    // In Earth space orbit (!city), smoothly rotate the globe when idle.
    // Seamlessly pauses the instant user interacts (drag/wheel/touch) or enters a city.
    let lastSpinTime = performance.now();
    let isUserInteracting = false;
    let isDragging = false;
    let resumeTimer = null;

    const startInteraction = () => {
      isDragging = true;
      isUserInteracting = true;
      if (resumeTimer) clearTimeout(resumeTimer);
    };

    const stopInteraction = () => {
      isDragging = false;
      isUserInteracting = false;
      if (resumeTimer) clearTimeout(resumeTimer);
      resumeTimer = setTimeout(() => {
        isUserInteracting = false;
        lastSpinTime = performance.now();
        // Request a render after interaction ends so the scene settles correctly
        if (viewer && !viewer.isDestroyed()) viewer.scene.requestRender();
      }, 1800);
    };

    const onWheel = () => {
      isUserInteracting = true;
      if (resumeTimer) clearTimeout(resumeTimer);
      resumeTimer = setTimeout(() => {
        isUserInteracting = false;
        lastSpinTime = performance.now();
      }, 1800);
    };

    const canvas = viewer.canvas;
    canvas.addEventListener('pointerdown', startInteraction, { passive: true });
    canvas.addEventListener('wheel', onWheel, { passive: true });
    window.addEventListener('pointerup', stopInteraction, { passive: true });

    // ── Globe auto-spin RAF loop (works with requestRenderMode) ─────────────
    // requestRenderMode stops Cesium rendering every frame. The spin loop needs
    // its own rAF to keep scheduling frames while the globe is rotating in orbit.
    let spinRafId = null;
    function spinLoop() {
      if (!viewer || viewer.isDestroyed()) return;
      const now = performance.now();
      // Slow orbit rotation does not need 60 fps; ~30 fps halves the GPU work.
      // `balanced` preset caps to 33ms; `high` preset uses spinMinMs=0 (uncapped).
      if (Q.spinMinMs > 0 && now - lastSpinTime < Q.spinMinMs) {
        spinRafId = requestAnimationFrame(spinLoop);
        return;
      }
      const dt = Math.min((now - lastSpinTime) / 1000, 0.1);
      lastSpinTime = now;

      // Only auto-spin when:
      // 1. No city is active (space orbit mode)
      // 2. User is not currently dragging/zooming (idle)
      // 3. Camera is high in space (> 2,500,000 meters)
      // 4. No camera flight is in progress
      if (
        !cityRef.current &&
        !isDragging &&
        !isUserInteracting &&
        !isFlyingRef.current &&
        viewer.camera.positionCartographic?.height > 2500000
      ) {
        // Serene, silky-smooth orbital rotation (approx 0.045 deg/sec)
        const spinAngle = 0.0008 * dt;
        viewer.scene.camera.rotate(Cartesian3.UNIT_Z, -spinAngle);
        // Explicitly request a new frame so requestRenderMode doesn't skip it
        viewer.scene.requestRender();
      }
      spinRafId = requestAnimationFrame(spinLoop);
    }
    spinRafId = requestAnimationFrame(spinLoop);
    const removePreRender = { removeEventListener: () => { if (spinRafId) cancelAnimationFrame(spinRafId); } };

    let isCancelled = false;
    let googleLoading = false;     // Google 3D Tiles request in flight for this viewer

    // ── Google Photorealistic 3D Tiles ── Ion Asset 2275207 ─────────────────────
    // Dataset  : Google Maps Platform 3D Photogrammetry Mesh
    // Asset ID : 2275207  (createGooglePhotorealistic3DTileset / fromIonAssetId)
    // Server   : tile.googleapis.com:443  (HTTP/2, global CDN)
    // Library  : cesium ^1.145.0  |  vite-plugin-cesium ^1.2.23
    async function initGoogle3DTiles() {
      if (!ION_ENABLED && !_gmapsKey) {
        googleOkRef.current = false;   // no way to authenticate: skip quietly
        tileReadyRef.current = true;
        return;
      }
      try {
        const tilesetOptions = {
          maximumScreenSpaceError:        Q.googleSse, // high: 12; balanced: 16
          skipLevelOfDetail:              true, // Skip intermediate LODs directly to finest detail
          baseScreenSpaceError:           1024,
          skipScreenSpaceErrorFactor:     16,
          skipLevels:                     1,
          immediatelyLoadDesiredLevelOfDetail: false,
          loadSiblings:                   false, // Don't download tiles outside the camera view
          cullWithChildrenBounds:         true,  // High-performance frustum culling
          cullRequestsWhileMoving:        true,  // Abort stale requests while camera is flying
          cullRequestsWhileMovingMultiplier: 60.0, // Prioritize destination viewpoint
          preloadWhenHidden:              false,
          preloadFlightCamera:            true,  // Pre-load tiles at destination viewpoint
          dynamicScreenSpaceError:        true,  // Smoothly relax SSE during rapid camera motion
          dynamicScreenSpaceErrorDensity: 0.002,
          dynamicScreenSpaceErrorFactor:  4.0,
          // maximumMemoryUsage was removed in Cesium 1.110 (silently ignored). Use cacheBytes.
          cacheBytes:                     Q.googleCacheMb * MB,
          showCreditsOnScreen:            true,  // Google wants its sources in a line, not behind a link
          maximumCacheOverflowBytes:      (Q.googleCacheMb / 2) * MB,
        };

        let googleTileset;
        try {
          googleTileset = await createGooglePhotorealistic3DTileset({
            onlyUsingWithGoogleGeocoder: true,
          }, tilesetOptions);
        } catch {
          // Direct fallback to Cesium Ion Asset 2275207
          googleTileset = await Cesium3DTileset.fromIonAssetId(2275207, tilesetOptions);
        }
        if (isCancelled || viewer.isDestroyed() || !googleTileset) return;

        viewer.scene.primitives.add(googleTileset);
        googleTilesetRef.current = googleTileset;
        // Hyperrealistic Google 3D Tiles visible GLOBALLY across all views!
        googleTileset.show = layers.google3d ?? true;
        googleOkRef.current = true;
        tileReadyRef.current = true;

        cityEntitiesRef.current.forEach(e => {
          if (e && !e.isDestroyed?.()) e.show = true;
        });
        // Request render so newly loaded tiles appear immediately
        if (!viewer.isDestroyed()) viewer.scene.requestRender();

        googleTileset.initialTilesLoaded.addEventListener(() => {
          tileReadyRef.current = true;
          cityEntitiesRef.current.forEach(e => {
            if (e && !e.isDestroyed?.()) e.show = true;
          });
          if (!viewer.isDestroyed()) viewer.scene.requestRender();
        });
      } catch (err) {
        console.warn('Google 3D Tiles init:', err?.message || err);
        // Google tiles unavailable -> fall back to OSM Buildings
        googleOkRef.current = false;
        if (tilesetRef.current) tilesetRef.current.show = true;
        tileReadyRef.current = true;
        cityEntitiesRef.current.forEach(e => {
          if (e && !e.isDestroyed?.()) e.show = true;
        });
      }
    }
    // Google 3D Tiles are the heaviest layer. Presets that start with them off
    // (Low) do not download them at all until the user turns the layer on.
    googleInitRef.current = () => {
      // The guard is per viewer: a viewer created again (React StrictMode, remount) must load
      // its own tileset, even while the destroyed viewer's request is still in flight.
      if (googleLoading || googleTilesetRef.current) return Promise.resolve();
      googleLoading = true;
      return initGoogle3DTiles().finally(() => { googleLoading = false; });
    };
    const googleStart = (layers.google3d ?? Q.google3d) ? googleInitRef.current() : Promise.resolve();
    // (City tiles are preloaded behind the landing page: see the prewarm effect.)
    googleStart.catch(() => {});

    // ── 3D Architectural Buildings Layer (OSM) ──────────────────────────────
    async function init3DBuildings() {
      if (!ION_ENABLED) return;        // OSM Buildings are an ion asset
      try {
        const osmTileset = await createOsmBuildingsAsync({
          defaultColor: Color.fromCssColorString('#ded8c4'),
          showCreditsOnScreen: true,
        });
        if (isCancelled || viewer.isDestroyed() || !osmTileset) return;

        osmTileset.maximumScreenSpaceError = 16; // Optimal geometric detail without pop-in
        osmTileset.skipLevelOfDetail = true;
        osmTileset.cullRequestsWhileMoving = true;
        osmTileset.cacheBytes = 192 * MB;
        osmTileset.maximumCacheOverflowBytes = 96 * MB;
        viewer.scene.primitives.add(osmTileset);
        tilesetRef.current = osmTileset;
        // Google Photorealistic tiles already contain buildings; drawing OSM on
        // top doubles the geometry. In `high`, OSM is shown by default (original
        // behaviour). In `balanced`, it is hidden unless the user turns it on,
        // or Google tiles failed to load.
        osmTileset.show = (layers.tileset3d ?? Q.osmDefault) || googleOkRef.current === false;
      } catch (err) {
        console.warn('OSM Buildings init:', err?.message);
      }
    }
    init3DBuildings();

    // ── Click & Hover handlers for buildings & city pins ───────────────────
    const handler = new ScreenSpaceEventHandler(viewer.scene.canvas);
    handler.setInputAction((movement) => {
      const picked = viewer.scene.pick(movement.position);

      // 1. City globe pin
      const cityPin = picked?.id?.properties?.city_pin?.getValue?.();
      if (cityPin && onCitySelectRef.current) { onCitySelectRef.current(cityPin); return; }

      // 2. Our ULPIN entity — always read from ref so we always have the latest callback
      const bid = picked?.id?.properties?.building_id?.getValue?.();
      const floorIdx = picked?.id?.properties?.floor_index?.getValue?.();
      if (bid) { onBuildingClickRef.current(bid, null, typeof floorIdx === 'number' ? floorIdx : 0); return; }

      // 3. OSM or Google 3D Tileset building feature — match to nearest ULPIN building
      const isTilesetFeature = picked?.primitive === tilesetRef.current ||
        picked?.primitive === googleTilesetRef.current ||
        (picked?.content && (picked?.tileset === tilesetRef.current || picked?.tileset === googleTilesetRef.current));
      if (isTilesetFeature || picked?.tileset) {
        try {
          const cartesian = viewer.scene.pickPosition(movement.position);
          if (cartesian) {
            const carto = Cartographic.fromCartesian(cartesian);
            const clickLon = CesiumMath.toDegrees(carto.longitude);
            const clickLat = CesiumMath.toDegrees(carto.latitude);

            // Find nearest ULPIN building within 120m of click
            if (buildingsRef.current?.length) {
              let nearest = null, nearestDist = Infinity;
              buildingsRef.current.forEach(b => {
                const dLon = (b.lon - clickLon) * 111000 * Math.cos((b.lat * Math.PI) / 180);
                const dLat = (b.lat - clickLat) * 111000;
                const dist = Math.sqrt(dLon * dLon + dLat * dLat);
                if (dist < nearestDist) { nearestDist = dist; nearest = b; }
              });
              if (nearest && nearestDist < 120) { onBuildingClickRef.current(nearest.building_id); return; }
            }

            // Not a registry record: a placeholder for the clicked mesh, with a prototype ID
            const estH = picked?.getProperty?.('cesium#estimatedHeight');
            const levels = picked?.getProperty?.('building:levels');
            const bldgH = estH ? Number(estH) : (levels ? Number(levels) * 3.5 : 24);
            const virtualBuilding = ensureBuildingULPIN({
              building_id: `cad_${clickLon.toFixed(5)}_${clickLat.toFixed(5)}`,
              name: picked?.getProperty?.('name') ?? 'Cadastral Structure',
              city: cityRef.current ?? 'unknown',
              lon: clickLon, lat: clickLat,
              height: bldgH,
              floor_count: Math.max(1, Math.round(bldgH / 3.4)),
              ground_elevation: 0,
              roof_elevation: bldgH,
              source: '3D Cadastre Mesh',
              data_label: 'UNVERIFIED',
              validation_status: 'NOT_ASSESSED',
              floors: [],
            });
            // Pass virtual building directly so App.jsx can display it without a state lookup
            onBuildingClickRef.current(virtualBuilding.building_id, virtualBuilding);
            return;
          }
        } catch {}
      }

      // 4. Fallback: position-based proximity search (wider 80m radius)
      try {
        const cartesian = viewer.scene.pickPosition(movement.position);
        if (cartesian && buildingsRef.current?.length) {
          const carto = Cartographic.fromCartesian(cartesian);
          const clickLon = CesiumMath.toDegrees(carto.longitude);
          const clickLat = CesiumMath.toDegrees(carto.latitude);
          let nearest = null, nearestDist = Infinity;
          buildingsRef.current.forEach(b => {
            const dLon = (b.lon - clickLon) * 111000 * Math.cos((b.lat * Math.PI) / 180);
            const dLat = (b.lat - clickLat) * 111000;
            const dist = Math.sqrt(dLon * dLon + dLat * dLat);
            if (dist < nearestDist) { nearestDist = dist; nearest = b; }
          });
          if (nearest && nearestDist < 80) { onBuildingClickRef.current(nearest.building_id); return; }
        }
      } catch {}

      onBuildingClickRef.current(null);
    }, ScreenSpaceEventType.LEFT_CLICK);

    // Sync Cesium screen space event handler directly to start/stop interaction
    handler.setInputAction(startInteraction, ScreenSpaceEventType.LEFT_DOWN);
    handler.setInputAction(stopInteraction, ScreenSpaceEventType.LEFT_UP);
    handler.setInputAction(startInteraction, ScreenSpaceEventType.RIGHT_DOWN);
    handler.setInputAction(stopInteraction, ScreenSpaceEventType.RIGHT_UP);
    handler.setInputAction(startInteraction, ScreenSpaceEventType.MIDDLE_DOWN);
    handler.setInputAction(stopInteraction, ScreenSpaceEventType.MIDDLE_UP);

    // ── Ultra-Smooth MOUSE_MOVE: NEVER run scene.pick while dragging! ────────
    let hoverRaf = null;
    let lastHoverPick = 0;
    handler.setInputAction((movement) => {
      // While dragging the camera/globe, NEVER run scene.pick!
      // This completely eliminates the synchronous WebGL readPixels GPU pipeline stall during movement.
      if (isDragging) return;

      // scene.pick() renders the whole scene into a pick buffer; with Google 3D
      // tiles that is expensive, so limit hover picking to ~8 Hz.
      const nowMs = performance.now();
      if (nowMs - lastHoverPick < HOVER_PICK_MS) return;
      lastHoverPick = nowMs;

      if (hoverRaf) return;
      hoverRaf = requestAnimationFrame(() => {
        hoverRaf = null;
        if (viewer.isDestroyed() || isDragging) return;

        // In global orbit mode: only check pilot pins (fast entity pick, no heavy tileset pass)
        if (!cityRef.current) {
          try {
            const picked = viewer.scene.pick(movement.endPosition, 5, 5);
            const cityPin = picked?.id?.properties?.city_pin?.getValue?.();
            viewer.scene.canvas.style.cursor = cityPin ? 'pointer' : 'default';
          } catch {}
          return;
        }

        // Inside city view: check for building / tileset hover
        try {
          const picked = viewer.scene.pick(movement.endPosition);
          const bid = picked?.id?.properties?.building_id?.getValue?.();
          const cityPin = picked?.id?.properties?.city_pin?.getValue?.();
          const isTilesetHit = !!picked?.tileset || picked?.primitive === tilesetRef.current || picked?.primitive === googleTilesetRef.current;
          viewer.scene.canvas.style.cursor = (bid || cityPin || isTilesetHit) ? 'pointer' : 'default';
        } catch {}
      });
    }, ScreenSpaceEventType.MOUSE_MOVE);

    if (pendingCityRef.current) {
      flyToTarget(pendingCityRef.current);
    } else {
      // Immediately initialize camera at full Earth space orbit view centered over India
      viewer.camera.setView({
        destination: Cartesian3.fromDegrees(75.0, 19.0, 12500000),
        orientation: {
          heading: 0,
          pitch: CesiumMath.toRadians(-89.9),
          roll: 0,
        },
      });
    }

    return () => {
      isCancelled = true;
      googleTilesetRef.current = null;   // belonged to this viewer, destroyed with it
      if (resumeTimer) clearTimeout(resumeTimer);
      if (hoverRaf) cancelAnimationFrame(hoverRaf);
      canvas.removeEventListener('pointerdown', startInteraction);
      canvas.removeEventListener('wheel', onWheel);
      window.removeEventListener('pointerup', stopInteraction);
      try { removePreRender.removeEventListener(); } catch {}
      handler.destroy();
      try { delete window.__perfReport; } catch {}
      viewerRef.current?.destroy();
      viewerRef.current = null;
      tilesetRef.current = null;
      googleTilesetRef.current = null;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Preload the pilot cities while the landing page is up ─────────────────
  // The globe sits hidden behind the landing page. Visit each city from the
  // exact viewpoint a city flight ends at, until its terrain and Google 3D
  // tiles have loaded, so opening a city later finds them cached instead of
  // streaming them in front of you. Then return to the orbit view.
  useEffect(() => {
    if (!prewarm || !Q.prewarm) return undefined;
    let stop = false;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const orbit = (viewer) => {
      if (!viewer || viewer.isDestroyed() || cityRef.current) return;
      viewer.camera.setView({
        destination: Cartesian3.fromDegrees(75.0, 19.0, 12500000),
        orientation: { heading: 0, pitch: CesiumMath.toRadians(-89.9), roll: 0 },
      });
      viewer.scene.globe.maximumScreenSpaceError = Q.globeSseOrbit;
      viewer.scene.requestRender();
    };
    const report = { status: 'waiting', cities: [] };
    window.__PREWARM__ = report;
    (async () => {
      // Wait for the viewer and the Google tileset (or for it to be skipped).
      for (let i = 0; i < 300 && !stop; i++) {
        if (viewerRef.current && tileReadyRef.current) break;
        await sleep(100);
      }
      const viewer = viewerRef.current;
      if (stop || !viewer || viewer.isDestroyed()) return;
      report.status = 'running';
      for (const [id, pos] of Object.entries(CITY_POSITIONS)) {
        if (stop || viewer.isDestroyed()) break;
        // The viewer starts with a flight to the orbit view; a running flight
        // would carry the camera away from the city mid-load.
        viewer.camera.cancelFlight();
        viewer.camera.setView({
          destination: Cartesian3.fromDegrees(pos.lon, pos.lat, pos.height),
          orientation: {
            heading: CesiumMath.toRadians(pos.headingDeg ?? 0),
            pitch: CesiumMath.toRadians(pos.pitchDeg ?? -24),
            roll: 0,
          },
        });
        viewer.scene.globe.maximumScreenSpaceError = Q.globeSseCity;
        const t0 = performance.now();
        // Loaded = terrain and every visible tileset idle, after they have
        // started loading for this view (right after the jump they can still
        // report idle from the previous one), held for a moment.
        const idle = () => {
          if (!viewer.scene.globe.tilesLoaded) return false;
          const prims = viewer.scene.primitives;
          for (let i = 0; i < prims.length; i++) {
            const p = prims.get(i);
            if (p && p.show && p.tilesLoaded === false) return false;
          }
          return true;
        };
        let started = false;
        let idleSince = 0;
        while (!stop && !viewer.isDestroyed() && performance.now() - t0 < 30000) {
          viewer.scene.requestRender();
          await sleep(150);
          if (!idle()) { started = true; idleSince = 0; continue; }
          if (!idleSince) idleSince = performance.now();
          const held = performance.now() - idleSince;
          if ((started && held > 600) || held > 4000) break;
        }
        report.cities.push({ id, ms: Math.round(performance.now() - t0), altitude: Math.round(viewer.camera.positionCartographic.height) });
      }
      if (!stop) { report.status = 'done'; orbit(viewer); }
    })();
    return () => {
      stop = true;
      if (report.status !== 'done') report.status = 'stopped';
      orbit(viewerRef.current);
    };
  }, [prewarm]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Trigger flight when city or flyTimestamp changes ──────────────────────
  useEffect(() => {
    flyToTarget(city);
  }, [city, flyTimestamp, flyToTarget]);

  // ── Reactive toggle for 3D tileset layers ──────────────────────────────────
  useEffect(() => {
    if (tilesetRef.current) {
      tilesetRef.current.show = (layers.tileset3d ?? Q.osmDefault) || googleOkRef.current === false;
      viewerRef.current?.scene?.requestRender();
    }
  }, [layers.tileset3d]);

  useEffect(() => {
    if (googleTilesetRef.current) {
      googleTilesetRef.current.show = layers?.google3d ?? true;
      viewerRef.current?.scene?.requestRender();
    } else if (layers?.google3d && googleInitRef.current) {
      googleInitRef.current();   // first time on: load the tileset now
    }
  }, [layers?.google3d]);

  // ── Graphics quality: apply a new preset without recreating the viewer ──────
  useEffect(() => {
    if (!quality) return;
    setActiveQuality(quality);
    applyQualityToViewer(viewerRef.current, Q, { googleTileset: googleTilesetRef.current, city });
    if (tilesetRef.current && layers.tileset3d === undefined) tilesetRef.current.show = Q.osmDefault;
  }, [quality]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Drone surveys: add new ones, drop removed ones, follow the layer toggle ──
  const surveyEntriesRef = useRef(new Map());
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed()) return;
    const visible = layers?.surveys !== false;
    const wanted = new Map((surveys || []).map(sv => [sv.jobId, sv]));
    for (const [id, entry] of surveyEntriesRef.current) {
      if (!wanted.has(id)) {
        removeSurveyFromViewer(viewer, entry);
        surveyEntriesRef.current.delete(id);
      }
    }
    for (const [id, sv] of wanted) {
      if (!surveyEntriesRef.current.has(id)) surveyEntriesRef.current.set(id, addSurveyToViewer(viewer, sv, visible));
    }
    for (const entry of surveyEntriesRef.current.values()) {
      entry.visible = visible;
      if (entry.imagery) entry.imagery.show = visible;
      if (entry.tileset) entry.tileset.show = visible;
    }
    viewer.scene.requestRender();
  }, [surveys, layers?.surveys]);

  // ── Pause rendering while a full-screen page covers the globe ──────────────
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed()) return;
    viewer.useDefaultRenderLoop = !paused;
    if (!paused) viewer.scene.requestRender();
  }, [paused]);

  // ── Reactive toggle for dynamic solar shadows ─────────────────────────────
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed()) return;
    viewer.shadows = Boolean(layers?.shadows);
    viewer.terrainShadows = layers?.shadows ? ShadowMode.ENABLED : ShadowMode.DISABLED;
    viewer.scene.requestRender();
  }, [layers?.shadows]);


  // ── Interior mode: hide exterior building meshes so interior geometry is visible ──
  // When walking inside, exterior solid meshes block the camera. We hide them and
  // rely on our procedural floor slabs + corridor geometry instead.
  useEffect(() => {
    if (interiorMode) {
      if (tilesetRef.current) tilesetRef.current.show = false;
      if (googleTilesetRef.current) googleTilesetRef.current.show = false;
    } else {
      if (tilesetRef.current) tilesetRef.current.show = layers.tileset3d ?? Q.osmDefault;
      if (googleTilesetRef.current) googleTilesetRef.current.show = layers.google3d ?? true;
    }
    viewerRef.current?.scene?.requestRender();
  }, [interiorMode, layers.tileset3d, layers.google3d]);

  // Re-collect the city entity list after any entity change and request a frame
  const refreshCityEntities = useCallback((viewer) => {
    const all = [];
    viewer.entities.values.forEach(e => {
      if (!e.properties?.bim_floor?.getValue?.()) all.push(e);
    });
    cityEntitiesRef.current = all;
    all.forEach(e => { if (e && !e.isDestroyed?.()) e.show = true; });
    tileReadyRef.current = true;
    viewer.scene.requestRender(); // requestRenderMode: make the change visible
  }, []);

  // ── Render / update parcel boundaries & building entities ─────────────────
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer) return;

    viewer.entities.removeAll();
    interiorEntRef.current = [];
    singleFloorEntRef.current = [];
    entityMapRef.current = {};

    // 1. Render interactive 3D pilot pins — ONLY on landing page (no city selected)
    //    When inside any city, all pins are hidden so the skyline is uncluttered.
    if (!city) {
      PILOT_PINS.forEach(pin => {
        viewer.entities.add({
          position: Cartesian3.fromDegrees(pin.lon, pin.lat, 25000),
          point: {
            pixelSize: 10,
            color: Color.fromCssColorString(pin.color),
            outlineColor: Color.WHITE,
            outlineWidth: 2.0,
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
            show: true,
          },
          label: {
            text: `${pin.code} · ${pin.name}`,
            font: '600 11px Inter, system-ui, sans-serif',
            fillColor: Color.WHITE,
            outlineColor: Color.fromCssColorString('#0a0a0a'),
            outlineWidth: 3.0,
            style: LabelStyle.FILL_AND_OUTLINE,
            verticalOrigin: VerticalOrigin.BOTTOM,
            horizontalOrigin: HorizontalOrigin.CENTER,
            pixelOffset: new Cartesian2(0, -10),
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
            showBackground: false,
            show: true,
          },
          properties: { city_pin: pin.id },
        });
      });
    }

    // 2. Cadastral Parcels (NAKSHA Cadastral Parcels - Class S)
    if (layers?.parcels && targetParcels?.length) {
      targetParcels
        .filter(p => (!city || p.city === city) && p.city !== 'simulation' && p.city !== 'simcity')
        .forEach(p => {
          if (!p.coordinates || p.coordinates.length < 3) return;
          const validCoords = p.coordinates.every(([lon, lat]) => (
            typeof lon === 'number' && typeof lat === 'number' &&
            lon >= -180 && lon <= 180 && lat >= -90 && lat <= 90
          ));
          if (!validCoords) return;

          const coords = p.coordinates.map(([lon, lat]) => Cartesian3.fromDegrees(lon, lat, 0));

          // Semi-transparent cadastral parcel polygon on ground
          viewer.entities.add({
            name: `Cadastral Parcel: ${p.parcel_id}`,
            polygon: {
              hierarchy: new ConstantProperty(new PolygonHierarchy(coords)),
              classificationType: ClassificationType.BOTH,
              material: new ColorMaterialProperty(Color.fromCssColorString('#ffffff').withAlpha(0.12)),
              heightReference: HeightReference.CLAMP_TO_GROUND,
              shadows: ShadowMode.DISABLED,
            },
            properties: { parcel_id: p.parcel_id, is_parcel: true }
          });

          // Ground-clamped white border
          viewer.entities.add({
            polyline: {
              positions: [...coords, coords[0]],
              clampToGround: true,
              width: 2.5,
              material: Color.fromCssColorString('#e5e5e5'),
            },
            properties: { parcel_id: p.parcel_id, is_parcel: true }
          });

          // Floating parcel datum label
          const centerLon = p.coordinates.reduce((sum, c) => sum + c[0], 0) / p.coordinates.length;
          const centerLat = p.coordinates.reduce((sum, c) => sum + c[1], 0) / p.coordinates.length;
          viewer.entities.add({
            position: Cartesian3.fromDegrees(centerLon, centerLat, 3),
            label: {
              text: `${p.parcel_id}\n[${p.source_parcel_id || 'source not recorded'}]`,
              font: '700 9.5px Inter, monospace',
              fillColor: Color.fromCssColorString('#ebebeb'),
              outlineColor: Color.fromCssColorString('#0a0a0a'),
              outlineWidth: 3.0,
              style: LabelStyle.FILL_AND_OUTLINE,
              verticalOrigin: VerticalOrigin.CENTER,
              horizontalOrigin: HorizontalOrigin.CENTER,
              heightReference: HeightReference.CLAMP_TO_GROUND,
              disableDepthTestDistance: Number.POSITIVE_INFINITY,
              showBackground: true,
              backgroundColor: Color.fromCssColorString('#0a0a0a').withAlpha(0.85),
              backgroundPadding: new Cartesian2(6, 3),
              translucencyByDistance: new NearFarScalar(100, 1.0, 4500, 0.0),
              // `high`: parcel labels always visible. `balanced`: hide beyond Q.labelDist.
              ...(isFinite(Q.labelDist) ? { distanceDisplayCondition: new DistanceDisplayCondition(0, 4500) } : {}),
            },
            properties: { parcel_id: p.parcel_id, is_parcel: true }
          });
        });
    }

    // 3. Buildings: one tracked entity group per building, so a selection or
    //    floor change only rebuilds the affected buildings (see next effect).
    buildingGroupsRef.current = new Map();
    if (targetBuildings?.length) {
      targetBuildings
        .filter(b => (!city || b.city === city) && b.city !== 'simulation' && b.city !== 'simcity')
        .forEach(b => {
          const isSelected = selectedIdRef.current === b.building_id;
          const floorIdx   = currentFloorIdxRef.current;
          const ents = addBuildingEntities(viewer, b, {
            isSelected, currentFloorIdx: floorIdx, layers: layersRef.current,
          });
          buildingGroupsRef.current.set(b.building_id, { ents, isSelected, floorIdx });
          entityMapRef.current[b.building_id] = b.building_id;
        });
    }

    refreshCityEntities(viewer);
    // Deliberately NOT dependent on selectedBuilding / currentFloorIdx / explodedFloor /
    // interiorMode / the whole `layers` object: those used to wipe and rebuild every
    // parcel, building, slab and label on each click, floor step or layer toggle.
  }, [city, targetBuildings, targetParcels, layers.parcels, layers.buildings, layers.underground, layers.volumes]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Selection / floor-highlight change: rebuild ONLY the affected buildings ──
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed()) return;
    const groups = buildingGroupsRef.current;
    if (!groups || !groups.size) return;

    const selId = selectedBuilding?.building_id ?? null;
    const dirty = [];
    groups.forEach((g, id) => {
      const wantSelected = id === selId;
      if (g.isSelected !== wantSelected || (wantSelected && g.floorIdx !== currentFloorIdx)) dirty.push(id);
    });
    if (!dirty.length) return;

    const byId = new Map((targetBuildings || []).map(b => [b.building_id, b]));
    dirty.forEach(id => {
      const g = groups.get(id);
      g.ents.forEach(e => { try { viewer.entities.remove(e); } catch { /* already removed */ } });
      const b = byId.get(id);
      if (!b) { groups.delete(id); return; }
      const isSelected = id === selId;
      groups.set(id, {
        ents: addBuildingEntities(viewer, b, { isSelected, currentFloorIdx, layers: layersRef.current }),
        isSelected,
        floorIdx: currentFloorIdx,
      });
    });
    refreshCityEntities(viewer);
  }, [selectedBuilding?.building_id, currentFloorIdx]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── On-demand single-floor BIM geometry ──────────────────────────────────
  // When in interior mode, renders only the current floor's full 3D BIM
  // architecture — slabs, IfcSpace partitions, columns, corridors — and
  // swaps it out whenever the user navigates to a different floor.
  // This keeps GPU entity count constant regardless of total floor count.
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed()) return;

    // Remove previous single-floor entities
    singleFloorEntRef.current.forEach(e => {
      try { viewer.entities.remove(e); } catch {}
    });
    singleFloorEntRef.current = [];

    if (!interiorMode || !selectedBuilding || layers?.interior === false) return;

    // Build the full synthesised floor list (same as InteriorWalkthrough)
    const allFloors = buildFullFloorList(selectedBuilding);
    const clampedIdx = Math.min(Math.max(currentFloorIdx ?? 0, 0), allFloors.length - 1);
    const floorData  = allFloors[clampedIdx];
    if (!floorData) return;

    const newEnts = buildSingleFloorBIM(selectedBuilding, floorData, clampedIdx, viewer);
    singleFloorEntRef.current = newEnts;
    // Trigger a render so new BIM floor geometry appears immediately
    viewer.scene.requestRender();
  }, [selectedBuilding, currentFloorIdx, interiorMode, layers?.interior]);

  // ── Cinematic hero fly-to: always keeps building fully in frame ──────────────────
  // flyToBoundingSphere orbits around the building's center, guaranteeing
  // the building never scrolls out of view regardless of height or position.
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || !selectedBuilding || interiorMode) return;
    const b   = selectedBuilding;
    const absH = Math.max(Math.abs(b.height || 40), 20);

    const carto = Cartographic.fromDegrees(b.lon, b.lat);
    let groundElev = viewer.scene.globe.getHeight(carto);
    if (groundElev === undefined || groundElev === null || isNaN(groundElev) || groundElev < -50) {
      groundElev = (typeof b.ground_elevation === 'number' && b.ground_elevation > 0)
        ? b.ground_elevation
        : (b.lat > 12.5 && b.lat < 13.5 ? 920 : (b.lat > 18.5 && b.lat < 19.5 ? 12 : 10));
    }

    // Sphere center = horizontal building position at 45% of its height
    // This frames both lower podiums AND upper tower in the viewport
    const center = Cartesian3.fromDegrees(
      b.lon,
      b.lat,
      groundElev + absH * 0.45,
    );

    // Sphere radius frames the full building with comfortable margins
    const sphereRadius = Math.max(absH * 0.65, 50);
    const sphere = new BoundingSphere(center, sphereRadius);

    // Far enough back to show the whole height, and steep enough to look over the neighbours in a dense city.
    const rangeMultiplier = b.is_underground ? 1.2 : 2.3;
    const range = Math.max(absH * rangeMultiplier, 180);
    const offset = new HeadingPitchRange(
      CesiumMath.toRadians(32),   // heading: camera is SSW of building, looking NNE
      CesiumMath.toRadians(-42),
      range,
    );

    viewer.camera.flyToBoundingSphere(sphere, {
      duration: 2.8,
      offset,
      easingFunction: EasingFunction.SINUSOIDAL_IN_OUT,
    });
  }, [selectedBuilding, interiorMode]);

  return (
    <>
      <div
        ref={containerRef}
        id="cesium-viewer"
        style={{
          position: 'fixed',
          top:    0,
          left:   0,
          right:  0,
          bottom: 0,
          background: '#080808',
        }}
      />
      <div ref={creditsRef} id="map-credits" aria-label="Sources of the map" />
    </>
  );
}
