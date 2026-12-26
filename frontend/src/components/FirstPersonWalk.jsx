import { useEffect, useRef, useState, useMemo } from 'react';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { floorKind, getFloorRooms, typeColor } from '../utils/floorLayouts.js';
import { getFloorULPIN } from '../utils/ulpinGenerator.js';
import {
  PLATE_W, PLATE_D, STOREY_H, SLAB_T, CEILING_H, DOOR_H,
  buildWalkLayout, collides, moveWithCollisions, nearestFree, roomAt, subRoomAt, nearVertical, stepHeightAt, atStairTop, isLiftCore,
} from '../utils/walkLayout.js';

// First-person walk through a building, floor by floor. Same look as the
// dissection view: dark scene, translucent rooms in their floor-plan colours,
// glass curtain wall in the globe's blue. Rooms have real walls with door
// openings, furniture and stairs, and you collide with them.

const EYE_H = 1.65;
const WALK = 3.2;   // m/s
const RUN = 6.5;
const LOOK = 0.0022;

const floorBase = (fi) => fi * STOREY_H;
// Plate coordinates (0..38, 0..26) to world (centred on the building).
const wx = (x) => x - PLATE_W / 2;
const wz = (z) => z - PLATE_D / 2;

// Collects boxes by colour/opacity and turns each bucket into one mesh plus
// one edge outline, so a whole floor is a handful of draw calls.
class BoxBatch {
  constructor() { this.buckets = new Map(); }
  add(b, y, color, opacity, edgeOpacity = 0) {
    const key = `${color}|${opacity}|${edgeOpacity}`;
    if (!this.buckets.has(key)) this.buckets.set(key, { color, opacity, edgeOpacity, geos: [], edges: [] });
    const w = Math.max(0.01, b.x1 - b.x0);
    const h = Math.max(0.01, b.y1 - b.y0);
    const d = Math.max(0.01, b.z1 - b.z0);
    const g = new THREE.BoxGeometry(w, h, d);
    g.translate(wx((b.x0 + b.x1) / 2), y + (b.y0 + b.y1) / 2, wz((b.z0 + b.z1) / 2));
    const bucket = this.buckets.get(key);
    bucket.geos.push(g);
    if (edgeOpacity > 0) bucket.edges.push(new THREE.EdgesGeometry(g));
  }
  build(group) {
    for (const { color, opacity, edgeOpacity, geos, edges } of this.buckets.values()) {
      const geo = mergeGeometries(geos);
      geos.forEach((g) => g.dispose());
      const mat = new THREE.MeshStandardMaterial({
        color, roughness: 0.4, metalness: 0.1,
        transparent: opacity < 1, opacity, depthWrite: opacity >= 1,
        side: THREE.DoubleSide,
      });
      group.add(new THREE.Mesh(geo, mat));
      if (edges.length) {
        const eg = mergeGeometries(edges);
        edges.forEach((g) => g.dispose());
        group.add(new THREE.LineSegments(eg, new THREE.LineBasicMaterial({ color, transparent: true, opacity: edgeOpacity })));
      }
    }
  }
}

function disposeGroup(group) {
  group.traverse((o) => {
    o.geometry?.dispose();
    const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
    mats.forEach((m) => { m.map?.dispose(); m.dispose(); });
  });
}

function labelSprite(text, color) {
  const c = document.createElement('canvas');
  const ctx = c.getContext('2d');
  const font = '600 30px Inter, system-ui, sans-serif';
  ctx.font = font;
  const w = Math.ceil(ctx.measureText(text).width) + 36;
  c.width = w; c.height = 52;
  ctx.font = font;
  ctx.fillStyle = 'rgba(5, 5, 5, 0.78)';
  ctx.beginPath(); ctx.roundRect(1, 1, w - 2, 50, 10); ctx.fill();
  ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.stroke();
  ctx.fillStyle = '#fafafa'; ctx.textBaseline = 'middle';
  ctx.fillText(text, 18, 27);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  // Fixed on-screen size, so a label stays readable far away and does not
  // fill the screen up close; the render loop hides the distant ones.
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, sizeAttenuation: false }));
  s.scale.set((w / 52) * 0.034, 0.034, 1);
  s.userData.isLabel = true;
  return s;
}

const FURNITURE_TINT = {
  bed: '#e5e5e5', sofa: '#e5e5e5', table: '#fafafa', counter: '#d4d4d4', desk: '#fafafa',
  chair: '#a3a3a3', reception: '#f5f5f5', machine: '#cacaca', car: '#f5f5f5', cabinet: '#a3a3a3',
  partition: null, water: '#d4d4d4', toilet: '#fafafa', basin: '#fafafa', shower: '#f5f5f5', fridge: '#d4d4d4',
};

// One storey: slab-top pads, walls, lintels, furniture, stairs, lift doors,
// lights and labels. `near` storeys (above and below) are drawn fainter.
function buildStorey(layout, fi, near) {
  const group = new THREE.Group();
  const y = floorBase(fi) + SLAB_T;
  const batch = new BoxBatch();
  const wallOp = near ? 0.16 : 0.42;
  const edgeOp = near ? 0.35 : 0.9;

  layout.rooms.forEach((room, i) => {
    const r = layout.rects[i];
    const color = room.color || typeColor(room.type);
    // Coloured floor zone, as in the dissection view.
    batch.add({ ...r, y0: 0, y1: 0.03 }, y, color, near ? 0.12 : 0.2);
    if (isLiftCore(room)) batch.add({ ...r, y0: 0, y1: CEILING_H }, y, color, near ? 0.25 : 0.55, edgeOp);
  });
  layout.walls.forEach((w) => {
    const room = layout.rooms[w.roomIndex];
    if (isLiftCore(room)) return;
    batch.add(w, y, room.color || typeColor(room.type), wallOp, edgeOp);
  });
  layout.lintels.forEach((w) => {
    const room = layout.rooms[w.roomIndex];
    batch.add(w, y, room.color || typeColor(room.type), wallOp, edgeOp);
  });
  layout.furniture.forEach((f) => {
    const room = layout.rooms[f.roomIndex];
    const tint = FURNITURE_TINT[f.kind] || room.color;
    const color = tint || room.color || typeColor(room.type);
    batch.add(f, y, color, near ? 0.18 : (f.kind === 'water' ? 0.55 : 0.6), near ? 0 : 0.7);
  });
  layout.steps.forEach((s) => batch.add(s, y, '#737373', near ? 0.3 : 0.85, near ? 0 : 0.8));

  if (!near) {
    // Lift doors: brushed panels with a cyan frame.
    layout.liftDoors.forEach((d) => {
      const alongX = d.side === 'N' || d.side === 'S';
      const out = { N: -0.09, S: 0.09, W: -0.09, E: 0.09 }[d.side];
      const bx = alongX ? { x0: d.x - d.w / 2, x1: d.x + d.w / 2, z0: d.z + out - 0.03, z1: d.z + out + 0.03 }
        : { x0: d.x + out - 0.03, x1: d.x + out + 0.03, z0: d.z - d.w / 2, z1: d.z + d.w / 2 };
      batch.add({ ...bx, y0: 0, y1: d.h }, y, '#d4d4d4', 0.85, 1);
      const frame = alongX ? { ...bx, x0: bx.x0 - 0.08, x1: bx.x1 + 0.08 } : { ...bx, z0: bx.z0 - 0.08, z1: bx.z1 + 0.08 };
      batch.add({ ...frame, y0: d.h, y1: d.h + 0.12 }, y, '#e5e5e5', 1);
    });
    // Ceiling light panels on a grid, skipping the lift core.
    for (let x = 3; x < PLATE_W - 1; x += 4.5) {
      for (let z = 2.5; z < PLATE_D - 1; z += 4.2) {
        const i = roomAt(layout, x, z);
        if (i >= 0 && isLiftCore(layout.rooms[i])) continue;
        batch.add({ x0: x - 0.6, x1: x + 0.6, z0: z - 0.3, z1: z + 0.3, y0: CEILING_H - 0.04, y1: CEILING_H - 0.01 }, y, '#fafafa', 0.9);
      }
    }
  }
  batch.build(group);

  if (!near) {
    // A little light pooled on the walking floor.
    const lamp = new THREE.PointLight(0xf5f5f5, 1.6, 26, 1.4);
    lamp.position.set(0, y + CEILING_H - 0.3, 0);
    group.add(lamp);
    // Room names hanging just below the ceiling. A flat split into rooms
    // gets its name over the front door and a name in each room.
    const split = new Set(layout.subRooms.map((q) => q.parent));
    layout.rooms.forEach((room, i) => {
      const r = layout.rects[i];
      if ((r.x1 - r.x0) * (r.z1 - r.z0) < 6) return;
      const s = labelSprite(room.label, room.color || typeColor(room.type));
      const door = split.has(i) && layout.doors.find((d) => d.roomIndex === i);
      if (door) {
        const out = { N: [0, -0.35], S: [0, 0.35], W: [-0.35, 0], E: [0.35, 0] }[door.side];
        s.position.set(wx(door.x + out[0]), y + DOOR_H + 0.3, wz(door.z + out[1]));
      } else {
        s.position.set(wx((r.x0 + r.x1) / 2), y + DOOR_H + 0.35, wz((r.z0 + r.z1) / 2));
      }
      group.add(s);
    });
    layout.subRooms.forEach((q) => {
      const parent = layout.rooms[q.parent];
      const s = labelSprite(q.label, parent.color || typeColor(parent.type));
      s.position.set(wx((q.x0 + q.x1) / 2), y + DOOR_H + 0.2, wz((q.z0 + q.z1) / 2));
      group.add(s);
    });
  }
  return group;
}

// Things that never change while you walk: slabs, facade, columns, the
// surrounding city and the ground.
function buildShell(floors, building) {
  const group = new THREE.Group();
  const n = floors.length;
  const top = n * STOREY_H;

  // Slabs for every storey (and the roof), translucent so you sense the
  // floors above and below you.
  const slabGeo = new THREE.BoxGeometry(PLATE_W, SLAB_T, PLATE_D);
  const slabs = new THREE.InstancedMesh(slabGeo, new THREE.MeshStandardMaterial({
    color: 0x171717, roughness: 0.6, metalness: 0.2, transparent: true, opacity: 0.62, depthWrite: false,
  }), n + 1);
  const m = new THREE.Matrix4();
  for (let i = 0; i <= n; i++) { m.makeTranslation(0, floorBase(i) + SLAB_T / 2, 0); slabs.setMatrixAt(i, m); }
  group.add(slabs);
  const edgePts = [];
  const slabEdges = new THREE.EdgesGeometry(slabGeo).attributes.position.array;
  const edgeColors = [];
  for (let i = 0; i <= n; i++) {
    const c = new THREE.Color(i === n ? '#f59e0b' : floorKind(building, floors[i], i, n).color);
    for (let k = 0; k < slabEdges.length; k += 3) {
      edgePts.push(slabEdges[k], slabEdges[k + 1] + floorBase(i) + SLAB_T / 2, slabEdges[k + 2]);
      edgeColors.push(c.r, c.g, c.b);
    }
  }
  const eg = new THREE.BufferGeometry();
  eg.setAttribute('position', new THREE.Float32BufferAttribute(edgePts, 3));
  eg.setAttribute('color', new THREE.Float32BufferAttribute(edgeColors, 3));
  group.add(new THREE.LineSegments(eg, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.65 })));

  // Curtain wall: blue glass with mullions and a spandrel band at each slab.
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0xd4d4d4, roughness: 0.1, transparent: true, opacity: 0.14, depthWrite: false, side: THREE.DoubleSide,
  });
  [[PLATE_W, 0, -PLATE_D / 2, 0], [PLATE_W, 0, PLATE_D / 2, 0], [PLATE_D, -PLATE_W / 2, 0, Math.PI / 2], [PLATE_D, PLATE_W / 2, 0, Math.PI / 2]]
    .forEach(([len, x, z, rot]) => {
      const p = new THREE.Mesh(new THREE.PlaneGeometry(len, top), glassMat);
      p.position.set(x, top / 2, z); p.rotation.y = rot;
      group.add(p);
    });
  const mull = [];
  const pushLine = (a, b) => mull.push(...a, ...b);
  for (let x = -PLATE_W / 2; x <= PLATE_W / 2 + 0.01; x += 1.9) {
    pushLine([x, 0, -PLATE_D / 2], [x, top, -PLATE_D / 2]);
    pushLine([x, 0, PLATE_D / 2], [x, top, PLATE_D / 2]);
  }
  for (let z = -PLATE_D / 2; z <= PLATE_D / 2 + 0.01; z += 1.857) {
    pushLine([-PLATE_W / 2, 0, z], [-PLATE_W / 2, top, z]);
    pushLine([PLATE_W / 2, 0, z], [PLATE_W / 2, top, z]);
  }
  for (let i = 0; i <= n; i++) {
    for (const yy of [floorBase(i), floorBase(i) + SLAB_T + 0.9]) {
      pushLine([-PLATE_W / 2, yy, -PLATE_D / 2], [PLATE_W / 2, yy, -PLATE_D / 2]);
      pushLine([-PLATE_W / 2, yy, PLATE_D / 2], [PLATE_W / 2, yy, PLATE_D / 2]);
      pushLine([-PLATE_W / 2, yy, -PLATE_D / 2], [-PLATE_W / 2, yy, PLATE_D / 2]);
      pushLine([PLATE_W / 2, yy, -PLATE_D / 2], [PLATE_W / 2, yy, PLATE_D / 2]);
    }
  }
  const mg = new THREE.BufferGeometry();
  mg.setAttribute('position', new THREE.Float32BufferAttribute(mull, 3));
  group.add(new THREE.LineSegments(mg, new THREE.LineBasicMaterial({ color: 0xe5e5e5, transparent: true, opacity: 0.45 })));

  // Structural columns along the facade, full height.
  const colH = top;
  const colGeo = new THREE.BoxGeometry(0.6, colH, 0.6);
  const colPos = [];
  for (let x = 0.5; x <= PLATE_W - 0.5 + 0.01; x += (PLATE_W - 1) / 4) { colPos.push([x, 0.5], [x, PLATE_D - 0.5]); }
  for (let z = 0.5 + (PLATE_D - 1) / 3; z < PLATE_D - 1; z += (PLATE_D - 1) / 3) { colPos.push([0.5, z], [PLATE_W - 0.5, z]); }
  const cols = new THREE.InstancedMesh(colGeo, new THREE.MeshStandardMaterial({ color: 0x525252, metalness: 0.4, roughness: 0.6 }), colPos.length);
  colPos.forEach(([x, z], i) => { m.makeTranslation(wx(x), colH / 2, wz(z)); cols.setMatrixAt(i, m); });
  group.add(cols);

  // Ground: foundation, plaza and the cyan grid from the dissection view.
  const found = new THREE.Mesh(new THREE.BoxGeometry(PLATE_W + 10, 1.2, PLATE_D + 10), new THREE.MeshStandardMaterial({ color: 0x171717, roughness: 0.8, metalness: 0.2 }));
  found.position.y = -0.6;
  group.add(found);
  const grid = new THREE.GridHelper(900, 180, 0xbdbdbd, 0x262626);
  grid.position.y = -0.5;
  group.add(grid);

  // The city around it: translucent blue blocks like the buildings on the globe.
  let seed = [...String(building?.building_id || 'x')].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const city = new BoxBatch();
  for (let k = 0; k < 70; k++) {
    const ang = rnd() * Math.PI * 2;
    const dist = 55 + rnd() * 260;
    const w = 12 + rnd() * 26;
    const d = 12 + rnd() * 26;
    const h = 8 + Math.pow(rnd(), 2) * Math.max(60, top * 0.9);
    const cx = Math.cos(ang) * dist + PLATE_W / 2;
    const cz = Math.sin(ang) * dist + PLATE_D / 2;
    city.add({ x0: cx - w / 2, x1: cx + w / 2, z0: cz - d / 2, z1: cz + d / 2, y0: 0, y1: h }, 0, '#a3a3a3', 0.16, 0.4);
  }
  city.build(group);
  return group;
}

export default function FirstPersonWalk({ building, floors, totalFloors, clampedIdx, doFloorChange }) {
  const mountRef = useRef(null);
  const miniRef = useRef(null);
  const sceneRef = useRef(null);
  const storeyRef = useRef(new Map()); // fi -> Group
  const layoutCache = useRef(new Map()); // fi -> layout
  const player = useRef({ x: 0, z: 0, yaw: -Math.PI / 2, pitch: 0, eyeY: EYE_H, bob: 0 });
  const ride = useRef(null); // { from, to, t0, dur }
  const stairArrival = useRef(null); // label of the staircase being climbed
  const floorRef = useRef(clampedIdx);
  const keys = useRef(new Set());
  const [hud, setHud] = useState({ room: null, near: null, locked: false, riding: null });
  const hudRef = useRef(hud);
  // Kept in a ref so a new callback from the parent does not rebuild the scene.
  const changeFloor = useRef(doFloorChange);
  useEffect(() => { changeFloor.current = doFloorChange; }, [doFloorChange]);

  const layoutFor = useMemo(() => (fi) => {
    if (!layoutCache.current.has(fi)) {
      const rooms = getFloorRooms(building, floors[fi], fi, totalFloors);
      layoutCache.current.set(fi, buildWalkLayout(rooms));
    }
    return layoutCache.current.get(fi);
  }, [building, floors, totalFloors]);

  // Scene, renderer and the render loop.
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return undefined;
    layoutCache.current = new Map();
    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x050505);
    scene.fog = new THREE.FogExp2(0x050505, 0.0042);
    sceneRef.current = scene;

    const camera = new THREE.PerspectiveCamera(72, width / height, 0.05, 2500);
    camera.rotation.order = 'YXZ';

    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setSize(width, height);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    container.appendChild(renderer.domElement);

    scene.add(new THREE.AmbientLight(0xffffff, 1.2));
    const d1 = new THREE.DirectionalLight(0xe5e5e5, 1.2); d1.position.set(60, 120, 80); scene.add(d1);
    const d2 = new THREE.DirectionalLight(0xb3b3b3, 0.8); d2.position.set(-80, 80, -60); scene.add(d2);

    const shell = buildShell(floors, building);
    scene.add(shell);

    // Start on the current floor at its spawn point, facing along the plate.
    const fi0 = floorRef.current;
    const l0 = layoutFor(fi0);
    Object.assign(player.current, { x: l0.spawn.x, z: l0.spawn.z, yaw: -Math.PI / 2, pitch: -0.04, eyeY: floorBase(fi0) + SLAB_T + EYE_H });

    const onResize = () => {
      const w = container.clientWidth; const h = container.clientHeight;
      camera.aspect = w / h; camera.updateProjectionMatrix(); renderer.setSize(w, h);
    };
    window.addEventListener('resize', onResize);

    // Mouse look: pointer lock when the browser allows it, drag otherwise.
    const canvas = renderer.domElement;
    let dragging = null;
    const look = (dx, dy) => {
      const p = player.current;
      p.yaw -= dx * LOOK;
      p.pitch = Math.max(-1.4, Math.min(1.4, p.pitch - dy * LOOK));
    };
    const onDown = (e) => {
      if (document.pointerLockElement === canvas) return;
      dragging = { x: e.clientX, y: e.clientY, moved: false };
    };
    const onMove = (e) => {
      if (document.pointerLockElement === canvas) { look(e.movementX, e.movementY); return; }
      if (!dragging) return;
      const dx = e.clientX - dragging.x; const dy = e.clientY - dragging.y;
      if (Math.abs(dx) + Math.abs(dy) > 3) dragging.moved = true;
      look(dx, dy);
      dragging.x = e.clientX; dragging.y = e.clientY;
    };
    const onUp = () => {
      // A click (no drag) captures the mouse for proper mouse-look.
      if (dragging && !dragging.moved && canvas.requestPointerLock) {
        try { const r = canvas.requestPointerLock(); if (r?.catch) r.catch(() => {}); } catch { /* not allowed here */ }
      }
      dragging = null;
    };
    let unlockedAt = 0;
    const onLockChange = () => {
      const locked = document.pointerLockElement === canvas;
      if (!locked) unlockedAt = performance.now();
      setHud((h) => ({ ...h, locked }));
    };
    canvas.addEventListener('pointerdown', onDown);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    document.addEventListener('pointerlockchange', onLockChange);

    // Keys. Captured before the interior panel's own shortcuts so the arrow
    // keys walk instead of changing floor, and the Esc that releases the
    // mouse does not also close the building.
    const typing = () => /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '');
    const MOVE_KEYS = new Set(['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'shift']);
    const onKeyDown = (e) => {
      if (typing()) return;
      const k = e.key.toLowerCase();
      if (k === 'escape' && (document.pointerLockElement === canvas || performance.now() - unlockedAt < 400)) {
        e.stopImmediatePropagation();
        return;
      }
      if (MOVE_KEYS.has(k)) {
        keys.current.add(k);
        if (k.startsWith('arrow')) { e.preventDefault(); e.stopImmediatePropagation(); }
        return;
      }
      if ((k === 'e' || k === 'q') && hudRef.current.near && !ride.current) {
        const to = floorRef.current + (k === 'e' ? 1 : -1);
        if (to >= 0 && to < floors.length) changeFloor.current(to);
      }
    };
    const onKeyUp = (e) => keys.current.delete(e.key.toLowerCase());
    const onBlur = () => keys.current.clear();
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    window.addEventListener('blur', onBlur);

    // Render loop.
    let raf;
    let last = performance.now();
    let hudTick = 0;
    const fwd = new THREE.Vector3();
    const loop = (now) => {
      raf = requestAnimationFrame(loop);
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const p = player.current;
      const fi = floorRef.current;
      const layout = layoutFor(fi);

      // Walk.
      const k = keys.current;
      let mx = 0; let mz = 0;
      if (k.has('w') || k.has('arrowup')) mz += 1;
      if (k.has('s') || k.has('arrowdown')) mz -= 1;
      if (k.has('a') || k.has('arrowleft')) mx -= 1;
      if (k.has('d') || k.has('arrowright')) mx += 1;
      const moving = (mx || mz) && !ride.current;
      if (moving) {
        const len = Math.hypot(mx, mz);
        const speed = (k.has('shift') ? RUN : WALK) * dt / len;
        // Forward is -z in camera space; yaw turns it in the x/z plane.
        const sin = Math.sin(p.yaw); const cos = Math.cos(p.yaw);
        const dx = (-sin * mz + cos * mx) * speed;
        const dz = (-cos * mz - sin * mx) * speed;
        [p.x, p.z] = moveWithCollisions(layout.colliders, p.x, p.z, dx, dz);
        p.bob += dt * (k.has('shift') ? 13 : 9);
        // Reached the top of a flight: you are on the floor above.
        if (fi < floors.length - 1 && stairArrival.current === null && atStairTop(layout, p.x, p.z)) {
          const ri = roomAt(layout, p.x, p.z);
          stairArrival.current = ri >= 0 ? layout.rooms[ri].label : '';
          changeFloor.current(fi + 1);
        }
      }

      // Height: lift ride, or standing on the floor / stair treads.
      let eye;
      if (ride.current) {
        const r = ride.current;
        const t = Math.min(1, (now - r.t0) / r.dur);
        const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
        eye = r.from + (r.to - r.from) * e;
        if (t >= 1) { ride.current = null; setHud((h) => ({ ...h, riding: null })); }
      } else {
        const target = floorBase(fi) + SLAB_T + EYE_H + stepHeightAt(layout, p.x, p.z);
        eye = p.eyeY + (target - p.eyeY) * Math.min(1, dt * 12);
      }
      p.eyeY = eye;
      const bob = moving ? Math.sin(p.bob) * 0.035 : 0;
      camera.position.set(wx(p.x), eye + bob, wz(p.z));
      camera.rotation.set(p.pitch, p.yaw, 0);
      // Only name the rooms around you.
      storeyRef.current.forEach((g) => g.children.forEach((o) => {
        if (o.userData.isLabel) o.visible = o.position.distanceTo(camera.position) < 15;
      }));
      renderer.render(scene, camera);

      // Minimap.
      const mini = miniRef.current;
      if (mini) {
        const ctx = mini.getContext('2d');
        const sc = mini.width / (PLATE_W + 2);
        ctx.clearRect(0, 0, mini.width, mini.height);
        ctx.save();
        ctx.translate(sc, sc);
        ctx.fillStyle = 'rgba(23, 23, 23, 0.9)';
        ctx.fillRect(0, 0, PLATE_W * sc, PLATE_D * sc);
        layout.rooms.forEach((room, i) => {
          const r = layout.rects[i];
          ctx.fillStyle = `${room.color || typeColor(room.type)}55`;
          ctx.fillRect(r.x0 * sc, r.z0 * sc, (r.x1 - r.x0) * sc, (r.z1 - r.z0) * sc);
        });
        ctx.fillStyle = '#d4d4d4';
        layout.walls.forEach((w) => ctx.fillRect(w.x0 * sc, w.z0 * sc, Math.max(1, (w.x1 - w.x0) * sc), Math.max(1, (w.z1 - w.z0) * sc)));
        ctx.strokeStyle = 'rgba(229, 229, 229, 0.8)';
        ctx.strokeRect(0, 0, PLATE_W * sc, PLATE_D * sc);
        // You: a dot with a view cone.
        camera.getWorldDirection(fwd);
        const ang = Math.atan2(fwd.z, fwd.x);
        ctx.fillStyle = 'rgba(255, 255, 255, 0.25)';
        ctx.beginPath(); ctx.moveTo(p.x * sc, p.z * sc);
        ctx.arc(p.x * sc, p.z * sc, 34, ang - 0.6, ang + 0.6); ctx.closePath(); ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.beginPath(); ctx.arc(p.x * sc, p.z * sc, 4, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
      }

      // HUD text a few times a second.
      if (now - hudTick > 150) {
        hudTick = now;
        const ri = roomAt(layout, p.x, p.z);
        const base = ri >= 0 ? layout.rooms[ri] : null;
        const part = subRoomAt(layout, p.x, p.z);
        const room = base && part ? { ...base, label: `${base.label} · ${part.label}`, area: Math.round((part.x1 - part.x0) * (part.z1 - part.z0)) } : base;
        const near = nearVertical(layout, p.x, p.z);
        const prev = hudRef.current;
        if ((prev.room?.label || null) !== (room?.label || null) || (prev.near?.label || null) !== (near?.label || null)) {
          setHud((h) => ({ ...h, room, near }));
        }
      }
    };
    raf = requestAnimationFrame(loop);

    // Dev-only handle for browser tests (where you are, this floor's layout).
    if (import.meta.env?.DEV) {
      window.__WALK__ = {
        player: player.current,
        layout: () => layoutFor(floorRef.current),
        floor: () => floorRef.current,
        // Blocked cells of the current floor on a 0.25 m grid, for test scripts that plan walks.
        grid: () => {
          const l = layoutFor(floorRef.current); const out = [];
          for (let z = 0.125; z < PLATE_D; z += 0.25) { let row = ''; for (let x = 0.125; x < PLATE_W; x += 0.25) row += collides(l.colliders, x, z) ? '#' : '.'; out.push(row); }
          return out;
        },
      };
    }

    const storeys = storeyRef.current;
    return () => {
      if (import.meta.env?.DEV) delete window.__WALK__;
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', onResize);
      canvas.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      document.removeEventListener('pointerlockchange', onLockChange);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
      window.removeEventListener('blur', onBlur);
      if (document.pointerLockElement === canvas) document.exitPointerLock();
      storeys.forEach((g) => { scene.remove(g); disposeGroup(g); });
      storeys.clear();
      disposeGroup(shell);
      renderer.dispose();
      if (container.contains(canvas)) container.removeChild(canvas);
      sceneRef.current = null;
    };
  }, [building, floors, layoutFor]);

  useEffect(() => { hudRef.current = hud; }, [hud]);

  // Changing floor: ride there, and show this storey in full with the ones
  // just above and below drawn faintly through the glass slabs.
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    const prev = floorRef.current;
    floorRef.current = clampedIdx;
    const p = player.current;
    const layout = layoutFor(clampedIdx);
    if (prev !== clampedIdx) {
      const to = floorBase(clampedIdx) + SLAB_T + EYE_H;
      const climbed = stairArrival.current;
      stairArrival.current = null;
      if (climbed !== null && layout.stairs.length) {
        // Came up the stairs: step out at the bottom of this floor's flight,
        // the same staircase if it exists here.
        const st = layout.stairs.find((q) => q.label === climbed) || layout.stairs[0];
        p.x = st.entry.x; p.z = st.entry.z;
        ride.current = { from: p.eyeY, to, t0: performance.now(), dur: 250 };
      } else {
        [p.x, p.z] = nearestFree(layout.colliders, p.x, p.z);
        ride.current = { from: p.eyeY, to, t0: performance.now(), dur: Math.min(2600, 700 + Math.abs(clampedIdx - prev) * 90) };
        setHud((h) => ({ ...h, riding: floors[clampedIdx]?.label || `Floor ${clampedIdx}` }));
      }
    }
    const want = new Map();
    for (const fi of [clampedIdx - 1, clampedIdx, clampedIdx + 1]) {
      if (fi >= 0 && fi < floors.length) want.set(fi, fi !== clampedIdx);
    }
    const storeys = storeyRef.current;
    for (const [key, g] of storeys) {
      const [fi, near] = key.split(':');
      if (want.get(Number(fi)) !== (near === '1')) { scene.remove(g); disposeGroup(g); storeys.delete(key); }
    }
    for (const [fi, near] of want) {
      const key = `${fi}:${near ? 1 : 0}`;
      if (!storeys.has(key)) {
        const g = buildStorey(layoutFor(fi), fi, near);
        scene.add(g);
        storeys.set(key, g);
      }
    }
  }, [clampedIdx, floors, layoutFor, building]);

  const floor = floors[clampedIdx];
  const meta = floorKind(building, floor, clampedIdx, totalFloors);
  const ulpin = floor?.ulpin || floor?.canonical_rid || getFloorULPIN(building, clampedIdx);
  const accent = meta.color;

  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 140, background: '#050505' }}>
      <div ref={mountRef} style={{ position: 'absolute', inset: 0, cursor: hud.locked ? 'none' : 'grab' }} />

      {/* Title, under the Back button */}
      <div style={{ position: 'absolute', top: 108, left: 24, zIndex: 150, pointerEvents: 'none' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ fontSize: 10, fontWeight: 800, letterSpacing: '2px', color: '#e5e5e5', textTransform: 'uppercase', fontFamily: "'JetBrains Mono', monospace" }}>
            First-Person Walk
          </span>
          <span style={{ fontSize: 9, padding: '1px 6px', borderRadius: 4, background: 'rgba(229, 229, 229, 0.15)', color: '#e5e5e5', border: '1px solid rgba(229, 229, 229, 0.35)', fontWeight: 700 }}>
            INVENTED ROOMS, NOT A SURVEY
          </span>
        </div>
        <div style={{ fontSize: 16, fontWeight: 700, color: '#fafafa', marginTop: 3 }}>{building.name}</div>
      </div>

      {/* Where you are */}
      <div style={{
        position: 'absolute', top: 20, left: '50%', transform: 'translateX(-50%)', zIndex: 150,
        display: 'flex', alignItems: 'center', gap: 10, padding: '7px 14px', borderRadius: 10,
        background: 'rgba(10, 10, 10, 0.85)', border: `1px solid ${accent}66`, backdropFilter: 'blur(16px)',
        pointerEvents: 'none', whiteSpace: 'nowrap',
      }}>
        <span style={{ width: 8, height: 8, borderRadius: '50%', background: accent, boxShadow: `0 0 8px ${accent}` }} />
        <span style={{ fontSize: 12.5, fontWeight: 700, color: '#fafafa' }}>{floor?.label || `Floor ${clampedIdx}`}</span>
        <span style={{ fontSize: 11, color: '#a3a3a3' }}>·</span>
        <span style={{ fontSize: 12, color: hud.room ? '#e5e5e5' : '#737373' }}>{hud.room ? hud.room.label : 'Open floor'}</span>
        {hud.room?.area ? <span style={{ fontSize: 10.5, color: '#737373' }}>{hud.room.area} m²</span> : null}
        <span style={{ fontSize: 10, color: '#e5e5e5', fontFamily: "'JetBrains Mono', monospace" }}>{ulpin}</span>
      </div>

      {/* Crosshair */}
      <div style={{ position: 'absolute', left: '50%', top: '50%', width: 14, height: 14, marginLeft: -7, marginTop: -7, zIndex: 150, pointerEvents: 'none' }}>
        <div style={{ position: 'absolute', left: 6, top: 0, width: 2, height: 14, background: 'rgba(248,250,252,0.7)' }} />
        <div style={{ position: 'absolute', top: 6, left: 0, height: 2, width: 14, background: 'rgba(248,250,252,0.7)' }} />
      </div>

      {/* Lift / stairs prompt */}
      {hud.near && !hud.riding && (
        <div style={{
          position: 'absolute', left: '50%', top: '58%', transform: 'translateX(-50%)', zIndex: 150,
          padding: '8px 14px', borderRadius: 10, background: 'rgba(10, 10, 10, 0.88)', border: '1px solid rgba(229, 229, 229,0.5)',
          color: '#e5e5e5', fontSize: 12, display: 'flex', gap: 12, alignItems: 'center',
        }}>
          <span style={{ color: '#e5e5e5', fontWeight: 700 }}>{hud.near.kind === 'lift' ? 'Lift' : 'Stairs · walk up, or'}</span>
          <button type="button" disabled={clampedIdx >= totalFloors - 1} onClick={() => doFloorChange(clampedIdx + 1)} style={promptBtn}>
            <kbd style={kbd}>E</kbd> Up
          </button>
          <button type="button" disabled={clampedIdx <= 0} onClick={() => doFloorChange(clampedIdx - 1)} style={promptBtn}>
            <kbd style={kbd}>Q</kbd> Down
          </button>
        </div>
      )}

      {/* Lift ride */}
      {hud.riding && (
        <div style={{
          position: 'absolute', left: '50%', top: '40%', transform: 'translate(-50%, -50%)', zIndex: 150,
          padding: '10px 18px', borderRadius: 12, background: 'rgba(10, 10, 10, 0.8)', border: '1px solid rgba(229, 229, 229,0.5)',
          color: '#fafafa', fontSize: 14, fontWeight: 700, pointerEvents: 'none',
        }}>
          <span style={{ color: '#e5e5e5', marginRight: 8 }}>Lift</span>{hud.riding}
        </div>
      )}

      {/* Minimap */}
      <div style={{
        position: 'absolute', left: 24, bottom: 24, zIndex: 150, padding: 8, borderRadius: 12,
        background: 'rgba(10, 10, 10, 0.85)', border: '1px solid rgba(229, 229, 229, 0.3)', backdropFilter: 'blur(16px)',
      }}>
        <div style={{ fontSize: 9, fontWeight: 800, letterSpacing: '1.5px', color: '#737373', marginBottom: 6, fontFamily: "'JetBrains Mono', monospace" }}>
          FLOOR PLAN · {clampedIdx + 1}/{totalFloors}
        </div>
        <canvas ref={miniRef} width={240} height={Math.round(240 * (PLATE_D + 2) / (PLATE_W + 2))} style={{ display: 'block' }} />
      </div>

      {/* Controls */}
      <div style={{
        position: 'absolute', left: '50%', bottom: 24, transform: 'translateX(-50%)', zIndex: 150,
        display: 'flex', gap: 14, alignItems: 'center', padding: '8px 14px', borderRadius: 10,
        background: 'rgba(10, 10, 10, 0.85)', border: '1px solid rgba(255,255,255,0.1)', color: '#a3a3a3', fontSize: 11,
        pointerEvents: 'none', whiteSpace: 'nowrap',
      }}>
        <span style={{ color: '#e5e5e5' }}>{hud.locked ? 'Esc releases the mouse' : 'Click to look around, or drag'}</span>
        <span><kbd style={kbd}>W</kbd><kbd style={kbd}>A</kbd><kbd style={kbd}>S</kbd><kbd style={kbd}>D</kbd> walk</span>
        <span><kbd style={kbd}>Shift</kbd> run</span>
        <span><kbd style={kbd}>E</kbd>/<kbd style={kbd}>Q</kbd> up/down at lift or stairs</span>
        <span><kbd style={kbd}>PgUp</kbd>/<kbd style={kbd}>PgDn</kbd> any floor</span>
      </div>
    </div>
  );
}

const kbd = {
  display: 'inline-block', minWidth: 16, padding: '1px 5px', marginRight: 3, borderRadius: 4,
  border: '1px solid #404040', background: '#171717', color: '#e5e5e5', fontSize: 10,
  fontFamily: "'JetBrains Mono', monospace", textAlign: 'center',
};
const promptBtn = {
  display: 'inline-flex', alignItems: 'center', gap: 4, padding: '3px 8px', borderRadius: 6,
  border: '1px solid #404040', background: 'transparent', color: '#e5e5e5', fontSize: 11.5, cursor: 'pointer',
};
