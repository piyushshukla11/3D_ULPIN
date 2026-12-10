// ── First-person walk layout ──────────────────────────────────────────────
// Turns a floor's room rectangles (from getFloorRooms, in the 38 m x 26 m
// floor-plate coordinates) into things you can walk among: walls with door
// openings, furniture, lift doors, stairs, and the boxes the walker collides
// with. Pure data, no Three.js, so it can be tested in Node.
//
// Coordinates: x across the plate (0..PLATE_W), z down the plate (0..PLATE_D).

export const PLATE_W = 38;
export const PLATE_D = 26;
export const STOREY_H = 3.6;      // floor-to-floor height
export const SLAB_T = 0.3;        // slab thickness
export const CEILING_H = 3.0;     // clear height above the slab
export const WALL_T = 0.12;       // partition thickness
export const DOOR_W = 1.1;        // door opening width
export const DOOR_H = 2.2;        // door opening height
export const PLAYER_R = 0.25;     // walker radius for collisions (shoulders about 0.5 m)

// Spaces you walk through without walls around them.
const OPEN_TYPES = new Set([
  'corridor', 'lobby', 'lounge', 'deck', 'parking', 'ramp', 'pool',
  'sport', 'play', 'dining', 'exit',
]);

export const isOpenRoom = (room) => OPEN_TYPES.has(room.type);
export const isLiftCore = (room) => room.type === 'core';
export const isStair = (room) => room.type === 'stair';

// Inset each room a little so two rooms that share an edge get two walls side
// by side instead of two walls in the same plane (which flicker).
const INSET = 0.08;

function rectOf(room) {
  return {
    x0: room.x + INSET,
    x1: room.x + room.w - INSET,
    z0: room.z + INSET,
    z1: room.z + room.d - INSET,
  };
}

const inRect = (r, x, z) => x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1;

// The four sides of a rectangle, each as an axis-aligned segment.
function sidesOf(r) {
  return [
    { side: 'N', axis: 'x', fixed: r.z0, a: r.x0, b: r.x1, out: [0, -1] },
    { side: 'S', axis: 'x', fixed: r.z1, a: r.x0, b: r.x1, out: [0, 1] },
    { side: 'W', axis: 'z', fixed: r.x0, a: r.z0, b: r.z1, out: [-1, 0] },
    { side: 'E', axis: 'z', fixed: r.x1, a: r.z0, b: r.z1, out: [1, 0] },
  ];
}

function pointOnSide(s, t) {
  return s.axis === 'x' ? [t, s.fixed] : [s.fixed, t];
}

// Where on the plate a point falls: an open room, a walled room, or nothing.
function classify(x, z, rooms, rects, self) {
  if (x < 0.2 || x > PLATE_W - 0.2 || z < 0.2 || z > PLATE_D - 0.2) return { kind: 'outside' };
  for (let i = 0; i < rooms.length; i++) {
    if (i === self) continue;
    if (inRect(rects[i], x, z)) {
      return isOpenRoom(rooms[i]) ? { kind: 'open', i } : { kind: 'walled', i };
    }
  }
  return { kind: 'free' };
}

// Choose the door position for a walled room: the side that opens onto a
// corridor or other open space if there is one, else onto free floor, else
// onto a neighbouring room (which then gets a matching door).
function doorCandidates(i, rooms, rects) {
  const r = rects[i];
  const cx = PLATE_W / 2;
  const cz = PLATE_D / 2;
  const out = [];
  const stair = isStair(rooms[i]);
  const alongZ = r.z1 - r.z0 >= r.x1 - r.x0;
  for (const s of sidesOf(r)) {
    const len = s.b - s.a;
    if (len < DOOR_W + 0.4) continue;
    // A staircase is open along one long side, so you can step onto the
    // bottom of the flight and off it anywhere.
    if (stair && (s.axis === 'z') !== alongZ) continue;
    // Try a few spots along the side; prefer the middle.
    const n = 7;
    for (let k = 0; k < n; k++) {
      const f = 0.5 + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * (0.4 / ((n - 1) / 2));
      const t = s.a + len * f;
      const [px, pz] = pointOnSide(s, t);
      const probe = classify(px + s.out[0] * 0.9, pz + s.out[1] * 0.9, rooms, rects, i);
      const rank = { open: 0, free: 1, walled: 2, outside: 9 }[probe.kind];
      if (rank === 9) continue;
      // Ties go to the side facing the middle of the plate.
      const dist = Math.hypot(px - cx, pz - cz);
      const score = rank * 1000 + Math.abs(f - 0.5) * 10 + dist * 0.01;
      out.push({ score, side: s.side, t, probe });
    }
  }
  return out.sort((a, b) => a.score - b.score);
}

const chooseDoor = (i, rooms, rects) => doorCandidates(i, rooms, rects)[0] || null;

// Split one wall side into solid pieces around its door gaps.
// A gap of OPEN_SIDE removes the whole side (the open side of a staircase).
export const OPEN_SIDE = 'all';
function splitSide(s, gaps) {
  if (gaps.includes(OPEN_SIDE)) return [];
  const pieces = [];
  let cur = s.a;
  [...gaps].sort((g, h) => g - h).forEach((g) => {
    const g0 = Math.max(s.a, g - DOOR_W / 2);
    const g1 = Math.min(s.b, g + DOOR_W / 2);
    if (g0 - cur > 0.05) pieces.push([cur, g0]);
    cur = Math.max(cur, g1);
  });
  if (s.b - cur > 0.05) pieces.push([cur, s.b]);
  return pieces;
}

function boxForSegment(s, a, b, y0, y1) {
  if (s.axis === 'x') {
    return { x0: a, x1: b, z0: s.fixed - WALL_T / 2, z1: s.fixed + WALL_T / 2, y0, y1 };
  }
  return { x0: s.fixed - WALL_T / 2, x1: s.fixed + WALL_T / 2, z0: a, z1: b, y0, y1 };
}

// Furniture for a room, as boxes in plate coordinates (y from the slab top).
function furnitureFor(room, r, door) {
  const W = r.x1 - r.x0;
  const D = r.z1 - r.z0;
  const items = [];
  const add = (x, z, w, d, h, kind, y0 = 0) => {
    items.push({ x0: r.x0 + x, x1: r.x0 + x + w, z0: r.z0 + z, z1: r.z0 + z + d, y0, y1: y0 + h, kind });
  };
  const m = 0.35; // clearance from the walls
  switch (room.type) {
    case 'apt':
    case 'room': {
      if (W > 3.4 && D > 3.4) add(m, m, 1.7, 2.1, 0.55, 'bed');
      if (W > 6 && D > 4) add(W - m - 2.3, m, 2.3, 0.9, 0.8, 'sofa');
      if (W > 6 && D > 5) add(W - m - 1.9, 1.9, 1.2, 0.7, 0.42, 'table');
      if (W > 5 && D > 6) add(m, D - m - 0.62, Math.min(3.2, W * 0.4), 0.62, 0.92, 'counter');
      if (W > 8 && D > 6) add(W * 0.5 - 0.7, D * 0.5 - 0.5, 1.4, 1.0, 0.76, 'table');
      if (room.type === 'apt' && W > 7 && D > 6) {
        // A partition between the bedroom and the living area, with a gap.
        add(W * 0.42, m, 0.1, D * 0.45, 2.5, 'partition');
      }
      break;
    }
    case 'office': {
      for (let x = 1.4; x + 1.6 < W - 1.2; x += 2.6) {
        for (let z = 1.4; z + 0.8 < D - 1.2; z += 2.4) {
          add(x, z, 1.6, 0.8, 0.75, 'desk');
          add(x + 0.55, z + 0.95, 0.5, 0.5, 0.48, 'chair');
        }
      }
      break;
    }
    case 'meeting': {
      if (W > 3 && D > 2.6) {
        const tw = Math.min(W - 2.2, 4.5);
        const td = Math.min(D - 2.2, 1.4);
        if (tw > 0.8 && td > 0.5) add((W - tw) / 2, (D - td) / 2, tw, td, 0.76, 'table');
      }
      break;
    }
    case 'lobby':
      if (W > 6 && D > 4) add(W / 2 - 2, m + 0.6, 4, 0.8, 1.1, 'reception');
      if (W > 10 && D > 6) {
        add(m + 1, D - m - 1.8, 2.4, 0.9, 0.45, 'sofa');
        add(W - m - 3.4, D - m - 1.8, 2.4, 0.9, 0.45, 'sofa');
      }
      break;
    case 'lounge':
    case 'dining':
      for (let x = 1.5; x + 1 < W - 1; x += 3.2) {
        for (let z = 1.5; z + 1 < D - 1; z += 3) add(x, z, 1.0, 1.0, 0.74, 'table');
      }
      break;
    case 'gym':
    case 'sport':
      for (let x = 1.2; x + 1.8 < W - 1; x += 2.8) add(x, m, 0.8, 1.8, 1.2, 'machine');
      break;
    case 'parking':
      for (let x = 1; x + 2.4 < W - 0.6; x += 2.9) {
        add(x, m + 0.2, 1.9, 4.4, 1.45, 'car');
        if (D > 14) add(x, D - m - 4.6, 1.9, 4.4, 1.45, 'car');
      }
      break;
    case 'mech':
    case 'elec':
    case 'water':
    case 'fire':
    case 'control':
    case 'service':
      for (let x = m; x + 1 < W - m; x += 1.6) add(x, m, 1.0, 0.6, 1.9, 'cabinet');
      break;
    case 'pool':
      if (W > 4 && D > 3) add(1, 1, W - 2, D - 2, 0.05, 'water');
      break;
    default:
      break;
  }
  // Keep the doorway clear.
  if (!door) return items;
  return items.filter((it) => {
    const nx = Math.max(it.x0, Math.min(door.x, it.x1));
    const nz = Math.max(it.z0, Math.min(door.z, it.z1));
    return Math.hypot(nx - door.x, nz - door.z) > 1.4;
  });
}

// Steps for a staircase room: one flight along its long side, climbing a full
// storey, so walking to the top takes you to the floor above.
export const STAIR_STEPS = 16;
function stairSteps(r) {
  const W = r.x1 - r.x0;
  const D = r.z1 - r.z0;
  const alongZ = D >= W;
  const run = (alongZ ? D : W) - 0.6;
  const n = STAIR_STEPS;
  const tread = run / n;
  const rise = STOREY_H / n;
  const steps = [];
  for (let k = 0; k < n; k++) {
    if (alongZ) {
      steps.push({ x0: r.x0 + 0.1, x1: r.x1 - 0.1, z0: r.z0 + 0.3 + k * tread, z1: r.z0 + 0.3 + (k + 1) * tread, y0: 0, y1: (k + 1) * rise, kind: 'step' });
    } else {
      steps.push({ x0: r.x0 + 0.3 + k * tread, x1: r.x0 + 0.3 + (k + 1) * tread, z0: r.z0 + 0.1, z1: r.z1 - 0.1, y0: 0, y1: (k + 1) * rise, kind: 'step' });
    }
  }
  return steps;
}

// Walls and colliders for a given set of door gaps.
function assemble(rooms, rects, gapsByRoomSide) {
  const walls = [];      // solid wall pieces, full height
  const lintels = [];    // the wall above each door opening
  const liftDoors = [];  // decorative lift doors on the core
  rooms.forEach((room, i) => {
    if (isOpenRoom(room)) return;
    const r = rects[i];
    sidesOf(r).forEach((s) => {
      const gaps = gapsByRoomSide.get(`${i}:${s.side}`) || [];
      splitSide(s, gaps).forEach(([a, b]) => walls.push({ ...boxForSegment(s, a, b, 0, CEILING_H), roomIndex: i }));
      gaps.filter((t) => t !== OPEN_SIDE).forEach((t) => {
        const a = Math.max(s.a, t - DOOR_W / 2);
        const b = Math.min(s.b, t + DOOR_W / 2);
        lintels.push({ ...boxForSegment(s, a, b, DOOR_H, CEILING_H), roomIndex: i });
      });
    });
    if (isLiftCore(room)) {
      // Lift doors on the side facing the most open space.
      const d = chooseDoor(i, rooms, rects);
      if (d) {
        const s = sidesOf(r).find((q) => q.side === d.side);
        [-0.75, 0.75].forEach((off) => {
          const t = Math.min(s.b - 0.7, Math.max(s.a + 0.7, d.t + off * 1.6));
          const [x, z] = pointOnSide(s, t);
          liftDoors.push({ x, z, side: s.side, w: 1.1, h: 2.2, roomIndex: i });
        });
      }
    }
  });
  // Some plans overlap a neighbour onto a staircase; the flight wins, so
  // cut other rooms' walls where they cross it.
  const stairRects = rects.filter((r, i) => isStair(rooms[i]));
  const clear = (list) => list.flatMap((w) => {
    if (isStair(rooms[w.roomIndex])) return [w];
    let pieces = [w];
    for (const r of stairRects) {
      pieces = pieces.flatMap((p) => {
        const hit = p.x1 > r.x0 && p.x0 < r.x1 && p.z1 > r.z0 && p.z0 < r.z1;
        if (!hit) return [p];
        const alongX = p.x1 - p.x0 >= p.z1 - p.z0;
        const out = [];
        if (alongX) {
          if (r.x0 - p.x0 > 0.05) out.push({ ...p, x1: r.x0 });
          if (p.x1 - r.x1 > 0.05) out.push({ ...p, x0: r.x1 });
        } else {
          if (r.z0 - p.z0 > 0.05) out.push({ ...p, z1: r.z0 });
          if (p.z1 - r.z1 > 0.05) out.push({ ...p, z0: r.z1 });
        }
        return out;
      });
    }
    return pieces;
  });
  return { walls: clear(walls), lintels: clear(lintels), liftDoors };
}

function collidersFor(rooms, rects, walls, furniture) {
  // Things the walker bumps into: walls, furniture taller than a step, the
  // lift core, pool water and the facade around the plate. Stairs are
  // walkable, not obstacles.
  const colliders = [
    ...walls,
    ...furniture.filter((f) => f.y1 - f.y0 > 0.3 || f.kind === 'water'),
    { x0: -1, x1: PLATE_W + 1, z0: -1, z1: 0.05 },
    { x0: -1, x1: PLATE_W + 1, z0: PLATE_D - 0.05, z1: PLATE_D + 1 },
    { x0: -1, x1: 0.05, z0: -1, z1: PLATE_D + 1 },
    { x0: PLATE_W - 0.05, x1: PLATE_W + 1, z0: -1, z1: PLATE_D + 1 },
  ];
  rooms.forEach((room, i) => { if (isLiftCore(room)) colliders.push(rects[i]); });
  return colliders;
}

// Grid flood fill of where the walker can get to from a point.
const GRID = 0.2;
export function reachMap(colliders, from) {
  const nx = Math.ceil(PLATE_W / GRID);
  const nz = Math.ceil(PLATE_D / GRID);
  const seen = new Uint8Array(nx * nz);
  const blocked = new Uint8Array(nx * nz);
  // Mark the cells whose centre is within the walker's radius of a collider.
  for (const c of colliders) {
    const gx0 = Math.max(0, Math.ceil((c.x0 - PLAYER_R) / GRID - 0.5));
    const gx1 = Math.min(nx - 1, Math.floor((c.x1 + PLAYER_R) / GRID - 0.5));
    const gz0 = Math.max(0, Math.ceil((c.z0 - PLAYER_R) / GRID - 0.5));
    const gz1 = Math.min(nz - 1, Math.floor((c.z1 + PLAYER_R) / GRID - 0.5));
    for (let z = gz0; z <= gz1; z++) blocked.fill(1, z * nx + gx0, z * nx + gx1 + 1);
  }
  const sx = Math.min(nx - 1, Math.floor(from.x / GRID));
  const sz = Math.min(nz - 1, Math.floor(from.z / GRID));
  const stack = [sz * nx + sx];
  seen[stack[0]] = 1;
  while (stack.length) {
    const c = stack.pop();
    const cx = c % nx;
    const cz = (c - cx) / nx;
    if (cx > 0 && !seen[c - 1] && !blocked[c - 1]) { seen[c - 1] = 1; stack.push(c - 1); }
    if (cx < nx - 1 && !seen[c + 1] && !blocked[c + 1]) { seen[c + 1] = 1; stack.push(c + 1); }
    if (cz > 0 && !seen[c - nx] && !blocked[c - nx]) { seen[c - nx] = 1; stack.push(c - nx); }
    if (cz < nz - 1 && !seen[c + nx] && !blocked[c + nx]) { seen[c + nx] = 1; stack.push(c + nx); }
  }
  return (x, z) => {
    const gx = Math.floor(x / GRID);
    const gz = Math.floor(z / GRID);
    return gx >= 0 && gz >= 0 && gx < nx && gz < nz && seen[gz * nx + gx] === 1;
  };
}

function roomReached(rect, reach) {
  for (let x = rect.x0 + 0.2; x < rect.x1 - 0.2; x += GRID) {
    for (let z = rect.z0 + 0.2; z < rect.z1 - 0.2; z += GRID) {
      if (reach(x, z)) return true;
    }
  }
  return false;
}

// ── Overlaps in the plan ────────────────────────────────────────────────
// Some generated plans put two rooms on the same floor area (a room over the
// housekeeping store, a flat over a staircase). Walls through the middle of
// a room make parts of it unreachable, so trim rooms apart first. Stairs and
// lift cores keep their space; otherwise the cut that loses least wins.
const keepRank = (room) => (isStair(room) || isLiftCore(room) ? 3 : isOpenRoom(room) ? 2 : 1);

function cutsOf(a, b) {
  // The ways to trim rectangle a so it no longer overlaps b.
  const out = [];
  if (b.x0 > a.x0) out.push({ ...a, w: b.x0 - a.x });
  if (b.x1 < a.x1) out.push({ ...a, x: b.x1, w: a.x + a.w - b.x1 });
  if (b.z0 > a.z0) out.push({ ...a, d: b.z0 - a.z });
  if (b.z1 < a.z1) out.push({ ...a, z: b.z1, d: a.z + a.d - b.z1 });
  return out.filter((r) => r.w > 0.5 && r.d > 0.5);
}

export function separateRooms(rooms) {
  const rs = rooms.map((r) => ({ ...r }));
  const box = (r) => ({ x0: r.x, x1: r.x + r.w, z0: r.z, z1: r.z + r.d });
  const overlap = (a, b) => {
    const A = box(a); const B = box(b);
    return Math.max(0, Math.min(A.x1, B.x1) - Math.max(A.x0, B.x0)) * Math.max(0, Math.min(A.z1, B.z1) - Math.max(A.z0, B.z0));
  };
  for (let pass = 0; pass < 4; pass++) {
    let changed = false;
    for (let i = 0; i < rs.length; i++) {
      for (let j = i + 1; j < rs.length; j++) {
        const a = rs[i]; const b = rs[j];
        if (!a || !b || overlap(a, b) < 0.05) continue;
        // Open spaces overlapping each other are just floor.
        if (isOpenRoom(a) && isOpenRoom(b)) continue;
        const options = [];
        if (keepRank(a) <= keepRank(b)) cutsOf({ ...a, ...{ x0: a.x, x1: a.x + a.w, z0: a.z, z1: a.z + a.d } }, box(b)).forEach((r) => options.push({ who: i, r, loss: 1 - (r.w * r.d) / (a.w * a.d) }));
        if (keepRank(b) <= keepRank(a)) cutsOf({ ...b, ...{ x0: b.x, x1: b.x + b.w, z0: b.z, z1: b.z + b.d } }, box(a)).forEach((r) => options.push({ who: j, r, loss: 1 - (r.w * r.d) / (b.w * b.d) }));
        options.sort((p, q) => p.loss - q.loss);
        const best = options[0];
        if (best) {
          const { x0: _a, x1: _b, z0: _c, z1: _d, ...clean } = best.r;
          rs[best.who] = clean;
        } else {
          // Nothing sensible to keep of the lower-ranked one: drop it.
          rs[keepRank(a) < keepRank(b) ? i : j] = null;
        }
        changed = true;
      }
    }
    if (!changed) break;
  }
  return rs.filter((r) => r && r.w >= 0.8 && r.d >= 0.8);
}

// ── Inside a flat or hotel room ──────────────────────────────────────────
// Splits a flat into a living room and kitchen by the front door and a row
// of bedrooms and bathrooms behind, each with its own door, using the
// bedroom count in its name ("3BHK"). A hotel room gets an ensuite.

export function bedroomCount(room) {
  const m = /(\d)\s*-?\s*bhk/i.exec(room.label || '');
  if (m) return Number(m[1]);
  if (/penthouse/i.test(room.label || '')) return 3;
  if (/studio/i.test(room.label || '')) return 0;
  return room.type === 'apt' ? 2 : 0;
}

// Local frame of a room seen from its front door: u runs along the door's
// wall, v goes into the room.
function frameFor(r, side) {
  const along = side === 'N' || side === 'S';
  const L = along ? r.x1 - r.x0 : r.z1 - r.z0;
  const D = along ? r.z1 - r.z0 : r.x1 - r.x0;
  const toPlate = (u, v) => {
    switch (side) {
      case 'N': return [r.x0 + u, r.z0 + v];
      case 'S': return [r.x0 + u, r.z1 - v];
      case 'W': return [r.x0 + v, r.z0 + u];
      default: return [r.x1 - v, r.z0 + u];
    }
  };
  const box = (u0, u1, v0, v1, y0, y1, extra = {}) => {
    const [ax, az] = toPlate(u0, v0);
    const [bx, bz] = toPlate(u1, v1);
    return { x0: Math.min(ax, bx), x1: Math.max(ax, bx), z0: Math.min(az, bz), z1: Math.max(az, bz), y0, y1, ...extra };
  };
  const uOf = (x, z) => (along ? x - r.x0 : z - r.z0);
  return { L, D, box, toPlate, uOf };
}

// A wall in the local frame from (u0,v0) to (u1,v1) (one of them constant),
// with door gaps at the given positions along it.
function localWall(F, u0, v0, u1, v1, gaps, out, lintels, roomIndex, doorW = 0.95) {
  const alongU = v0 === v1;
  const a = alongU ? u0 : v0;
  const b = alongU ? u1 : v1;
  const pieces = [];
  let cur = a;
  [...gaps].sort((g, h) => g - h).forEach((g) => {
    const g0 = Math.max(a, g - doorW / 2);
    const g1 = Math.min(b, g + doorW / 2);
    if (g0 - cur > 0.05) pieces.push([cur, g0]);
    if (g1 > g0) lintels.push(alongU
      ? F.box(g0, g1, v0 - WALL_T / 2, v0 + WALL_T / 2, DOOR_H, CEILING_H, { roomIndex })
      : F.box(u0 - WALL_T / 2, u0 + WALL_T / 2, g0, g1, DOOR_H, CEILING_H, { roomIndex }));
    cur = Math.max(cur, g1);
  });
  if (b - cur > 0.05) pieces.push([cur, b]);
  pieces.forEach(([p, q]) => out.push(alongU
    ? F.box(p, q, v0 - WALL_T / 2, v0 + WALL_T / 2, 0, CEILING_H, { roomIndex })
    : F.box(u0 - WALL_T / 2, u0 + WALL_T / 2, p, q, 0, CEILING_H, { roomIndex })));
}

function interiorFor(room, i, r, door) {
  const F = frameFor(r, door.side);
  const { L, D } = F;
  const doorU = F.uOf(door.x, door.z);
  const walls = []; const lintels = []; const furniture = []; const subRooms = []; const subDoors = [];
  const put = (u0, u1, v0, v1, h, kind) => furniture.push(F.box(u0, u1, v0, v1, 0, h, { kind, roomIndex: i }));
  const sub = (u0, u1, v0, v1, label) => subRooms.push({ ...F.box(u0, u1, v0, v1, 0, 0), label, parent: i });

  if (room.type === 'room') {
    // Hotel room: ensuite by the door, bed against the far wall, desk.
    if (L < 4 || D < 5) return null;
    const bw = 2.2; const bd = 2.4;
    const bathLeft = doorU > L / 2;
    const [b0, b1] = bathLeft ? [0, bw] : [L - bw, L];
    const wallU = bathLeft ? b1 : b0;
    localWall(F, wallU, 0, wallU, bd, [], walls, lintels, i);
    localWall(F, b0, bd, b1, bd, [(b0 + b1) / 2], walls, lintels, i, 0.85);
    subDoors.push(F.toPlate((b0 + b1) / 2, bd));
    sub(b0, b1, 0, bd, 'Ensuite');
    sub(0, L, bd, D, 'Bedroom');
    put(bathLeft ? 0.15 : L - 0.75, bathLeft ? 0.75 : L - 0.15, 0.3, 0.9, 0.45, 'toilet');
    put(bathLeft ? 1.3 : L - 2.05, bathLeft ? 2.05 : L - 1.3, 0.15, 0.65, 0.85, 'basin');
    put(L / 2 - 0.9, L / 2 + 0.9, D - 2.2, D - 0.15, 0.55, 'bed');
    put(0.15, 0.75, D - 2.0, D - 1.4, 0.5, 'table');
    put(L - 0.75, L - 0.15, D - 2.0, D - 1.4, 0.5, 'table');
    if (D > 6) put(bathLeft ? L - 0.75 : 0.15, bathLeft ? L - 0.15 : 0.75, bd + 0.4, bd + 1.8, 0.75, 'desk');
    return { walls, lintels, furniture, subRooms, subDoors };
  }

  // A flat.
  if (L < 6 || D < 6.4) return null;
  // Keep the bedroom count from the name; drop the second bathroom before
  // a bedroom when the flat is narrow.
  let beds = Math.max(1, bedroomCount(room));
  let baths = beds >= 2 ? 2 : 1;
  const BATH_W = 2.0;
  if ((L - baths * BATH_W) / beds < 2.8) baths = 1;
  while (beds > 1 && (L - baths * BATH_W) / beds < 2.6) beds--;
  const fd = Math.max(3.4, Math.min(D - 3.2, D * 0.5)); // living/kitchen depth
  const bedW = (L - baths * BATH_W) / beds;

  // Back row: Bed 1, Bath 1, Bed 2, ..., Bath 2, Bed n.
  const row = [];
  for (let k = 0; k < beds; k++) {
    row.push({ kind: 'bed', w: bedW, label: k === 0 && beds > 1 ? 'Master Bedroom' : `Bedroom ${k + 1}` });
    if (k === 0 && baths >= 1) row.push({ kind: 'bath', w: BATH_W, label: beds > 1 ? 'Bathroom (ensuite)' : 'Bathroom' });
  }
  if (baths >= 2) row.splice(row.length - 1, 0, { kind: 'bath', w: BATH_W, label: 'Bathroom 2' });
  let u = 0;
  const rowGaps = [];
  row.forEach((seg, k) => {
    const u0 = u; const u1 = u + seg.w;
    seg.u0 = u0; seg.u1 = u1;
    rowGaps.push((u0 + u1) / 2);
    subDoors.push(F.toPlate((u0 + u1) / 2, fd));
    if (k > 0) localWall(F, u0, fd, u0, D, [], walls, lintels, i);
    sub(u0, u1, fd, D, seg.label);
    u = u1;
  });
  localWall(F, 0, fd, L, fd, rowGaps, walls, lintels, i);

  // Furniture in the back row, clear of each door.
  row.forEach((seg) => {
    const c = (seg.u0 + seg.u1) / 2;
    if (seg.kind === 'bed') {
      const bw = Math.min(1.8, seg.w - 1.2);
      put(c - bw / 2, c + bw / 2, D - 2.15, D - 0.15, 0.55, 'bed');
      if (seg.w > 3.2) {
        put(seg.u0 + 0.12, seg.u0 + 0.6, D - 0.6, D - 0.15, 0.5, 'table');
        put(seg.u1 - 0.6, seg.u1 - 0.12, D - 0.6, D - 0.15, 0.5, 'table');
      }
      // Wardrobe along a side wall, short of the door.
      // (ends well short of the bed so the floor beside the bed stays open).
      const wEnd = Math.min(D - 2.15 - 0.85, fd + 2.4);
      if (wEnd - (fd + 1.2) > 0.6) put(seg.u0 + 0.12, seg.u0 + 0.72, fd + 1.2, wEnd, 2.1, 'cabinet');
    } else {
      put(seg.u0 + 0.12, seg.u0 + 0.62, D - 0.8, D - 0.15, 0.45, 'toilet');
      put(seg.u1 - 0.62, seg.u1 - 0.12, D - 1.1, D - 0.15, 0.06, 'shower');
      put(seg.u1 - 0.55, seg.u1 - 0.12, fd + 1.0, fd + 1.6, 0.85, 'basin');
    }
  });

  // Front: kitchen at the end away from the front door, living room by it.
  const KW = L >= 9 ? 3.0 : 2.4;
  const kitchenRight = doorU < L / 2;
  const [k0, k1] = kitchenRight ? [L - KW, L] : [0, KW];
  const doorClear = doorU < k0 - 1 || doorU > k1 + 1;
  if (doorClear) {
    const wu = kitchenRight ? k0 : k1;
    // Partition with a wide opening towards the bedrooms.
    localWall(F, wu, 0, wu, fd, [fd - 0.95], walls, lintels, i, 1.3);
  }
  sub(k0, k1, 0, fd, 'Kitchen');
  sub(kitchenRight ? 0 : k1, kitchenRight ? k0 : L, 0, fd, 'Living / Dining');
  const outer = kitchenRight ? [L - 0.72, L - 0.12] : [0.12, 0.72];
  put(outer[0], outer[1], 0.15, Math.max(1, fd - 1.5), 0.92, 'counter');
  put(kitchenRight ? k0 + 0.2 : k1 - 0.9, kitchenRight ? k0 + 0.9 : k1 - 0.2, 0.15, 0.85, 1.85, 'fridge');
  // Living: sofa against the front wall away from the door, low table, TV.
  const lu0 = kitchenRight ? 0 : k1; const lu1 = kitchenRight ? k0 : L;
  const away = doorU < (lu0 + lu1) / 2 ? lu1 : lu0;
  const sofaW = Math.min(2.4, (lu1 - lu0) * 0.45);
  const su0 = away === lu1 ? lu1 - sofaW - 0.3 : lu0 + 0.3;
  if (Math.abs(doorU - (su0 + sofaW / 2)) > sofaW / 2 + 1.0) {
    put(su0, su0 + sofaW, 0.15, 1.05, 0.8, 'sofa');
    if (fd > 4.2) put(su0 + 0.3, su0 + sofaW - 0.3, 1.45, 2.0, 0.42, 'table');
  }
  return { walls, lintels, furniture, subRooms, subDoors };
}

// Build everything for one floor.
export function buildWalkLayout(planRooms = []) {
  const rooms = separateRooms(planRooms);
  const rects = rooms.map(rectOf);
  const doors = []; // { roomIndex, side, t, x, z }
  const gapsByRoomSide = new Map(); // `${i}:${side}` -> [t...]
  const addDoor = (i, d) => {
    const key = `${i}:${d.side}`;
    if (!gapsByRoomSide.has(key)) gapsByRoomSide.set(key, []);
    gapsByRoomSide.get(key).push(isStair(rooms[i]) ? OPEN_SIDE : d.t);
    const s = sidesOf(rects[i]).find((q) => q.side === d.side);
    const [x, z] = pointOnSide(s, d.t);
    doors.push({ roomIndex: i, side: d.side, t: d.t, x, z });
    // Opening into another walled room: cut the matching door in its wall too.
    if (d.probe.kind === 'walled') {
      const j = d.probe.i;
      const facing = { N: 'S', S: 'N', W: 'E', E: 'W' }[d.side];
      const fk = `${j}:${facing}`;
      if (!gapsByRoomSide.has(fk)) gapsByRoomSide.set(fk, []);
      gapsByRoomSide.get(fk).push(d.t);
    }
  };
  const walled = rooms.map((room, i) => i).filter((i) => !isOpenRoom(rooms[i]) && !isLiftCore(rooms[i]));
  walled.forEach((i) => { const d = chooseDoor(i, rooms, rects); if (d) addDoor(i, d); });

  // Furniture never moves with the doors, so place it once; it keeps clear
  // of the first door of each room.
  const furniture = [];
  const steps = [];
  rooms.forEach((room, i) => {
    if (isStair(room)) { steps.push(...stairSteps(rects[i]).map((s) => ({ ...s, roomIndex: i }))); return; }
    if (room.type === 'apt' || room.type === 'room') return; // furnished with its interior below
    const door = doors.find((d) => d.roomIndex === i) || null;
    furnitureFor(room, rects[i], door)
      .filter((f) => !rects.some((r, j) => isStair(rooms[j]) && f.x1 > r.x0 && f.x0 < r.x1 && f.z1 > r.z0 && f.z0 < r.z1))
      .forEach((f) => furniture.push({ ...f, roomIndex: i }));
  });

  let parts = assemble(rooms, rects, gapsByRoomSide);
  let colliders = collidersFor(rooms, rects, parts.walls, furniture);
  const spawn = findSpawn(rooms, rects, colliders);

  // Some doors open onto a gap too narrow to walk through. Give any room you
  // cannot reach from the spawn point another door, trying the candidates in
  // order until one connects it.
  for (let pass = 0; pass < 3; pass++) {
    let reach = reachMap(colliders, spawn);
    const stuck = walled.filter((i) => rooms[i].w > 2 && rooms[i].d > 2 && !roomReached(rects[i], reach));
    if (!stuck.length) break;
    for (const i of stuck) {
      if (roomReached(rects[i], reach)) continue; // opened by an earlier fix
      for (const c of doorCandidates(i, rooms, rects)) {
        const trial = new Map([...gapsByRoomSide].map(([k, v]) => [k, [...v]]));
        const key = `${i}:${c.side}`;
        trial.set(key, [...(trial.get(key) || []), isStair(rooms[i]) ? OPEN_SIDE : c.t]);
        if (c.probe.kind === 'walled') {
          const fk = `${c.probe.i}:${{ N: 'S', S: 'N', W: 'E', E: 'W' }[c.side]}`;
          trial.set(fk, [...(trial.get(fk) || []), c.t]);
        }
        const tp = assemble(rooms, rects, trial);
        const tc = collidersFor(rooms, rects, tp.walls, furniture);
        const tr = reachMap(tc, spawn);
        if (roomReached(rects[i], tr)) {
          addDoor(i, c);
          parts = tp;
          colliders = tc;
          reach = tr;
          break;
        }
      }
    }
  }

  // Flats and hotel rooms: split into rooms now that their front doors are
  // fixed. One that cannot be split keeps simple furniture.
  const subRooms = [];
  rooms.forEach((room, i) => {
    if (room.type !== 'apt' && room.type !== 'room') return;
    const door = doors.find((d) => d.roomIndex === i) || null;
    const inside = door ? interiorFor(room, i, rects[i], door) : null;
    if (!inside) {
      furnitureFor(room, rects[i], door).forEach((f) => furniture.push({ ...f, roomIndex: i }));
      return;
    }
    // Keep the room's other doors (added for reachability) clear too.
    const otherDoors = doors.filter((d) => d.roomIndex === i && d !== door);
    const clearOf = [...inside.subDoors, ...otherDoors.map((d) => [d.x, d.z]), [door.x, door.z]];
    const fits = (f) => clearOf.every(([dx, dz]) => {
      const nx = Math.max(f.x0, Math.min(dx, f.x1));
      const nz = Math.max(f.z0, Math.min(dz, f.z1));
      return Math.hypot(nx - dx, nz - dz) > 0.9;
    });
    parts.walls.push(...inside.walls);
    parts.lintels.push(...inside.lintels);
    furniture.push(...inside.furniture.filter(fits));
    subRooms.push(...inside.subRooms);
  });
  colliders = collidersFor(rooms, rects, parts.walls, furniture);

  // Where you arrive when you climb a staircase from the floor below: just
  // outside its open side, by the bottom step, facing up the flight.
  const stairs = [];
  rooms.forEach((room, i) => {
    if (!isStair(room)) return;
    const r = rects[i];
    const alongZ = r.z1 - r.z0 >= r.x1 - r.x0;
    const open = doors.find((d) => d.roomIndex === i);
    let ex; let ez;
    if (open && alongZ) { ex = open.side === 'W' ? r.x0 - 0.6 : r.x1 + 0.6; ez = r.z0 + 0.8; }
    else if (open) { ez = open.side === 'N' ? r.z0 - 0.6 : r.z1 + 0.6; ex = r.x0 + 0.8; }
    else { ex = (r.x0 + r.x1) / 2; ez = (r.z0 + r.z1) / 2; }
    [ex, ez] = nearestFree(colliders, ex, ez);
    stairs.push({ roomIndex: i, label: room.label, alongZ, entry: { x: ex, z: ez }, yaw: alongZ ? Math.PI : -Math.PI / 2 });
  });

  return { rooms, rects, doors, ...parts, furniture, steps, stairs, subRooms, colliders, spawn };
}

// True when standing on the top tread of a flight (time to arrive upstairs).
export function atStairTop(layout, x, z) {
  return stepHeightAt(layout, x, z) >= STOREY_H * (1 - 1.5 / STAIR_STEPS);
}

export function collides(colliders, x, z, r = PLAYER_R) {
  for (const c of colliders) {
    if (x + r > c.x0 && x - r < c.x1 && z + r > c.z0 && z - r < c.z1) return true;
  }
  return false;
}

// Move with wall sliding: try the full step, then each axis on its own.
// Pressing into the end of a wall (a door jamb) nudges you sideways around
// it, so you are funnelled through doorways instead of stopping dead.
export function moveWithCollisions(colliders, x, z, dx, dz) {
  if (!collides(colliders, x + dx, z + dz)) return [x + dx, z + dz];
  // (A zero component is not a slide: it would leave you standing still.)
  const xOnly = Math.abs(dx) > 1e-6 && !collides(colliders, x + dx, z);
  const zOnly = Math.abs(dz) > 1e-6 && !collides(colliders, x, z + dz);
  // Slide along the wall in whichever direction keeps most of the move.
  if (xOnly && (!zOnly || Math.abs(dx) >= Math.abs(dz))) return [x + dx, z];
  if (zOnly) return [x, z + dz];
  // Blocked both ways: if what stops you ends close by (a door jamb), step
  // sideways towards that end; a long flat wall just stops you.
  const len = Math.hypot(dx, dz);
  const alongZ = Math.abs(dz) >= Math.abs(dx);
  const tx = x + dx; const tz = z + dz;
  const r = PLAYER_R;
  const blocker = colliders.find((c) => tx + r > c.x0 && tx - r < c.x1 && tz + r > c.z0 && tz - r < c.z1);
  if (!blocker) return [x, z];
  const p = alongZ ? x : z;
  const lo = (alongZ ? blocker.x0 : blocker.z0) - r;
  const hi = (alongZ ? blocker.x1 : blocker.z1) + r;
  const toLo = p - lo; const toHi = hi - p;
  if (Math.min(toLo, toHi) > 0.45) return [x, z];
  const step = Math.min(len, Math.min(toLo, toHi) + 0.01) * (toLo < toHi ? -1 : 1);
  const nx = alongZ ? x + step : x;
  const nz = alongZ ? z : z + step;
  return collides(colliders, nx, nz) ? [x, z] : [nx, nz];
}

// The nearest free spot to (x, z), searching outward in rings.
export function nearestFree(colliders, x, z) {
  if (!collides(colliders, x, z)) return [x, z];
  for (let rad = 0.4; rad < 30; rad += 0.4) {
    const n = Math.max(8, Math.round(rad * 8));
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2;
      const px = x + Math.cos(a) * rad;
      const pz = z + Math.sin(a) * rad;
      if (px > 0.5 && px < PLATE_W - 0.5 && pz > 0.5 && pz < PLATE_D - 0.5 && !collides(colliders, px, pz)) return [px, pz];
    }
  }
  return [PLATE_W / 2, PLATE_D / 2];
}

function findSpawn(rooms, rects, colliders) {
  const order = ['lobby', 'corridor', 'lounge', 'deck', 'parking'];
  for (const type of order) {
    const i = rooms.findIndex((r) => r.type === type);
    if (i >= 0) {
      const r = rects[i];
      const [x, z] = nearestFree(colliders, (r.x0 + r.x1) / 2, (r.z0 + r.z1) / 2);
      return { x, z };
    }
  }
  const [x, z] = nearestFree(colliders, PLATE_W / 2, PLATE_D / 2);
  return { x, z };
}

// Which room a point is in, or -1 (open floor).
export function roomAt(layout, x, z) {
  for (let i = 0; i < layout.rects.length; i++) {
    const r = layout.rects[i];
    if (x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1) return i;
  }
  return -1;
}

// The room inside a flat or hotel room (bedroom, kitchen...) at a point.
export function subRoomAt(layout, x, z) {
  return (layout.subRooms || []).find((q) => x >= q.x0 && x <= q.x1 && z >= q.z0 && z <= q.z1) || null;
}

// Within reach of a lift or staircase (to change floors with E / Q).
export function nearVertical(layout, x, z, reach = 2.2) {
  let best = null;
  for (let i = 0; i < layout.rooms.length; i++) {
    const room = layout.rooms[i];
    if (!isLiftCore(room) && !isStair(room)) continue;
    const r = layout.rects[i];
    const nx = Math.max(r.x0, Math.min(x, r.x1));
    const nz = Math.max(r.z0, Math.min(z, r.z1));
    const dist = Math.hypot(nx - x, nz - z);
    if (dist <= reach && (!best || dist < best.dist)) {
      best = { index: i, kind: isLiftCore(room) ? 'lift' : 'stairs', label: room.label, dist };
    }
  }
  return best;
}

// Height of the stair treads under a point (0 when not on a stair).
export function stepHeightAt(layout, x, z) {
  let h = 0;
  for (const s of layout.steps) {
    if (x >= s.x0 && x <= s.x1 && z >= s.z0 && z <= s.z1) h = Math.max(h, s.y1);
  }
  return h;
}
