import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildFullFloorList, floorKind, getFloorRooms } from '../src/utils/floorLayouts.js';
import {
  PLATE_W, PLATE_D, buildWalkLayout, collides, moveWithCollisions, isOpenRoom, isLiftCore, roomAt,
} from '../src/utils/walkLayout.js';

const BUILDINGS = [
  { building_id: 'B1', name: 'Karle Town Centre Tower 1', floor_count: 42, height: 150 },
  { building_id: 'B2', name: 'Prestige Tech Park Office', floor_count: 20, height: 80 },
  { building_id: 'B3', name: 'Ritz Carlton Hotel', floor_count: 25, height: 90 },
  { building_id: 'B4', name: 'Metro Station Complex', floor_count: 6, height: 30 },
  { building_id: 'B5', name: 'Bengaluru GPO Complex', floor_count: 3, height: 14 },
];

// Every floor of every sample building, as [name, floorIndex, rooms].
function allFloors() {
  const out = [];
  for (const b of BUILDINGS) {
    const floors = buildFullFloorList(b);
    floors.forEach((f, fi) => out.push([b.name, fi, getFloorRooms(b, f, fi, floors.length)]));
  }
  return out;
}

// Flood-fill the walkable grid from the spawn point.
function reachable(layout) {
  const step = 0.25;
  const nx = Math.ceil(PLATE_W / step);
  const nz = Math.ceil(PLATE_D / step);
  const seen = new Uint8Array(nx * nz);
  const sx = Math.floor(layout.spawn.x / step);
  const sz = Math.floor(layout.spawn.z / step);
  const q = [[sx, sz]];
  seen[sz * nx + sx] = 1;
  while (q.length) {
    const [cx, cz] = q.pop();
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const x = cx + dx; const z = cz + dz;
      if (x < 0 || z < 0 || x >= nx || z >= nz || seen[z * nx + x]) continue;
      if (collides(layout.colliders, (x + 0.5) * step, (z + 0.5) * step, 0.25)) continue;
      seen[z * nx + x] = 1;
      q.push([x, z]);
    }
  }
  return (x, z) => seen[Math.floor(z / step) * nx + Math.floor(x / step)] === 1;
}

test('spawn point is free and inside the plate', () => {
  for (const [name, fi, rooms] of allFloors()) {
    const l = buildWalkLayout(rooms);
    assert.ok(!collides(l.colliders, l.spawn.x, l.spawn.z), `${name} floor ${fi}`);
    assert.ok(l.spawn.x > 0 && l.spawn.x < PLATE_W && l.spawn.z > 0 && l.spawn.z < PLATE_D);
  }
});

test('every walled room has a door', () => {
  for (const [name, fi, rooms] of allFloors()) {
    const l = buildWalkLayout(rooms);
    rooms.forEach((r, i) => {
      if (isOpenRoom(r) || isLiftCore(r)) return;
      const big = r.w > 1.6 && r.d > 1.6;
      if (big) assert.ok(l.doors.some((d) => d.roomIndex === i), `${name} floor ${fi}: ${r.label}`);
    });
  }
});

test('you can walk from the spawn point into most rooms', () => {
  for (const [name, fi, rooms] of allFloors()) {
    const l = buildWalkLayout(rooms);
    const ok = reachable(l);
    const enterable = rooms
      .map((r, i) => [r, i])
      .filter(([r]) => !isLiftCore(r) && r.w > 2 && r.d > 2);
    const reached = enterable.filter(([, i]) => {
      const rc = l.rects[i];
      for (let x = rc.x0 + 0.3; x < rc.x1 - 0.3; x += 0.25) {
        for (let z = rc.z0 + 0.3; z < rc.z1 - 0.3; z += 0.25) {
          if (ok(x, z) && roomAt(l, x, z) === i) return true;
        }
      }
      return false;
    });
    assert.equal(reached.length, enterable.length,
      `${name} floor ${fi}: cannot reach ${enterable.filter((e) => !reached.includes(e)).map(([r]) => r.label).join(', ')}`);
  }
});

test('walls stop you and you slide along them', () => {
  const l = buildWalkLayout([{ x: 10, z: 10, w: 6, d: 6, label: 'Box', type: 'apt' }]);
  const w = l.walls.find((q) => q.z1 - q.z0 < 0.5); // a wall running along x
  const x = (w.x0 + w.x1) / 2;
  const z = w.z0 - 0.5;
  const [nx, nz] = moveWithCollisions(l.colliders, x, z, 0.3, 0.6);
  assert.ok(nz < w.z0, 'did not pass through the wall');
  assert.ok(nx > x, 'slid sideways');
});

test('every staircase can be walked onto and climbed to the top', async () => {
  const { atStairTop, isStair } = await import('../src/utils/walkLayout.js');
  let checked = 0;
  for (const [name, fi, rooms] of allFloors()) {
    const l = buildWalkLayout(rooms);
    const ok = reachable(l);
    rooms.forEach((r, i) => {
      if (!isStair(r)) return;
      const rc = l.rects[i];
      let top = false;
      for (let x = rc.x0; x < rc.x1; x += 0.1) {
        for (let z = rc.z0; z < rc.z1; z += 0.1) {
          if (ok(x, z) && atStairTop(l, x, z)) top = true;
        }
      }
      assert.ok(top, `${name} floor ${fi}: cannot reach the top of ${r.label}`);
      // Walk straight up the middle of the flight from the bottom tread.
      const along = rc.z1 - rc.z0 >= rc.x1 - rc.x0;
      let px = along ? (rc.x0 + rc.x1) / 2 : rc.x0 + 0.5;
      let pz = along ? rc.z0 + 0.5 : (rc.z0 + rc.z1) / 2;
      for (let k = 0; k < 400 && !atStairTop(l, px, pz); k++) {
        [px, pz] = moveWithCollisions(l.colliders, px, pz, along ? 0 : 0.05, along ? 0.05 : 0);
      }
      assert.ok(atStairTop(l, px, pz), `${name} floor ${fi}: ${r.label} flight is blocked at ${px.toFixed(2)},${pz.toFixed(2)}`);
      const st = l.stairs.find((s) => s.roomIndex === i);
      assert.ok(ok(st.entry.x, st.entry.z), `${name} floor ${fi}: arrival point of ${r.label} is boxed in`);
      checked++;
    });
  }
  assert.ok(checked > 10, `only ${checked} staircases checked`);
});

// ── Whole-floor audit ───────────────────────────────────────────────────
// Every distinct floor plan of every building in the app (plus extra floor
// types), checked cell by cell: anywhere you could stand must be reachable.
import { reachMap, subRoomAt, bedroomCount } from '../src/utils/walkLayout.js';

async function everyPlan() {
  const extraFloors = ['Basement Parking', 'Car Park', 'Mechanical Plant', 'Pool & Club', 'Sky Lounge', 'Observation Deck', 'Lobby'];
  const extra = ['Karle Town Centre Tower 1', 'Prestige Tech Park Office', 'Ritz Carlton Hotel', 'Metro Station Complex', 'Lodha Residences', 'Central Bank Headquarters']
    .map((name) => ({ building_id: `T-${name}`, name, floor_count: 30, height: 110, floors: extraFloors.map((label, k) => ({ level_index: k < 2 ? -(k + 1) : 3 + k * 3, label })) }));
  const cities = await Promise.all(['bengaluru', 'mumbai', 'netherlands', 'singapore']
    .map((c) => import(`../src/mock/${c}_buildings.js`).then((m) => m.default)));
  const plans = new Map();
  for (const b of [...cities.flat(), ...extra]) {
    const floors = buildFullFloorList(b);
    floors.forEach((f, fi) => {
      const rooms = getFloorRooms(b, f, fi, floors.length);
      const key = JSON.stringify(rooms.map((r) => [r.x, r.z, r.w, r.d, r.type, r.label.replace(/\d+/g, '')]));
      if (!plans.has(key)) plans.set(key, { name: `${b.name} floor ${fi}`, rooms });
    });
  }
  return [...plans.values()];
}

test('no part of any floor is out of reach', async () => {
  const plans = await everyPlan();
  assert.ok(plans.length >= 8, `only ${plans.length} plans`);
  const G = 0.2; const nx = Math.ceil(PLATE_W / G); const nz = Math.ceil(PLATE_D / G);
  for (const { name, rooms } of plans) {
    const l = buildWalkLayout(rooms);
    const ok = reachMap(l.colliders, l.spawn);
    // Standable cells (with a little margin, to ignore grid rounding at
    // wall faces) that the flood fill from the spawn point never reached.
    const bad = new Uint8Array(nx * nz);
    for (let gx = 0; gx < nx; gx++) {
      for (let gz = 0; gz < nz; gz++) {
        const x = (gx + 0.5) * G; const z = (gz + 0.5) * G;
        if (!collides(l.colliders, x, z, 0.31) && !ok(x, z)) bad[gz * nx + gx] = 1;
      }
    }
    for (let c = 0; c < bad.length; c++) {
      if (bad[c] !== 1) continue;
      const stack = [c]; bad[c] = 2; let n = 0;
      while (stack.length) {
        const q = stack.pop(); n++;
        const gx = q % nx; const gz = (q - gx) / nx;
        for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const ax = gx + dx; const az = gz + dz;
          if (ax < 0 || az < 0 || ax >= nx || az >= nz) continue;
          const k = az * nx + ax;
          if (bad[k] === 1) { bad[k] = 2; stack.push(k); }
        }
      }
      const gx = c % nx; const gz = (c - gx) / nx;
      assert.ok(n * G * G < 0.3, `${name}: ${(n * G * G).toFixed(1)} m² out of reach near (${(gx * G).toFixed(1)}, ${(gz * G).toFixed(1)})`);
    }
  }
});

test('flats are split into the rooms their names promise, all reachable', async () => {
  const plans = await everyPlan();
  let flats = 0;
  for (const { name, rooms } of plans) {
    const l = buildWalkLayout(rooms);
    const ok = reachMap(l.colliders, l.spawn);
    l.rooms.forEach((room, i) => {
      if (room.type !== 'apt') return;
      const parts = l.subRooms.filter((q) => q.parent === i);
      if (!parts.length) return; // too small to split (gets simple furniture)
      flats++;
      const labels = parts.map((q) => q.label);
      const beds = labels.filter((t) => /bedroom/i.test(t)).length;
      assert.equal(beds, Math.max(1, bedroomCount(room)), `${name}: ${room.label} has ${labels.join(', ')}`);
      assert.ok(labels.includes('Kitchen') && labels.includes('Living / Dining') && labels.some((t) => /bathroom/i.test(t)), `${name}: ${room.label}`);
      parts.forEach((q) => {
        let reached = false;
        for (let x = q.x0 + 0.2; x < q.x1 - 0.2 && !reached; x += 0.2) {
          for (let z = q.z0 + 0.2; z < q.z1 - 0.2 && !reached; z += 0.2) {
            if (ok(x, z) && subRoomAt(l, x, z) === q) reached = true;
          }
        }
        assert.ok(reached, `${name}: cannot get into ${room.label} · ${q.label}`);
      });
    });
  }
  assert.ok(flats >= 5, `only ${flats} flats were split`);
});

test('hotel rooms get an ensuite', () => {
  const rooms = getFloorRooms({ building_id: 'H', name: 'Ritz Carlton Hotel', floor_count: 20 }, { label: 'Floor 5', level_index: 5 }, 5, 20);
  const l = buildWalkLayout(rooms);
  const hotelRooms = l.rooms.map((r, i) => [r, i]).filter(([r]) => r.type === 'room');
  assert.ok(hotelRooms.length >= 8);
  for (const [, i] of hotelRooms) {
    assert.deepEqual(l.subRooms.filter((q) => q.parent === i).map((q) => q.label).sort(), ['Bedroom', 'Ensuite']);
  }
});

// ── Walk to every room ──────────────────────────────────────────────────
// Plans a route on a grid, then walks it frame by frame (60 fps, 3.2 m/s)
// with the app's own movement code, into every room and every room of every
// flat, on every distinct floor plan.
test('a walker can get into every room on every floor', async () => {
  const { atStairTop, subRoomAt: _s } = await import('../src/utils/walkLayout.js');
  const G = 0.25;
  const plans = await everyPlan();
  let places = 0;
  for (const { name, rooms } of plans) {
    const l = buildWalkLayout(rooms);
    const nx = Math.ceil(PLATE_W / G); const nz = Math.ceil(PLATE_D / G);
    const free = (x, z) => x >= 0 && z >= 0 && x < nx && z < nz && !collides(l.colliders, (x + 0.5) * G, (z + 0.5) * G);
    const route = (from, to) => {
      const key = (x, z) => z * nx + x;
      const s = [Math.floor(from[0] / G), Math.floor(from[1] / G)];
      const t = [Math.floor(to[0] / G), Math.floor(to[1] / G)];
      const prev = new Map([[key(...s), -1]]); const q = [s];
      for (let h = 0; h < q.length; h++) {
        const [x, z] = q[h];
        if (x === t[0] && z === t[1]) break;
        for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
          const ax = x + dx; const az = z + dz;
          if (!free(ax, az) || prev.has(key(ax, az)) || (dx && dz && (!free(ax, z) || !free(x, az)))) continue;
          prev.set(key(ax, az), key(x, z)); q.push([ax, az]);
        }
      }
      if (!prev.has(key(...t))) return null;
      const path = []; let c = key(...t);
      while (c !== -1) { const x = c % nx; path.push([(x + 0.5) * G, ((c - x) / nx + 0.5) * G]); c = prev.get(c); }
      return path.reverse();
    };
    const targets = [];
    l.rooms.forEach((r, i) => {
      if (isLiftCore(r) || l.subRooms.some((q) => q.parent === i)) return;
      targets.push({ label: r.label, ...l.rects[i], stair: r.type === 'stair' });
    });
    l.subRooms.forEach((q) => targets.push({ label: `${l.rooms[q.parent].label} · ${q.label}`, ...q }));
    let pos = [l.spawn.x, l.spawn.z];
    for (const t of targets) {
      places++;
      const cx = (t.x0 + t.x1) / 2; const cz = t.stair ? t.z0 + 0.6 : (t.z0 + t.z1) / 2;
      let goal = null; let best = Infinity;
      for (let x = t.x0 + 0.15; x < t.x1; x += 0.1) {
        for (let z = t.z0 + 0.15; z < t.z1; z += 0.1) {
          if (!free(Math.floor(x / G), Math.floor(z / G)) || collides(l.colliders, x, z) || (t.stair && atStairTop(l, x, z))) continue;
          const d = Math.hypot(x - cx, z - cz);
          if (d < best) { best = d; goal = [x, z]; }
        }
      }
      assert.ok(goal, `${name}: ${t.label} has no floor to stand on`);
      const path = route(pos, goal);
      assert.ok(path, `${name}: no route to ${t.label}`);
      let i = 0;
      for (let f = 0; f < 3600 && Math.hypot(pos[0] - goal[0], pos[1] - goal[1]) >= 0.3; f++) {
        while (i < path.length - 1 && Math.hypot(pos[0] - path[i][0], pos[1] - path[i][1]) < 0.4) i++;
        const [tx, tz] = path[Math.min(i + 1, path.length - 1)];
        const d = Math.hypot(tx - pos[0], tz - pos[1]) || 1;
        pos = moveWithCollisions(l.colliders, pos[0], pos[1], ((tx - pos[0]) / d) * 3.2 / 60, ((tz - pos[1]) / d) * 3.2 / 60);
      }
      const inside = pos[0] > t.x0 && pos[0] < t.x1 && pos[1] > t.z0 && pos[1] < t.z1;
      assert.ok(inside, `${name}: walking to ${t.label} got stuck at ${pos[0].toFixed(2)}, ${pos[1].toFixed(2)}`);
    }
  }
  assert.ok(places > 100, `only ${places} places`);
});

test('pushing into a door jamb slides you into the doorway', () => {
  // A wall along x with a door gap from x = 4.45 to 5.55 at z = 5.
  const colliders = [{ x0: 0, x1: 4.45, z0: 4.94, z1: 5.06 }, { x0: 5.55, x1: 10, z0: 4.94, z1: 5.06 }];
  let p = [5.45, 4.4]; // slightly off-centre, heading straight through
  for (let f = 0; f < 60; f++) p = moveWithCollisions(colliders, p[0], p[1], 0, 0.05);
  assert.ok(p[1] > 5.4, `stuck at ${p[0].toFixed(2)}, ${p[1].toFixed(2)}`);
});

test('nobody lives in a basement, the lowest basement is not the ground floor, and a floor of flats is called residential', async () => {
  const { default: mumbai } = await import('../src/mock/mumbai_buildings.js');
  const { default: rotterdam } = await import('../src/mock/netherlands_buildings.js');
  let basements = 0;
  for (const b of [...mumbai, ...rotterdam].filter((x) => !x.is_underground)) {
    const floors = buildFullFloorList(b);
    floors.forEach((f, place) => {
      const kinds = new Set(getFloorRooms(b, f, place, floors.length).map((r) => r.type));
      const { type } = floorKind(b, f, place, floors.length);
      if (kinds.has('apt')) assert.equal(type, 'Residential', `${b.name}: ${f.label}`);
      if (f.level_index < 0) { basements++; assert.ok(kinds.has('parking') && !kinds.has('apt'), `${b.name}: ${f.label}`); assert.equal(type, 'Basement'); }
      if (f.level_index === 0) assert.equal(type, 'Ground Floor', `${b.name}: ${f.label}`);
    });
  }
  assert.ok(basements >= 6, `only ${basements} basements`);
});
