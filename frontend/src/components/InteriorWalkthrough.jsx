import { useState, useEffect, useCallback, useRef, useMemo, lazy, Suspense } from 'react';
import Building3DView from './Building3DView.jsx';

// Three.js walk scene, loaded when first opened.
const FirstPersonWalk = lazy(() => import('./FirstPersonWalk.jsx'));
import { floorMeta, getFloorRooms, buildFullFloorList } from '../utils/floorLayouts.js';
import { getFloorULPIN } from '../utils/ulpinGenerator.js';

export default function InteriorWalkthrough({ building, currentFloorIdx, onFloorChange, onEnter, onExit, isActive }) {
  const [expanded, setExpanded]     = useState(false);
  const [animating, setAnimating]   = useState(false);
  const [jumpInput, setJumpInput]   = useState('');
  const [jumpError, setJumpError]   = useState('');
  const [jumpPreview, setJumpPreview] = useState(null);
  const [activeTab, setActiveTab]   = useState('nav'); // 'nav' | 'bim'
  const [selectedUnitIdx, setSelectedUnitIdx] = useState(0);
  const jumpRef = useRef(null);

  // Build full floor list — always from floor_count, overlay named floors where defined
  const floors = useMemo(() => buildFullFloorList(building), [building]);

  const totalFloors  = floors.length;
  const clampedIdx   = Math.min(Math.max(currentFloorIdx ?? 0, 0), totalFloors - 1);
  const currentFloor = floors[clampedIdx];
  const meta = currentFloor ? floorMeta(currentFloor.label, clampedIdx, totalFloors) : null;

  const absH   = Math.abs(building?.height || 40);
  const floorH = absH / Math.max(totalFloors, 1);
  const elevPct = totalFloors > 1 ? (clampedIdx / (totalFloors - 1)) * 100 : 0;

  // Strata units on current floor
  const strataUnits = currentFloor?.strata_units || [];
  const activeUnit = strataUnits[selectedUnitIdx] || strataUnits[0] || null;

  const doFloorChange = useCallback((idx) => {
    setAnimating(true);
    setSelectedUnitIdx(0);
    setTimeout(() => setAnimating(false), 300);
    onFloorChange(idx);
  }, [onFloorChange]);

  const goUp   = useCallback(() => { if (clampedIdx < totalFloors - 1) doFloorChange(clampedIdx + 1); }, [clampedIdx, totalFloors, doFloorChange]);
  const goDown = useCallback(() => { if (clampedIdx > 0) doFloorChange(clampedIdx - 1); }, [clampedIdx, doFloorChange]);

  // ── Jump textbox logic ─────────────────────────────────────────────────────
  // Match a typed floor number to a floor index.
  // Rules: "0" or "G" → ground (idx 0), negative numbers → basement search,
  // positive numbers → match level_index or label containing that number.
  const resolveFloorInput = useCallback((raw) => {
    const s = raw.trim().toLowerCase();
    if (!s) return null;

    // "g" or "ground" → floor 0
    if (s === 'g' || s === 'ground') return 0;
    // "r" or "roof" → top floor
    if (s === 'r' || s === 'roof' || s === 'rooftop') return totalFloors - 1;
    // "b1", "b2" etc → basement levels
    const basementMatch = s.match(/^b(\d+)$/);
    if (basementMatch) {
      const level = -parseInt(basementMatch[1], 10);
      const found = floors.findIndex(f => f.level_index === level);
      if (found !== -1) return found;
      // fallback: search label
      const lbFound = floors.findIndex(f => f.label.toLowerCase().includes(`b${Math.abs(level)}`));
      return lbFound !== -1 ? lbFound : null;
    }
    // Plain number → match level_index, then label
    const num = parseInt(s, 10);
    if (!isNaN(num)) {
      // Direct level_index match
      const byIndex = floors.findIndex(f => f.level_index === num);
      if (byIndex !== -1) return byIndex;
      // Array position (1-based for user: "1" → floors[0])
      const byPos = num - 1;
      if (byPos >= 0 && byPos < totalFloors) return byPos;
    }
    return null;
  }, [floors, totalFloors]);

  // Live preview as user types
  const handleJumpInput = useCallback((e) => {
    const val = e.target.value;
    setJumpInput(val);
    setJumpError('');
    if (!val.trim()) { setJumpPreview(null); return; }
    const idx = resolveFloorInput(val);
    if (idx !== null) {
      setJumpPreview({ idx, label: floors[idx]?.label || `Floor ${idx + 1}` });
    } else {
      setJumpPreview(null);
    }
  }, [resolveFloorInput, floors]);

  const executeJump = useCallback(() => {
    const idx = resolveFloorInput(jumpInput);
    if (idx === null) {
      setJumpError(`No floor "${jumpInput}" found`);
      return;
    }
    doFloorChange(idx);
    setJumpInput('');
    setJumpPreview(null);
    setJumpError('');
    jumpRef.current?.blur();
  }, [jumpInput, resolveFloorInput, doFloorChange]);

  // Keyboard shortcuts
  useEffect(() => {
    if (!isActive) return;
    const onKey = (e) => {
      // Don't intercept when typing in the jump box
      if (document.activeElement === jumpRef.current) {
        if (e.key === 'Enter') { e.preventDefault(); executeJump(); }
        if (e.key === 'Escape') { setJumpInput(''); setJumpPreview(null); jumpRef.current?.blur(); }
        return;
      }
      if (e.key === 'ArrowUp'   || e.key === 'PageUp')   { e.preventDefault(); goUp();   }
      if (e.key === 'ArrowDown' || e.key === 'PageDown')  { e.preventDefault(); goDown(); }
      if (e.key === 'Escape') onExit();
      // Press "/" to focus floor jump box
      if (e.key === '/') { e.preventDefault(); jumpRef.current?.focus(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isActive, goUp, goDown, onExit, executeJump]);

  // Quick-jump landmark floors
  const quickFloors = (() => {
    const landmarks = [];
    landmarks.push({ label: 'G', idx: 0, title: 'Ground Floor' });
    // Any named special floors
    floors.forEach((f, fi) => {
      const l = f.label.toLowerCase();
      if ((l.includes('sky') || l.includes('lounge') || l.includes('observ') || l.includes('pool')) && fi !== 0 && fi !== totalFloors - 1) {
        landmarks.push({ label: f.label.replace(/floor\s*/i, 'F').slice(0, 8), idx: fi, title: f.label });
      }
    });
    // Mid building
    const mid = Math.floor(totalFloors / 2);
    if (mid > 0 && mid < totalFloors - 1) landmarks.push({ label: `F${floors[mid]?.level_index ?? mid}`, idx: mid, title: floors[mid]?.label || `Floor ${mid + 1}` });
    // Top
    if (totalFloors > 1) landmarks.push({ label: 'Top', idx: totalFloors - 1, title: floors[totalFloors - 1]?.label || 'Rooftop' });
    // Deduplicate by idx
    return landmarks.filter((l, i, arr) => arr.findIndex(x => x.idx === l.idx) === i).slice(0, 5);
  })();


  // ── viewMode: 'section' = whole building 3D dissection (default),
  // 'walk' = first-person inside the building, 'floor' = single floor plan ─
  const [viewMode, setViewMode] = useState('section');

  // ── Architectural Floor Plate Generator ──────────────────────────────────────
  // Produces a realistic floor plan (core + corridors + units) based on building archetype
  const floorRooms = useMemo(() => {
    return getFloorRooms(building, currentFloor, clampedIdx, totalFloors);
  }, [building, currentFloor, clampedIdx, totalFloors]);

  if (!building) return null;

  // ── Viewport: Single Floor Perspective + All-Floors Stacked Section ────────
  const FloorPerspectiveViewport = isActive ? (() => {
    const floorLabel = currentFloor?.label || `Floor ${clampedIdx + 1}`;
    const accentClr  = meta?.color || '#e5e5e5';
    const elev = (currentFloor?.z_min != null
      ? Math.max(0, currentFloor.z_min - (building.ground_elevation || 0))
      : floorH * clampedIdx).toFixed(1);
    const ceilH = currentFloor
      ? Math.max(0, (currentFloor.z_max || 0) - (currentFloor.z_min || 0)).toFixed(1)
      : floorH.toFixed(1);

    const PX = 14; // px per metre — scale factor

    // ── Colour for space type ───────────────────────────────────────────────
    const typeColor = (type) => ({
      apt: '#d4d4d4', room: '#b3b3b3', corridor: '#404040', core: '#737373',
      stair: '#525252', service: '#262626', lobby: '#bdbdbd', lounge: '#c2c2c2',
      exit: '#ef4444', pool: '#d4d4d4', gym: '#34d399', spa: '#f59e0b',
      parking: '#404040', ramp: '#262626', mech: '#a3a3a3', elec: '#f59e0b',
      fire: '#ef4444', water: '#d4d4d4', control: '#e5e5e5', deck: '#f59e0b',
      office: '#a3a3a3', meeting: '#d4d4d4', dining: '#939393', play: '#939393',
      sport: '#10b981', default: '#e5e5e5',
    }[type] || '#e5e5e5');

    // ── Render a room div with 3D wall extrusion effect ─────────────────────
    const renderRoom = (room, ri, highlight = false) => {
      const c = room.color || typeColor(room.type);
      const isCore = room.type === 'core' || room.type === 'stair' || room.type === 'corridor';
      return (
        <div key={ri} style={{
          position: 'absolute',
          left: room.x * PX, top: room.z * PX,
          width: room.w * PX, height: room.d * PX,
          background: `${c}${isCore ? '20' : '14'}`,
          border: `${highlight ? '2px' : '1.5px'} solid ${c}${isCore ? '60' : '50'}`,
          borderRadius: highlight ? 5 : 3,
          overflow: 'hidden',
          boxShadow: highlight
            ? `0 0 12px ${c}40, inset 0 0 8px ${c}15`
            : `inset 0 0 6px ${c}08`,
          transition: 'box-shadow 0.2s',
        }}>
          {/* Floor texture */}
          <div style={{
            position: 'absolute', inset: 0,
            background: `repeating-linear-gradient(45deg, ${c}05 0, ${c}05 1px, transparent 1px, transparent ${isCore ? 8 : 12}px)`,
          }} />
          {/* Wall extrusion shadow on south edge */}
          <div style={{
            position: 'absolute', bottom: 0, left: 0, right: 0, height: 4,
            background: `linear-gradient(0deg, ${c}25, transparent)`,
          }} />
          {/* Room label */}
          <div style={{
            position: 'absolute', bottom: 3, left: 4, right: 4,
            fontSize: Math.max(7, Math.min(10, room.w * 1.6)),
            fontWeight: 700, color: c,
            letterSpacing: '0.2px', lineHeight: 1.2,
            textShadow: `0 0 6px ${c}60`,
            overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
          }}>
            {room.label}
          </div>
          {/* Area badge */}
          <div style={{
            position: 'absolute', top: 3, right: 3,
            fontSize: 6.5, color: `${c}85`, fontWeight: 700,
            fontFamily: 'monospace', lineHeight: 1,
          }}>
            {room.area}m²
          </div>
          {/* Type dot */}
          <div style={{
            position: 'absolute', top: 3, left: 3,
            width: 4, height: 4, borderRadius: '50%',
            background: c, opacity: 0.7,
          }} />
        </div>
      );
    };

    // ── Single floor perspective ─────────────────────────────────────────────
    if (viewMode === 'floor') {
      const FLOOR_W = 38;
      const FLOOR_D = 26;
      return (
        <div style={{
          position: 'fixed', inset: 0, zIndex: 140,
          background: 'radial-gradient(ellipse at 50% 30%, #0a0a0a 0%, #030303 100%)',
          overflow: 'hidden', display: 'flex', flexDirection: 'column',
        }}>
          {/* Atmospheric glow */}
          <div style={{ position:'absolute', inset:0, pointerEvents:'none',
            background:`radial-gradient(ellipse 80% 40% at 50% 60%, ${accentClr}06 0%, transparent 70%)` }} />

          {/* Top-left label & mode switcher button */}
          <div style={{
            position: 'absolute', top: 64, left: 24, zIndex: 155,
            display: 'flex', alignItems: 'center', gap: 14,
          }}>
            <div style={{
              fontSize: 10, fontWeight: 700, letterSpacing: '1.4px',
              color: `${accentClr}70`, textTransform: 'uppercase',
              display: 'flex', alignItems: 'center', gap: 8,
            }}>
              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke={accentClr} strokeWidth="2.5">
                <rect x="3" y="3" width="18" height="18" rx="1"/>
                <path d="M3 9h18M9 21V9M15 21V9"/>
              </svg>
              Floor Plan — 3D Cutaway Slice
            </div>

            <button
              onClick={() => setViewMode('section')}
              style={{
                padding: '5px 12px',
                borderRadius: 7,
                border: '1px solid rgba(229, 229, 229, 0.45)',
                background: 'rgba(229, 229, 229, 0.20)',
                color: '#e5e5e5',
                fontSize: 10.5,
                fontWeight: 700,
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                boxShadow: '0 0 15px rgba(229, 229, 229, 0.25)',
                transition: 'all 0.15s',
              }}
            >
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                <polygon points="12 2 2 7 12 12 22 7 12 2"/>
                <polyline points="2 17 12 22 22 17"/>
                <polyline points="2 12 12 17 22 12"/>
              </svg>
              <span>Whole Building 3D</span>
            </button>
          </div>

          {/* 3D perspective scene */}
          <div style={{
            flex: 1, display: 'flex',
            alignItems: 'flex-end', justifyContent: 'center',
            perspective: '1000px', perspectiveOrigin: '50% 38%',
            paddingBottom: 56, overflow: 'hidden',
          }}>
            <div style={{
              transformStyle: 'preserve-3d',
              transform: 'rotateX(55deg) rotateZ(0deg)',
              position: 'relative',
              width: FLOOR_W * PX, height: FLOOR_D * PX,
            }}>
              {/* Floor slab top plate */}
              <div style={{
                position: 'absolute', inset: 0,
                background: `repeating-linear-gradient(0deg, rgba(255,255,255,0.025) 0, rgba(255,255,255,0.025) 1px, transparent 1px, transparent ${PX}px),
                             repeating-linear-gradient(90deg, rgba(255,255,255,0.025) 0, rgba(255,255,255,0.025) 1px, transparent 1px, transparent ${PX}px)`,
                border: `1.5px solid ${accentClr}25`, borderRadius: 4,
              }} />

              {/* 3D Slab Thickness (Front edge face) */}
              <div style={{
                position: 'absolute',
                top: FLOOR_D * PX, left: 0,
                width: FLOOR_W * PX, height: 16,
                transformOrigin: 'top center',
                transform: 'rotateX(-90deg)',
                background: 'linear-gradient(180deg, #262626 0%, #171717 100%)',
                border: `1px solid ${accentClr}40`,
                boxShadow: `0 4px 15px rgba(0,0,0,0.6)`,
              }} />

              {/* 3D Slab Thickness (Right edge face) */}
              <div style={{
                position: 'absolute',
                top: 0, left: FLOOR_W * PX,
                width: 16, height: FLOOR_D * PX,
                transformOrigin: 'left center',
                transform: 'rotateY(90deg)',
                background: 'linear-gradient(90deg, #262626 0%, #171717 100%)',
                border: `1px solid ${accentClr}30`,
              }} />

              {/* 3D extruded walls (south face visible in perspective) */}
              <div style={{
                position: 'absolute', inset: 0,
                border: `3px solid ${accentClr}35`, borderRadius: 4,
                boxShadow: `0 8px 0 ${accentClr}20, 0 16px 0 ${accentClr}10`,
                pointerEvents: 'none',
              }} />

              {/* Structural columns */}
              {[1,2,3].map(ci => [1,2].map(ri => (
                <div key={`c${ci}${ri}`} style={{
                  position: 'absolute',
                  left: (ci * FLOOR_W * PX / 4) - 5,
                  top: (ri * FLOOR_D * PX / 3) - 5,
                  width: 10, height: 10,
                  background: `rgba(255,255,255,0.10)`,
                  border: `1px solid ${accentClr}45`,
                  borderRadius: 2,
                }} />
              ))).flat()}

              {/* Room zones */}
              {floorRooms.map((room, ri) => renderRoom(room, ri))}

              {/* Perimeter */}
              <div style={{ position:'absolute', inset:0,
                border:`2px solid ${accentClr}20`, borderRadius:4, pointerEvents:'none' }} />

              {/* North compass */}
              <div style={{
                position:'absolute', top:-22, left:'50%', transform:'translateX(-50%)',
                fontSize:9, fontWeight:800, color:`${accentClr}70`, letterSpacing:'1px',
              }}>N</div>
            </div>
          </div>

          {/* Left & right wall hints */}
          <div style={{position:'absolute',inset:0,pointerEvents:'none',overflow:'hidden'}}>
            <div style={{position:'absolute',top:'18%',bottom:0,left:0,width:'9%',
              background:`linear-gradient(90deg,${accentClr}05,transparent)`,
              borderRight:`1px solid ${accentClr}12`}} />
            <div style={{position:'absolute',top:'18%',bottom:0,right:0,width:'9%',
              background:`linear-gradient(270deg,${accentClr}05,transparent)`,
              borderLeft:`1px solid ${accentClr}12`}} />
            <div style={{position:'absolute',top:0,left:0,right:0,height:'20%',
              background:'linear-gradient(180deg,rgba(0,0,0,0.55),transparent)'}} />
            <div style={{position:'absolute',top:'36%',left:'4%',right:'4%',height:'1px',
              background:`linear-gradient(90deg,transparent,${accentClr}25 30%,${accentClr}25 70%,transparent)`}} />
          </div>

          {/* Bottom status */}
          <div style={{
            position: 'absolute', bottom: 20, left: '50%', transform: 'translateX(-50%)',
            display: 'flex', alignItems: 'center', gap: 12,
            background: 'rgba(24, 24, 27, 0.94)', backdropFilter: 'blur(20px)',
            border: '1px solid #27272a', borderRadius: 10, padding: '6px 16px',
            fontSize: 12, color: '#a1a1aa',
            userSelect: 'none', whiteSpace: 'nowrap',
            boxShadow: '0 8px 30px rgba(0, 0, 0, 0.5)',
          }}>
            <span style={{ color: '#f4f4f5', fontWeight: 600 }}>{floorLabel}</span>
            <span style={{ color: '#414141' }}>·</span>
            <span>{elev}m AGL</span>
            <span style={{ color: '#414141' }}>·</span>
            <span>Ceiling {ceilH}m</span>
            <span style={{ color: '#414141' }}>·</span>
            <span>{clampedIdx + 1} of {totalFloors} Floors</span>
            <span style={{ color: '#414141' }}>·</span>
            <span>{floorRooms.length} Spaces</span>
          </div>
        </div>
      );
    }

    // ── First-person walk ────────────────────────────────────────────────────
    if (viewMode === 'walk') {
      return (
        <Suspense fallback={<div style={{ position: 'fixed', inset: 0, zIndex: 140, background: '#050505' }} />}>
          <FirstPersonWalk
            building={building}
            floors={floors}
            totalFloors={totalFloors}
            clampedIdx={clampedIdx}
            doFloorChange={doFloorChange}
          />
        </Suspense>
      );
    }

    // ── 3D Cuboid Building Dissection View ────────────────────────────────────
    return (
      <Building3DView
        building={building}
        floors={floors}
        totalFloors={totalFloors}
        clampedIdx={clampedIdx}
        floorH={floorH}
        doFloorChange={doFloorChange}
        setViewMode={setViewMode}
        accentClr={accentClr}
      />
    );
  })() : null;


  return (
    <>
      {/* Full-screen floor-level perspective viewport (renders when active, behind HUD) */}
      {FloorPerspectiveViewport}

      {/* Prominent Back Button to Return to City Map */}
      {isActive && (
        <button
          onClick={onExit}
          title="Return to City 3D Map (Esc)"
          style={{
            position: 'fixed',
            top: 64,
            left: 20,
            zIndex: 160,
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: '7px 14px',
            background: '#18181b',
            border: '1px solid #27272a',
            borderRadius: 8,
            color: '#f4f4f5',
            fontSize: 12,
            fontWeight: 600,
            cursor: 'pointer',
            boxShadow: '0 4px 20px rgba(0,0,0,0.6)',
            transition: 'all 0.12s ease',
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.borderColor = '#e5e5e5';
            e.currentTarget.style.color = '#e5e5e5';
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.borderColor = '#27272a';
            e.currentTarget.style.color = '#f4f4f5';
          }}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
            <polyline points="15 18 9 12 15 6" />
          </svg>
          <span>Back to City Map</span>
        </button>
      )}

      {/* Enter / Exit button */}
      {!isActive ? (
        <button
          id="interior-enter-btn"
          className="interior-enter-btn"
          onClick={onEnter}
          title="Enter building interior walkthrough"
        >
          <span className="interior-enter-icon" style={{ display: 'inline-flex', alignItems: 'center' }}>
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>
              <polyline points="9 22 9 12 15 12 15 22"/>
            </svg>
          </span>
          <span>Walk Inside</span>
          <span className="interior-enter-badge">{totalFloors}F</span>
        </button>
      ) : (
        <div className="interior-hud glass">
          {/* Header */}
          <div className="ihud-header">
            <div className="ihud-building-name">{building.name}</div>
            <div className="ihud-subtitle">
              Interior · {totalFloors}F · {absH.toFixed(0)}m
            </div>

            {/* ── View Mode Toggle ── */}
            <div style={{
              display: 'flex', gap: 4, marginTop: 6,
              background: 'rgba(0,0,0,0.30)', borderRadius: 8, padding: 3,
            }}>
              <button
                onClick={() => setViewMode('section')}
                title="3D Cuboid Building Dissection & Whole Building Interior"
                style={{
                  flex: 1, padding: '4px 8px', borderRadius: 6, border: 'none',
                  background: viewMode === 'section' ? 'rgba(229, 229, 229,0.20)' : 'transparent',
                  color: viewMode === 'section' ? '#e5e5e5' : '#737373',
                  fontSize: 10, fontWeight: 700, fontFamily: 'inherit',
                  cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 5,
                  outline: viewMode === 'section' ? '1px solid rgba(229, 229, 229,0.40)' : 'none',
                  transition: 'all 0.15s',
                }}
              >
                <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                  <polygon points="12 2 2 7 12 12 22 7 12 2"/>
                  <polyline points="2 17 12 22 22 17"/>
                  <polyline points="2 12 12 17 22 12"/>
                </svg>
                Whole Building 3D
              </button>
              <button
                onClick={() => setViewMode('walk')}
                title="Walk inside the building in first person"
                style={{
                  flex: 1, padding: '4px 8px', borderRadius: 6, border: 'none',
                  background: viewMode === 'walk' ? 'rgba(229, 229, 229,0.20)' : 'transparent',
                  color: viewMode === 'walk' ? '#e5e5e5' : '#737373',
                  fontSize: 10, fontWeight: 700, fontFamily: 'inherit',
                  cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 5,
                  outline: viewMode === 'walk' ? '1px solid rgba(229, 229, 229,0.40)' : 'none',
                  transition: 'all 0.15s',
                }}
              >
                <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                  <circle cx="12" cy="12" r="3"/>
                  <path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/>
                </svg>
                First Person
              </button>
              <button
                onClick={() => setViewMode('floor')}
                title="Single floor plan view"
                style={{
                  flex: 1, padding: '4px 8px', borderRadius: 6, border: 'none',
                  background: viewMode === 'floor' ? 'rgba(229, 229, 229,0.20)' : 'transparent',
                  color: viewMode === 'floor' ? '#e5e5e5' : '#737373',
                  fontSize: 10, fontWeight: 700, fontFamily: 'inherit',
                  cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 5,
                  outline: viewMode === 'floor' ? '1px solid rgba(229, 229, 229,0.40)' : 'none',
                  transition: 'all 0.15s',
                }}
              >
                <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                  <rect x="3" y="3" width="18" height="18" rx="1"/>
                  <path d="M3 9h18M9 21V9M15 21V9"/>
                </svg>
                Floor Plan
              </button>
            </div>

            {building.bim_enabled && (
              <div className="ihud-bim-badge" style={{ marginTop: 4 }}>
                <span className="ihud-bim-dot" />
                <span>CORENET X · IFC4 BIM</span>
              </div>
            )}
            <button className="ihud-exit-btn" onClick={onExit} title="Exit interior mode (Esc)" style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <line x1="18" y1="6" x2="6" y2="18"/>
                <line x1="6" y1="6" x2="18" y2="18"/>
              </svg>
              <span>Exit</span>
            </button>
          </div>

          {/* Tab Switcher if BIM is enabled */}
          {building.bim_enabled && (
            <div className="ihud-tabs">
              <button
                className={`ihud-tab ${activeTab === 'nav' ? 'active' : ''}`}
                onClick={() => setActiveTab('nav')}
                style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}
              >
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="4" y="2" width="16" height="20" rx="2" ry="2"/>
                  <line x1="9" y1="22" x2="9" y2="18"/>
                  <line x1="15" y1="22" x2="15" y2="18"/>
                </svg>
                <span>Floors & Elev</span>
              </button>
              <button
                className={`ihud-tab ${activeTab === 'bim' ? 'active' : ''}`}
                onClick={() => setActiveTab('bim')}
                style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}
              >
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <polygon points="12 2 2 7 12 12 22 7 12 2"/>
                  <polyline points="2 17 12 22 22 17"/>
                  <polyline points="2 12 12 17 22 12"/>
                </svg>
                <span>BIM Strata ({strataUnits.length})</span>
              </button>
            </div>
          )}

          {/* Current floor readout */}
          <div className={`ihud-floor-display ${animating ? 'floor-animating' : ''}`}>
            <div className="ihud-floor-info">
              <div className="ihud-floor-label">{currentFloor?.label || `Floor ${clampedIdx + 1}`}</div>
              <div className="ihud-floor-type" style={{ color: meta?.color }}>{meta?.type}</div>
              <div className="ihud-floor-elev">
                ↑ {(currentFloor?.z_min != null
                    ? Math.max(0, currentFloor.z_min - (building.ground_elevation || 0))
                    : floorH * clampedIdx
                  ).toFixed(1)}m – {(currentFloor?.z_max != null
                    ? Math.max(0, currentFloor.z_max - (building.ground_elevation || 0))
                    : floorH * (clampedIdx + 1)
                  ).toFixed(1)}m AGL
              </div>
              <div style={{
                marginTop: 6,
                padding: '5px 9px',
                background: 'rgba(229, 229, 229, 0.12)',
                border: '1px solid rgba(229, 229, 229, 0.35)',
                borderRadius: 6,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 6,
              }}>
                <div style={{ display: 'flex', flexDirection: 'column' }}>
                  <span style={{ fontSize: 7.5, textTransform: 'uppercase', letterSpacing: '0.8px', color: '#a3a3a3', fontWeight: 700 }}>
                    3D Floor ULPIN (Class L)
                  </span>
                  <span style={{ fontSize: 10, color: '#e5e5e5', fontFamily: "'JetBrains Mono', monospace", fontWeight: 700, letterSpacing: '0.2px' }}>
                    {currentFloor?.ulpin || currentFloor?.canonical_rid || getFloorULPIN(building, clampedIdx)}
                  </span>
                </div>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    const code = currentFloor?.ulpin || currentFloor?.canonical_rid || getFloorULPIN(building, clampedIdx);
                    navigator.clipboard?.writeText(code);
                  }}
                  title="Copy Floor 3D-ULPIN"
                  style={{
                    background: 'rgba(229, 229, 229,0.20)',
                    border: '1px solid rgba(229, 229, 229,0.40)',
                    borderRadius: 4,
                    padding: '3px 6px',
                    color: '#e5e5e5',
                    fontSize: 8.5,
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  COPY
                </button>
              </div>
            </div>
          </div>

          {/* VIEW A: Navigation & Elevator Controls */}
          {activeTab === 'nav' && (
            <>
              {/* ── Floor Jump Textbox ──────────────────────────────────────── */}
              <div className="ihud-jump-section">
                <div className="ihud-jump-row">
                  <div className="ihud-jump-input-wrap">
                    <span className="ihud-jump-icon" style={{ display: 'inline-flex', alignItems: 'center' }}>
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <rect x="2" y="4" width="20" height="16" rx="2" ry="2"/>
                        <line x1="6" y1="8" x2="6" y2="8"/>
                        <line x1="10" y1="8" x2="10" y2="8"/>
                        <line x1="14" y1="8" x2="14" y2="8"/>
                        <line x1="18" y1="8" x2="18" y2="8"/>
                      </svg>
                    </span>
                    <input
                      ref={jumpRef}
                      id="floor-jump-input"
                      className="ihud-jump-input"
                      type="text"
                      value={jumpInput}
                      onChange={handleJumpInput}
                      onKeyDown={(e) => { if (e.key === 'Enter') executeJump(); }}
                      placeholder={`Floor 1–${totalFloors} or G / B1 / R`}
                      maxLength={6}
                      autoComplete="off"
                      spellCheck={false}
                      aria-label="Jump to floor number"
                    />
                  </div>
                  <button
                    className={`ihud-jump-btn ${jumpPreview !== null ? 'ready' : ''}`}
                    onClick={executeJump}
                    disabled={!jumpInput.trim()}
                    title="Go to floor (Enter)"
                  >
                    Go ↵
                  </button>
                </div>
                {/* Live preview */}
                {jumpPreview !== null && !jumpError && (
                  <div className="ihud-jump-preview">
                    → {jumpPreview.label}
                  </div>
                )}
                {jumpError && (
                  <div className="ihud-jump-error">{jumpError}</div>
                )}
                {/* Quick-jump landmark buttons */}
                <div className="ihud-quickjump-row">
                  {quickFloors.map(qf => (
                    <button
                      key={qf.idx}
                      className={`ihud-qjump-btn ${qf.idx === clampedIdx ? 'active' : ''}`}
                      onClick={() => doFloorChange(qf.idx)}
                      title={qf.title}
                    >
                      {qf.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Elevator column + step nav */}
              <div className="ihud-elevator-row">
                <div className="ihud-nav-col">
                  <button
                    className="ihud-nav-btn ihud-nav-up"
                    onClick={goUp}
                    disabled={clampedIdx >= totalFloors - 1}
                    title="Go up one floor (↑)"
                  ><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><polyline points="6 15 12 9 18 15" /></svg></button>

                  <div className="ihud-shaft">
                    <div className="ihud-shaft-track">
                      {floors.map((f, fi) =>
                        (fi === 0 || fi === totalFloors - 1 || fi % Math.max(1, Math.floor(totalFloors / 6)) === 0) ? (
                          <button
                            key={f.floor_id}
                            className={`ihud-shaft-marker ${fi === clampedIdx ? 'active' : ''}`}
                            style={{ bottom: `${(fi / Math.max(totalFloors - 1, 1)) * 100}%` }}
                            onClick={() => doFloorChange(fi)}
                            title={f.label}
                          />
                        ) : null
                      )}
                      <div
                        className="ihud-cabin"
                        style={{ bottom: `${elevPct}%`, backgroundColor: meta?.color ?? '#bdbdbd' }}
                      />
                    </div>
                    <div className="ihud-shaft-labels">
                      <span>R</span>
                      <span>G</span>
                    </div>
                  </div>

                  <button
                    className="ihud-nav-btn ihud-nav-down"
                    onClick={goDown}
                    disabled={clampedIdx <= 0}
                    title="Go down one floor (↓)"
                  ><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9" /></svg></button>
                </div>

                {/* Collapsible full floor list */}
                <div className="ihud-floor-list-wrap">
                  <button className="ihud-list-toggle" onClick={() => setExpanded(v => !v)}>
                    {expanded ? '▾ Hide floors' : '▸ All floors'}
                  </button>
                  {expanded && (
                    <div className="ihud-floor-list">
                      {[...floors].reverse().map((f, ri) => {
                        const fi = totalFloors - 1 - ri;
                        const fm = floorMeta(f.label, fi, totalFloors);
                        return (
                          <button
                            key={f.floor_id}
                            className={`ihud-floor-item ${fi === clampedIdx ? 'active' : ''}`}
                            style={fi === clampedIdx ? { borderColor: fm.color, color: fm.color } : {}}
                            onClick={() => doFloorChange(fi)}
                          >
                            <span className="ihud-fi-label">{f.label}</span>
                            <span className="ihud-fi-elev">{(floorH * fi).toFixed(0)}m</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </>
          )}

          {/* VIEW B: BIM Strata Inspector (CORENET X / SLA 3D Strata Cadastre) */}
          {activeTab === 'bim' && (
            <div className="ihud-bim-panel">
              <div className="ihud-bim-cadastre-meta">
                <div className="ihud-bim-meta-row">
                  <span className="ihud-bim-meta-label">Survey Plan:</span>
                  <span className="ihud-bim-meta-val">{building.sla_survey_plan || 'CP/SLA/2024'}</span>
                </div>
                <div className="ihud-bim-meta-row">
                  <span className="ihud-bim-meta-label">Standard:</span>
                  <span className="ihud-bim-meta-val">IFC4 / ISO 19152 LADM</span>
                </div>
              </div>

              {/* Strata Unit Selector */}
              {strataUnits.length > 0 ? (
                <>
                  <div className="ihud-bim-unit-tabs">
                    {strataUnits.map((u, ui) => (
                      <button
                        key={u.unit_id}
                        className={`ihud-bim-unit-tab ${ui === selectedUnitIdx ? 'active' : ''}`}
                        onClick={() => setSelectedUnitIdx(ui)}
                      >
                        {u.unit_id}
                      </button>
                    ))}
                  </div>

                  {/* Active Unit Deed Card */}
                  {activeUnit && (
                    <div className="ihud-bim-card">
                      <div className="ihud-bim-card-head">
                        <div className="ihud-bim-lot-id">{activeUnit.unit_id}</div>
                        <div className="ihud-bim-ifc-tag">{activeUnit.ifc_space || 'IfcSpace'}</div>
                      </div>
                      <div className="ihud-bim-unit-name">{activeUnit.name}</div>

                      <div className="ihud-bim-metrics-grid">
                        <div className="ihud-bim-metric-cell">
                          <span className="bim-m-label">Net Area (NIA)</span>
                          <span className="bim-m-val highlight">{activeUnit.net_internal_area_sqm} m²</span>
                        </div>
                        <div className="ihud-bim-metric-cell">
                          <span className="bim-m-label">Gross Area</span>
                          <span className="bim-m-val">{activeUnit.gross_area_sqm} m²</span>
                        </div>
                        <div className="ihud-bim-metric-cell">
                          <span className="bim-m-label">Share Value</span>
                          <span className="bim-m-val">{activeUnit.share_value}</span>
                        </div>
                        <div className="ihud-bim-metric-cell">
                          <span className="bim-m-label">Ceiling Ht</span>
                          <span className="bim-m-val">{activeUnit.ceiling_height} m</span>
                        </div>
                      </div>

                      {activeUnit.tenure && (
                        <div className="ihud-bim-row">
                          <span className="bim-m-label">Tenure:</span>
                          <span className="bim-m-subval">{activeUnit.tenure}</span>
                        </div>
                      )}

                      {activeUnit.boundary_type && (
                        <div className="ihud-bim-row">
                          <span className="bim-m-label">Boundary:</span>
                          <span className="bim-m-subval">{activeUnit.boundary_type}</span>
                        </div>
                      )}

                      {/* Room Breakdown */}
                      {activeUnit.rooms && activeUnit.rooms.length > 0 && (
                        <div className="ihud-bim-rooms">
                          <div className="ihud-bim-rooms-title">IFC Internal Room Spaces</div>
                          <div className="ihud-bim-room-list">
                            {activeUnit.rooms.map((rm, ri) => (
                              <div key={ri} className="ihud-bim-room-item">
                                <span className="ihud-bim-room-dot" />
                                <span className="ihud-bim-room-name">{rm.name}</span>
                                <span className="ihud-bim-room-area">{rm.area_sqm} m²</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      <div className="ihud-bim-compliance">
                        <span className="ihud-bim-check" style={{ display: 'inline-flex', alignItems: 'center' }}>
                          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#10b981" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                            <polyline points="20 6 9 17 4 12"/>
                          </svg>
                        </span>
                        <span>ISO 19152 LADM LegalSpaceBuildingUnit Validated</span>
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <div className="ihud-bim-empty">
                  No discrete strata units recorded for this floor elevation.
                </div>
              )}
            </div>
          )}

          {/* Keyboard hint */}
          <div className="ihud-hint">
            <kbd>↑↓</kbd> step &nbsp;·&nbsp; <kbd>/</kbd> jump &nbsp;·&nbsp; <kbd>Esc</kbd> exit
          </div>
        </div>
      )}

      <style>{`
        .interior-enter-btn {
          position: fixed;
          bottom: 80px;
          right: calc(var(--panel-w) + 16px);
          z-index: 160;
          display: flex;
          align-items: center;
          gap: 8px;
          padding: 10px 18px;
          background: rgba(189, 189, 189, 0.12);
          border: 1px solid rgba(189, 189, 189, 0.50);
          border-radius: 999px;
          color: #bdbdbd;
          font-size: 13px;
          font-weight: 600;
          font-family: inherit;
          cursor: pointer;
          backdrop-filter: blur(12px);
          box-shadow: 0 0 20px rgba(189, 189, 189, 0.18);
          transition: all 0.25s cubic-bezier(0.4, 0, 0.2, 1);
          animation: slideInRight 0.35s cubic-bezier(0.16, 1, 0.3, 1) forwards;
        }
        .interior-enter-btn:hover {
          background: rgba(189, 189, 189, 0.22);
          box-shadow: 0 0 32px rgba(189, 189, 189, 0.38);
          transform: translateY(-2px);
        }
        .interior-enter-icon { font-size: 16px; }
        .interior-enter-badge {
          background: rgba(189, 189, 189, 0.25);
          border: 1px solid rgba(189, 189, 189, 0.4);
          border-radius: 4px;
          padding: 1px 6px;
          font-size: 11px;
          font-weight: 700;
        }
        @keyframes slideInRight {
          from { opacity: 0; transform: translateX(24px); }
          to   { opacity: 1; transform: translateX(0); }
        }

        .interior-hud {
          position: fixed;
          top: 64px;
          right: 20px;
          z-index: 165;
          width: 315px;
          max-height: calc(100vh - 84px);
          overflow-y: auto;
          scrollbar-width: none;
          border-radius: 12px;
          border: 1px solid #27272a;
          background: rgba(24, 24, 27, 0.94);
          backdrop-filter: blur(20px);
          box-shadow: 0 8px 32px rgba(0, 0, 0, 0.6);
          overflow: hidden;
          animation: hudSlideIn 0.3s cubic-bezier(0.16,1,0.3,1) forwards;
        }
        @keyframes hudSlideIn {
          from { opacity: 0; transform: translateX(32px) scale(0.96); }
          to   { opacity: 1; transform: translateX(0) scale(1); }
        }
        .ihud-header {
          padding: 14px 14px 10px;
          border-bottom: 1px solid rgba(255,255,255,0.06);
          display: flex;
          flex-direction: column;
          gap: 2px;
          position: relative;
        }
        .ihud-building-name {
          font-size: 13px; font-weight: 700; color: #f5f5f5;
          letter-spacing: -0.2px; padding-right: 50px;
          white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
        }
        .ihud-subtitle { font-size: 10px; color: #525252; font-weight: 500; }
        .ihud-bim-badge {
          display: inline-flex;
          align-items: center;
          gap: 5px;
          margin-top: 3px;
          padding: 2px 7px;
          border-radius: 4px;
          background: rgba(194, 194, 194, 0.15);
          border: 1px solid rgba(194, 194, 194, 0.40);
          color: #e5e5e5;
          font-size: 9.5px;
          font-weight: 700;
          letter-spacing: 0.3px;
          width: fit-content;
        }
        .ihud-bim-dot {
          width: 5px;
          height: 5px;
          border-radius: 50%;
          background: #e5e5e5;
          box-shadow: 0 0 6px #e5e5e5;
        }
        .ihud-exit-btn {
          position: absolute; top: 12px; right: 10px;
          background: rgba(239,68,68,0.12);
          border: 1px solid rgba(239,68,68,0.3);
          border-radius: 6px; color: #f87171;
          font-size: 11px; font-weight: 600; padding: 3px 8px;
          cursor: pointer; font-family: inherit; transition: all 0.2s;
        }
        .ihud-exit-btn:hover { background: rgba(239,68,68,0.25); box-shadow: 0 0 12px rgba(239,68,68,0.3); }

        /* ── BIM / Nav Tabs ───────────────────────────────────────── */
        .ihud-tabs {
          display: flex;
          background: rgba(0, 0, 0, 0.25);
          border-bottom: 1px solid rgba(255, 255, 255, 0.07);
          padding: 4px 8px;
          gap: 4px;
        }
        .ihud-tab {
          flex: 1;
          padding: 5px 8px;
          font-size: 11px;
          font-weight: 600;
          font-family: inherit;
          color: #737373;
          background: none;
          border: 1px solid transparent;
          border-radius: 6px;
          cursor: pointer;
          transition: all 0.15s ease;
          display: flex;
          align-items: center;
          justify-content: center;
          gap: 4px;
        }
        .ihud-tab:hover {
          color: #a3a3a3;
          background: rgba(255, 255, 255, 0.04);
        }
        .ihud-tab.active {
          color: #e5e5e5;
          background: rgba(229, 229, 229, 0.12);
          border-color: rgba(229, 229, 229, 0.35);
          box-shadow: 0 0 8px rgba(229, 229, 229, 0.15);
        }

        .ihud-floor-display {
          display: flex; align-items: center; gap: 12px;
          padding: 12px 14px;
          border-bottom: 1px solid rgba(255,255,255,0.06);
          transition: all 0.25s;
        }
        .floor-animating { transform: translateY(-3px); opacity: 0.6; }
        .ihud-floor-info { flex: 1; min-width: 0; }
        .ihud-floor-label { font-size: 14px; font-weight: 700; color: #f5f5f5; letter-spacing: -0.2px; }
        .ihud-floor-type { font-size: 11px; font-weight: 600; letter-spacing: 0.3px; text-transform: uppercase; margin-top: 1px; }
        .ihud-floor-elev { font-size: 10px; color: #525252; margin-top: 3px; font-variant-numeric: tabular-nums; }

        /* ── BIM Panel & Cadastre Deed Card ───────────────────────── */
        .ihud-bim-panel {
          padding: 10px 14px 12px;
          border-bottom: 1px solid rgba(255, 255, 255, 0.06);
          display: flex;
          flex-direction: column;
          gap: 8px;
          max-height: 290px;
          overflow-y: auto;
          scrollbar-width: thin;
          scrollbar-color: rgba(194, 194, 194, 0.35) transparent;
        }
        .ihud-bim-cadastre-meta {
          background: rgba(23, 23, 23, 0.65);
          border: 1px solid rgba(255, 255, 255, 0.06);
          border-radius: 6px;
          padding: 6px 8px;
          display: flex;
          flex-direction: column;
          gap: 3px;
        }
        .ihud-bim-meta-row {
          display: flex;
          justify-content: space-between;
          font-size: 10px;
        }
        .ihud-bim-meta-label { color: #737373; font-weight: 500; }
        .ihud-bim-meta-val { color: #a3a3a3; font-weight: 600; font-family: monospace; }

        .ihud-bim-unit-tabs {
          display: flex;
          gap: 5px;
          overflow-x: auto;
          padding-bottom: 2px;
          scrollbar-width: none;
        }
        .ihud-bim-unit-tab {
          padding: 4px 8px;
          font-size: 10px;
          font-weight: 700;
          font-family: monospace;
          background: rgba(255, 255, 255, 0.04);
          border: 1px solid rgba(255, 255, 255, 0.10);
          border-radius: 6px;
          color: #a3a3a3;
          cursor: pointer;
          white-space: nowrap;
          transition: all 0.15s;
        }
        .ihud-bim-unit-tab:hover {
          color: #e5e5e5;
          border-color: rgba(194, 194, 194, 0.4);
        }
        .ihud-bim-unit-tab.active {
          background: rgba(194, 194, 194, 0.18);
          border-color: rgba(194, 194, 194, 0.7);
          color: #e9d5ff;
          box-shadow: 0 0 8px rgba(194, 194, 194, 0.25);
        }

        .ihud-bim-card {
          background: rgba(23, 23, 23, 0.85);
          border: 1px solid rgba(194, 194, 194, 0.25);
          border-radius: 8px;
          padding: 8px 10px;
          display: flex;
          flex-direction: column;
          gap: 6px;
        }
        .ihud-bim-card-head {
          display: flex;
          justify-content: space-between;
          align-items: center;
        }
        .ihud-bim-lot-id {
          font-size: 12px;
          font-weight: 800;
          color: #e5e5e5;
          letter-spacing: 0.5px;
          font-family: monospace;
        }
        .ihud-bim-ifc-tag {
          font-size: 9px;
          font-weight: 600;
          padding: 1px 5px;
          background: rgba(229, 229, 229, 0.12);
          border: 1px solid rgba(229, 229, 229, 0.3);
          border-radius: 4px;
          color: #e5e5e5;
        }
        .ihud-bim-unit-name {
          font-size: 11px;
          font-weight: 600;
          color: #e5e5e5;
        }

        .ihud-bim-metrics-grid {
          display: grid;
          grid-template-columns: 1fr 1fr;
          gap: 5px;
          margin-top: 2px;
        }
        .ihud-bim-metric-cell {
          background: rgba(0, 0, 0, 0.25);
          border-radius: 5px;
          padding: 4px 6px;
          display: flex;
          flex-direction: column;
          gap: 1px;
        }
        .bim-m-label {
          font-size: 9px;
          color: #737373;
          font-weight: 500;
        }
        .bim-m-val {
          font-size: 11px;
          font-weight: 700;
          color: #d4d4d4;
          font-variant-numeric: tabular-nums;
        }
        .bim-m-val.highlight {
          color: #e5e5e5;
        }
        .ihud-bim-row {
          display: flex;
          justify-content: space-between;
          font-size: 10px;
          padding: 2px 0;
          border-top: 1px dashed rgba(255, 255, 255, 0.05);
        }
        .bim-m-subval {
          color: #a3a3a3;
          font-size: 10px;
          text-align: right;
          max-width: 170px;
        }

        .ihud-bim-rooms {
          margin-top: 4px;
          display: flex;
          flex-direction: column;
          gap: 3px;
        }
        .ihud-bim-rooms-title {
          font-size: 9.5px;
          font-weight: 700;
          color: #a3a3a3;
          text-transform: uppercase;
          letter-spacing: 0.4px;
        }
        .ihud-bim-room-list {
          display: flex;
          flex-direction: column;
          gap: 2px;
        }
        .ihud-bim-room-item {
          display: flex;
          align-items: center;
          justify-content: space-between;
          background: rgba(255, 255, 255, 0.03);
          border-radius: 4px;
          padding: 3px 6px;
          font-size: 10px;
        }
        .ihud-bim-room-dot {
          width: 4px;
          height: 4px;
          border-radius: 50%;
          background: #c2c2c2;
          margin-right: 5px;
          flex-shrink: 0;
        }
        .ihud-bim-room-name {
          color: #d4d4d4;
          flex: 1;
        }
        .ihud-bim-room-area {
          color: #e5e5e5;
          font-weight: 600;
          font-family: monospace;
        }

        .ihud-bim-compliance {
          margin-top: 4px;
          padding: 4px 6px;
          background: rgba(16, 185, 129, 0.10);
          border: 1px solid rgba(16, 185, 129, 0.25);
          border-radius: 5px;
          display: flex;
          align-items: center;
          gap: 5px;
          font-size: 9px;
          color: #cacaca;
          font-weight: 600;
        }
        .ihud-bim-check {
          font-weight: 900;
          color: #34d399;
        }
        .ihud-bim-empty {
          font-size: 11px;
          color: #737373;
          text-align: center;
          padding: 12px 6px;
        }

        /* ── Floor Jump Section ──────────────────────────────────── */
        .ihud-jump-section {
          padding: 10px 14px 8px;
          border-bottom: 1px solid rgba(255,255,255,0.06);
          display: flex;
          flex-direction: column;
          gap: 6px;
        }
        .ihud-jump-row {
          display: flex;
          gap: 6px;
          align-items: center;
        }
        .ihud-jump-input-wrap {
          flex: 1;
          position: relative;
          display: flex;
          align-items: center;
        }
        .ihud-jump-icon {
          position: absolute;
          left: 8px;
          font-size: 11px;
          color: #404040;
          pointer-events: none;
          z-index: 1;
        }
        .ihud-jump-input {
          width: 100%;
          background: rgba(255,255,255,0.05);
          border: 1px solid rgba(255,255,255,0.10);
          border-radius: 8px;
          color: #e5e5e5;
          font-size: 12px;
          font-family: 'Inter', -apple-system, sans-serif;
          font-weight: 500;
          padding: 6px 8px 6px 22px;
          outline: none;
          transition: border-color 0.18s, box-shadow 0.18s;
        }
        .ihud-jump-input::placeholder { color: #404040; font-size: 11px; }
        .ihud-jump-input:focus {
          border-color: rgba(189, 189, 189,0.55);
          box-shadow: 0 0 0 2px rgba(189, 189, 189,0.12);
          background: rgba(189, 189, 189,0.06);
        }
        .ihud-jump-btn {
          padding: 6px 10px;
          border-radius: 8px;
          background: rgba(255,255,255,0.05);
          border: 1px solid rgba(255,255,255,0.12);
          color: #737373;
          font-size: 11px; font-weight: 700;
          font-family: inherit;
          cursor: pointer;
          white-space: nowrap;
          transition: all 0.18s;
          flex-shrink: 0;
        }
        .ihud-jump-btn:disabled { opacity: 0.25; cursor: not-allowed; }
        .ihud-jump-btn.ready,
        .ihud-jump-btn:not(:disabled):hover {
          background: rgba(189, 189, 189,0.18);
          border-color: rgba(189, 189, 189,0.55);
          color: #bdbdbd;
          box-shadow: 0 0 10px rgba(189, 189, 189,0.25);
        }
        .ihud-jump-preview {
          font-size: 10px;
          color: #bdbdbd;
          padding-left: 2px;
          font-weight: 500;
          animation: fadeIn 0.15s ease;
        }
        .ihud-jump-error {
          font-size: 10px;
          color: #f87171;
          padding-left: 2px;
          animation: fadeIn 0.15s ease;
        }
        @keyframes fadeIn { from { opacity: 0; } to { opacity: 1; } }

        /* Quick-jump landmark pills */
        .ihud-quickjump-row {
          display: flex;
          gap: 4px;
          flex-wrap: wrap;
        }
        .ihud-qjump-btn {
          padding: 3px 8px;
          border-radius: 5px;
          background: rgba(255,255,255,0.04);
          border: 1px solid rgba(255,255,255,0.09);
          color: #737373;
          font-size: 10px; font-weight: 600;
          font-family: inherit;
          cursor: pointer;
          transition: all 0.15s;
          white-space: nowrap;
          max-width: 70px;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .ihud-qjump-btn:hover {
          background: rgba(189, 189, 189,0.12);
          border-color: rgba(189, 189, 189,0.35);
          color: #bdbdbd;
        }
        .ihud-qjump-btn.active {
          background: rgba(189, 189, 189,0.20);
          border-color: rgba(189, 189, 189,0.60);
          color: #bdbdbd;
          box-shadow: 0 0 6px rgba(189, 189, 189,0.25);
        }

        .ihud-elevator-row { display: flex; gap: 10px; padding: 12px 14px; border-bottom: 1px solid rgba(255,255,255,0.06); }
        .ihud-nav-col { display: flex; flex-direction: column; align-items: center; gap: 6px; flex-shrink: 0; }
        .ihud-nav-btn {
          width: 32px; height: 32px; border-radius: 8px;
          background: rgba(255,255,255,0.05); border: 1px solid rgba(255,255,255,0.10);
          color: #a3a3a3; font-size: 12px; font-family: inherit;
          cursor: pointer; display: flex; align-items: center; justify-content: center;
          transition: all 0.18s;
        }
        .ihud-nav-btn:not(:disabled):hover {
          background: rgba(189, 189, 189,0.18); border-color: rgba(189, 189, 189,0.5);
          color: #bdbdbd; box-shadow: 0 0 10px rgba(189, 189, 189,0.25);
        }
        .ihud-nav-btn:disabled { opacity: 0.25; cursor: not-allowed; }

        .ihud-shaft { display: flex; gap: 4px; height: 100px; }
        .ihud-shaft-track {
          width: 16px;
          background: rgba(255,255,255,0.04); border: 1px solid rgba(255,255,255,0.08);
          border-radius: 8px; position: relative; overflow: visible;
        }
        .ihud-shaft-marker {
          position: absolute; left: 50%; transform: translateX(-50%);
          width: 6px; height: 6px; border-radius: 50%;
          background: rgba(255,255,255,0.15); border: none; cursor: pointer; padding: 0;
          transition: all 0.15s;
        }
        .ihud-shaft-marker.active { background: #bdbdbd; box-shadow: 0 0 6px rgba(189, 189, 189,0.8); }
        .ihud-shaft-marker:hover { background: rgba(189, 189, 189,0.6); transform: translateX(-50%) scale(1.4); }
        .ihud-cabin {
          position: absolute; left: 1px; right: 1px; height: 10px;
          border-radius: 4px; margin-bottom: -5px;
          box-shadow: 0 0 8px currentColor;
          transition: bottom 0.35s cubic-bezier(0.4, 0, 0.2, 1);
        }
        .ihud-shaft-labels {
          display: flex; flex-direction: column; justify-content: space-between;
          font-size: 9px; font-weight: 700; color: #404040;
          padding-top: 2px; padding-bottom: 2px; letter-spacing: 0.5px;
        }

        .ihud-floor-list-wrap { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 4px; }
        .ihud-list-toggle {
          background: none; border: 1px solid rgba(255,255,255,0.10);
          border-radius: 6px; color: #737373; font-size: 11px; font-weight: 600;
          padding: 5px 8px; cursor: pointer; font-family: inherit;
          text-align: left; transition: all 0.18s; width: 100%;
        }
        .ihud-list-toggle:hover { border-color: rgba(189, 189, 189,0.35); color: #a3a3a3; }
        .ihud-floor-list {
          flex: 1; overflow-y: auto; max-height: 80px;
          display: flex; flex-direction: column; gap: 2px;
          scrollbar-width: thin; scrollbar-color: rgba(189, 189, 189,0.3) transparent;
        }
        .ihud-floor-item {
          display: flex; align-items: center; gap: 6px;
          padding: 4px 6px; border-radius: 6px; background: none;
          border: 1px solid transparent; color: #737373;
          font-size: 10px; font-family: inherit; cursor: pointer; text-align: left;
          transition: all 0.15s; flex-shrink: 0;
        }
        .ihud-floor-item:hover { background: rgba(255,255,255,0.04); color: #a3a3a3; }
        .ihud-floor-item.active { background: rgba(189, 189, 189,0.08); font-weight: 600; }
        .ihud-fi-label { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .ihud-fi-elev { color: #404040; font-variant-numeric: tabular-nums; flex-shrink: 0; }

        .ihud-hint { padding: 7px 14px; font-size: 10px; color: #404040; text-align: center; }
        .ihud-hint kbd {
          background: rgba(255,255,255,0.07); border: 1px solid rgba(255,255,255,0.12);
          border-radius: 4px; padding: 1px 5px; font-family: inherit; font-size: 10px; color: #737373;
        }
      `}</style>
    </>
  );
}
