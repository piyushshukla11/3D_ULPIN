import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getFloorRooms, buildFullFloorList } from '../src/utils/floorLayouts.js';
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
