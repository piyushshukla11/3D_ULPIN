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
export const PLAYER_R = 0.3;      // walker radius for collisions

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
function reachMap(colliders, from) {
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

// Build everything for one floor.
export function buildWalkLayout(rooms = []) {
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

  return { rooms, rects, doors, ...parts, furniture, steps, stairs, colliders, spawn };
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
export function moveWithCollisions(colliders, x, z, dx, dz) {
  if (!collides(colliders, x + dx, z + dz)) return [x + dx, z + dz];
  if (!collides(colliders, x + dx, z)) return [x + dx, z];
  if (!collides(colliders, x, z + dz)) return [x, z + dz];
  return [x, z];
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
