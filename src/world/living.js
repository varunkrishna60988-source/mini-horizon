import * as THREE from 'three';
import { ROUTE_CURV, RING, ROUTE_LENGTH, DS, pointAtS } from '../game/route.js';
import { roadYAtS } from '../game/terrain.js';
import { CROSS_STREETS, CITY_S_END } from '../game/layout.js';
import { signalStateAt } from '../game/trafficLogic.js';
import { mergeColoured, makeInstanced, mulberry32 } from './utils.js';
import { vehicleGeometry, pedestrianGeometry, PED_PALETTES } from './livingModels.js';

// ============================================================================
// The living city: signal-controlled mid-block pedestrian crossings with
// red/amber/green lenses for both approaches, AI traffic circulating the whole
// loop (obeying signals, slowing for bends, following each other and yielding
// to the player), and pedestrians strolling the city pavements.
// Signals and pedestrians are batched (one merged mesh + one instanced lens
// mesh per signal set, one instanced mesh per pedestrian outfit) so the whole
// system costs only a handful of draw calls.
// ============================================================================

const L = ROUTE_LENGTH;
const PAVE_H = 0.12;
const STOP_LINE = 4.3; // stop line offset from the crossing centre (matches the road paint)
const wrapS = (s) => { let v = s % L; if (v < 0) v += L; return v; };

// Curve speed limits are static: precompute the 14-sample look-ahead minimum once for both
// directions instead of scanning ROUTE_CURV for every car on every frame.
const CURV_FWD = new Float32Array(RING + 1);
const CURV_REV = new Float32Array(RING + 1);
{
  for (let i = 0; i <= RING; i++) {
    let bf = Infinity, br = Infinity;
    for (let k = 0; k <= 14; k++) {
      const curv = Math.abs(ROUTE_CURV[Math.max(0, Math.min(RING, i + k))]);
      if (curv > 0.0006) {
        const vc = Math.sqrt(3.1 / curv);
        const vNow = Math.sqrt(vc * vc + 2 * 3.0 * (k * DS));
        if (vNow < bf) bf = vNow;
      }
      const curvR = Math.abs(ROUTE_CURV[Math.max(0, Math.min(RING, i - k))]);
      if (curvR > 0.0006) {
        const vc = Math.sqrt(3.1 / curvR);
        const vNow = Math.sqrt(vc * vc + 2 * 3.0 * (k * DS));
        if (vNow < br) br = vNow;
      }
    }
    CURV_FWD[i] = bf;
    CURV_REV[i] = br;
  }
}

const LENS_KEYS = ['r', 'a', 'g'];
const LENS_Y = { r: 0.39, a: 0, g: -0.39 };
const LENS_COLORS = {
  r: { on: [2.5, 0.16, 0.07], off: [0.028, 0.005, 0.004] },
  a: { on: [2.6, 1.45, 0.10], off: [0.028, 0.017, 0.003] },
  g: { on: [0.06, 2.3, 0.78], off: [0.003, 0.02, 0.011] },
};
const ASPECT_KEY = { red: 'r', amber: 'a', green: 'g' };

const CAR_COLORS = ['#d9dde2', '#1e2a3a', '#8e2026', '#2f6590', '#d8b23c', '#3d4b42', '#b7b2a8', '#6a2c5e', '#287f88', '#c9c9c9', '#e7e2d6', '#454b55'];
const BUS_COLORS = ['#2f8a7a', '#b33f3f', '#3b6ea5'];

export function createLivingCity(colliders) {
  const root = new THREE.Group();
  root.name = 'living';
  const rand = mulberry32(77031);
  let simTime = 0;
  let night = 0;

  // ------------------------------------------------------------------ traffic signals (batched)
  const sigStatic = [];
  const lensData = [];
  const signals = [];

  function addSignalPole(s, lat, forward, sigIndex) {
    const p = pointAtS(s, lat);
    const yBase = roadYAtS(s) + PAVE_H;
    const baseM = new THREE.Matrix4().compose(
      new THREE.Vector3(p.x, yBase, p.z),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(0, p.heading, 0)),
      new THREE.Vector3(1, 1, 1)
    );
    const armDir = forward ? 1 : -1; // pole on the left kerb, arm reaching over the approach lane
    const add = (geo, color, x, y, z, rx = 0, ry = 0, rz = 0) => {
      const m = new THREE.Matrix4().compose(
        new THREE.Vector3(x, y, z),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')),
        new THREE.Vector3(1, 1, 1)
      );
      m.premultiply(baseM);
      sigStatic.push({ geo, color, matrix: m });
    };
    add(new THREE.CylinderGeometry(0.085, 0.12, 5.6, 10), '#4b545c', 0, 2.8, 0);
    add(new THREE.CylinderGeometry(0.2, 0.25, 0.36, 10), '#24292e', 0, 0.18, 0);
    add(new THREE.CylinderGeometry(0.055, 0.07, 3.35, 8), '#4b545c', armDir * 1.675, 5.18, 0, 0, 0, Math.PI / 2);
    add(new THREE.CylinderGeometry(0.04, 0.04, 2.0, 6), '#4b545c', armDir * 0.82, 4.52, 0, 0, 0, armDir * 0.9);
    add(new THREE.BoxGeometry(0.16, 0.24, 0.1), '#24292e', 0, 1.25, 0.12); // push-button box
    const hx = armDir * 2.98, hy = 4.66, hry = forward ? 0 : Math.PI;
    add(new THREE.BoxGeometry(0.70, 1.54, 0.07), '#0e1114', hx, hy, -0.02, 0, hry, 0);
    add(new THREE.BoxGeometry(0.46, 1.26, 0.32), '#24292e', hx, hy, 0.08, 0, hry, 0);
    const lenses = {};
    const v = new THREE.Vector3();
    for (const key of LENS_KEYS) {
      const ly = hy + LENS_Y[key];
      add(new THREE.BoxGeometry(0.36, 0.05, 0.30), '#1a1e22', hx, ly + 0.16, 0.31, 0, hry, 0);
      v.set(hx, ly, 0.245).applyMatrix4(baseM);
      lenses[key] = lensData.length;
      lensData.push({ x: v.x, y: v.y, z: v.z, ry: p.heading + hry, sig: sigIndex, which: forward ? 'fwd' : 'rev' });
    }
    colliders.addCircle(p.x, p.z, 0.32);
    return { lenses, last: '' };
  }

  for (const c of CROSS_STREETS) {
    const idx = signals.length;
    const sg = {
      id: c.id, s: c.s, offset: c.offset,
      fwd: addSignalPole(c.s - 5.0, -6.05, true, idx),
      rev: addSignalPole(c.s + 5.0, 6.05, false, idx),
      state: null,
    };
    signals.push(sg);
  }

  {
    const sigMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.4, envMapIntensity: 0.7 });
    const sigMesh = new THREE.Mesh(mergeColoured(sigStatic), sigMat);
    sigMesh.castShadow = true;
    root.add(sigMesh);
  }
  const lensMesh = new THREE.InstancedMesh(
    new THREE.CircleGeometry(0.125, 18),
    new THREE.MeshBasicMaterial({ color: 0xffffff }),
    lensData.length
  );
  {
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
    lensData.forEach((d, i) => {
      q.setFromEuler(e.set(0, d.ry, 0));
      m.compose(new THREE.Vector3(d.x, d.y, d.z), q, new THREE.Vector3(1, 1, 1));
      lensMesh.setMatrixAt(i, m);
      lensMesh.setColorAt(i, new THREE.Color(0.02, 0.02, 0.02));
    });
    lensMesh.instanceMatrix.needsUpdate = true;
    lensMesh.computeBoundingSphere();
    root.add(lensMesh);
  }
  const tmpCol = new THREE.Color();
  function applyHead(h, aspect) {
    if (h.last === aspect) return;
    h.last = aspect;
    const active = ASPECT_KEY[aspect];
    const kb = 0.86 + 0.32 * night;
    for (const k of LENS_KEYS) {
      const c = LENS_COLORS[k];
      if (k === active) tmpCol.setRGB(c.on[0] * kb, c.on[1] * kb, c.on[2] * kb);
      else tmpCol.setRGB(c.off[0], c.off[1], c.off[2]);
      lensMesh.setColorAt(h.lenses[k], tmpCol);
    }
    lensMesh.instanceColor.needsUpdate = true;
  }
  function updateSignals() {
    for (const sg of signals) {
      const st = signalStateAt(simTime, sg.offset);
      if (!sg.state || sg.state.fwd !== st.fwd) applyHead(sg.fwd, st.fwd);
      if (!sg.state || sg.state.rev !== st.rev) applyHead(sg.rev, st.rev);
      sg.state = st;
    }
  }
  updateSignals();

  // kerb bollards guarding each crossing mouth
  {
    const parts = [
      { geo: new THREE.CylinderGeometry(0.075, 0.095, 0.85, 8), color: '#2d3338', matrix: new THREE.Matrix4().makeTranslation(0, 0.425, 0) },
      { geo: new THREE.CylinderGeometry(0.085, 0.085, 0.14, 8), color: '#f2c230', matrix: new THREE.Matrix4().makeTranslation(0, 0.62, 0) },
      { geo: new THREE.SphereGeometry(0.085, 8, 6), color: '#3a4148', matrix: new THREE.Matrix4().makeTranslation(0, 0.87, 0) },
    ];
    const bGeo = mergeColoured(parts);
    const bMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.35, envMapIntensity: 0.5 });
    const items = [];
    for (const c of CROSS_STREETS) {
      for (const ds of [-3.0, 3.0]) {
        for (const lat of [-5.45, 5.45]) {
          const s = c.s + ds;
          const p = pointAtS(s, lat);
          items.push({ x: p.x, y: roadYAtS(s) + PAVE_H, z: p.z });
          colliders.addCircle(p.x, p.z, 0.14);
        }
      }
    }
    root.add(makeInstanced(bGeo, bMat, items, { shadow: true, receive: true }));
  }

  // ------------------------------------------------------------------ AI traffic
  const carBodyMat = new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 0.42, metalness: 0.22, envMapIntensity: 0.9,
  });
  const carLightMat = new THREE.MeshBasicMaterial({ vertexColors: true, color: new THREE.Color(0.95, 0.95, 0.95) });
  const TRAFFIC = [];
  const geoCache = new Map();
  // Graphics-driven culling: vehicles beyond `carCull` metres are not drawn (they still drive
  // and keep their colliders, so traffic behaviour and collisions are unchanged); only cars
  // near the shadow-casting range receive the shadow pass.
  let carCull = 260;
  let carCull2 = carCull * carCull;
  let carShadowDist2 = 72 * 72;
  // Phones pose pedestrians at 30 Hz instead of 60 Hz (their instanced matrices are tiny on a
  // small screen, so the halved CPU matrix work is invisible). Traffic stays per-frame.
  let mobilePeds = false;
  let pedAccum = 0;
  function setQuality(profile) {
    if (!profile) return;
    carCull = profile.carCull || 260;
    carCull2 = carCull * carCull;
    carShadowDist2 = Math.min(96, Math.max(48, carCull * 0.4)) ** 2;
    mobilePeds = !!profile.mobile;
    pedAccum = 0;
  }

  // City cars patrol the whole city street and respawn at its ends (out of sight behind the last
  // crossing); the rest patrol the remaining loop so traffic never drains out of the city.
  const CITY_LO = 14;
  const CITY_HI = CITY_S_END + 40;
  const LOOP_LO = CITY_S_END + 70;
  const LOOP_HI = L - 16;

  function spawnCar(dir, s, type, color, cruise, cityCar) {
    const key = type + '|' + color;
    if (!geoCache.has(key)) geoCache.set(key, vehicleGeometry(type, color));
    const geo = geoCache.get(key);
    const grp = new THREE.Group();
    const body = new THREE.Mesh(geo.body, carBodyMat);
    body.castShadow = true; body.receiveShadow = true;
    grp.add(body);
    grp.add(new THREE.Mesh(geo.lights, carLightMat));
    root.add(grp);
    const car = {
      id: TRAFFIC.length, dir, s: wrapS(s),
      lo: cityCar ? CITY_LO : LOOP_LO, hi: cityCar ? CITY_HI : LOOP_HI,
      city: !!cityCar, speed: cruise * 0.7, cruise,
      type, radius: geo.radius, length: geo.length, grp, body, x: 0, z: 0,
    };
    TRAFFIC.push(car);
    return car;
  }

  {
    let buses = 0;
    const pickType = () => {
      const r = rand();
      if (r < 0.06 && buses < 2) { buses++; return 'bus'; }
      if (r < 0.24) return 'taxi';
      if (r < 0.5) return 'hatch';
      if (r < 0.68) return 'van';
      return 'sedan';
    };
    const mkColor = (type) => {
      if (type === 'taxi') return '#f2c230';
      if (type === 'bus') return BUS_COLORS[buses % BUS_COLORS.length];
      return CAR_COLORS[Math.floor(rand() * CAR_COLORS.length)];
    };
    // eight cars each way through the city street, plus more around the rest of the loop
    const fwdS = [72, 168, 292, 430, 590, 718, 858, 1004];
    const revS = [126, 208, 352, 520, 650, 792, 934, 1066];
    const nRestF = 7, nRestR = 5;
    const spanF = L - 1420, spanR = L - 1520;
    for (let k = 0; k < nRestF; k++) fwdS.push(1300 + ((k + 0.5) / nRestF) * spanF + (rand() - 0.5) * 140);
    for (let k = 0; k < nRestR; k++) revS.push(1340 + ((k + 0.5) / nRestR) * spanR + (rand() - 0.5) * 150);
    fwdS.forEach((s, k) => {
      const type = pickType();
      spawnCar(1, s, type, mkColor(type), 10.4 + rand() * 2.2, k < 8);
    });
    revS.forEach((s, k) => {
      const type = pickType();
      spawnCar(-1, s, type, mkColor(type), 10.2 + rand() * 2.2, k < 8);
    });
  }
  const laneOf = (dir) => (dir > 0 ? -1.78 : 1.78);
  // Same-direction follow lists: each car only checks vehicles sharing its lane direction.
  const TRAFFIC_FWD = TRAFFIC.filter((c) => c.dir > 0);
  const TRAFFIC_REV = TRAFFIC.filter((c) => c.dir < 0);
  const spt = {}; // scratch route point (never retained)

  // dynamic colliders: two circles per vehicle so the player can actually bump into traffic
  const hasDynamic = !!(colliders && colliders.setDynamic);
  if (hasDynamic) {
    for (const car of TRAFFIC) {
      colliders.setDynamic(car.id * 2, 0, 0, 1);
      colliders.setDynamic(car.id * 2 + 1, 0, 0, 1);
      colliders.clearDynamic(car.id * 2);
      colliders.clearDynamic(car.id * 2 + 1);
    }
  }

  // ------------------------------------------------------------------ pedestrians (instanced per outfit)
  const pedGeos = PED_PALETTES.map((pal) => pedestrianGeometry(pal));
  const pedMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0.02, envMapIntensity: 0.35 });
  const peds = [];
  function addPed(mode, s, lat, dir, palette, speed) {
    const ped = {
      mode, s, lat, dir, speed: speed || 1.1, phase: rand() * 6.28,
      palette: ((palette % pedGeos.length) + pedGeos.length) % pedGeos.length,
      face: 1, inst: null, idx: 0, x: 0, z: 0,
    };
    peds.push(ped);
    return ped;
  }
  // walkers strolling along both pavements of the city street
  for (let k = 0; k < 18; k++) {
    const side = k % 2 === 0 ? 1 : -1;
    const s = 18 + ((k * 59.7 + 11) % (CITY_S_END - 40));
    addPed('walk', s, side * (6.85 + rand() * 1.75), k % 3 === 0 ? -1 : 1, k, 1.0 + rand() * 0.55);
  }
  // window shoppers and idlers facing the street / landmarks
  const IDLE_SPOTS = [[96, -7.6, 1], [270, 7.4, -1], [452, -7.2, 1], [486, -7.9, 1], [612, -7.4, 1], [764, 7.3, -1], [880, 7.6, -1], [1016, -7.3, 1]];
  IDLE_SPOTS.forEach(([s, lat, face], k) => {
    const ped = addPed('idle', s, lat, 1, k + 3, 0);
    ped.face = face;
  });
  // commuters waiting on the kerb at every signalised crossing
  for (const c of CROSS_STREETS) {
    for (const side of [-1, 1]) {
      const ped = addPed('wait', c.s + side * 1.8 + (rand() - 0.5) * 1.2, -side * 5.55, -side, Math.floor(rand() * 8), 0);
      ped.face = side;
    }
  }
  const pedInstances = [];
  // Static pedestrians (idlers / kerb waiters) stay at a fixed place: cache their world pose
  // once so the per-frame posing loop never re-queries the route or road height for them.
  for (const ped of peds) {
    const p = pointAtS(ped.s, ped.lat, spt);
    ped.bx = p.x; ped.bz = p.z;
    ped.bheading = p.heading;
    ped.by = roadYAtS(ped.s) + PAVE_H;
  }
  for (let p = 0; p < pedGeos.length; p++) {
    const members = peds.filter((q) => q.palette === p);
    if (!members.length) continue;
    const inst = new THREE.InstancedMesh(pedGeos[p], pedMat, members.length);
    inst.castShadow = true;
    inst.receiveShadow = true;
    inst.frustumCulled = false;
    members.forEach((ped, i) => { ped.inst = inst; ped.idx = i; });
    root.add(inst);
    pedInstances.push(inst);
  }

  // ------------------------------------------------------------------ per-frame simulation
  const tmpFocus = { x: 0, z: 0 };
  const sptPed = {};
  let focusSeen = false;
  const pM = new THREE.Matrix4(), pQ = new THREE.Quaternion(), pE = new THREE.Euler(), pV = new THREE.Vector3();
  const pOne = new THREE.Vector3(1, 1, 1);
  function posePedAt(ped, x, y, z, ry, rz, bob) {
    pV.set(x, y + bob, z);
    pQ.setFromEuler(pE.set(0, ry, rz));
    pM.compose(pV, pQ, pOne);
    ped.inst.setMatrixAt(ped.idx, pM);
    ped.x = x; ped.z = z;
  }

  const camPos = { x: 0, y: 0, z: 0 };
  function update(dt, camera = null, focus = null) {
    if (!(dt > 0)) return;
    if (dt > 0.1) dt = 0.1;
    simTime += dt;
    updateSignals();

    // ---------------- AI traffic
    focusSeen = !!(focus && typeof focus.x === 'number');
    if (focusSeen) { tmpFocus.x = focus.x; tmpFocus.z = focus.z; }
    if (camera && camera.position) {
      camPos.x = camera.position.x; camPos.y = camera.position.y; camPos.z = camera.position.z;
    } else {
      camPos.x = tmpFocus.x; camPos.y = 0; camPos.z = tmpFocus.z;
    }

    for (const car of TRAFFIC) {
      let target = car.cruise;
      let stopD = Infinity; // nearest hard obstacle gap: guarantees cars never overshoot a stop line
      let sigD = Infinity; // distance to a signal/player obstacle (speed must not build up while closing in)

      // curve speed limit, looking a short way ahead so cars brake before the bends
      const i0 = Math.max(0, Math.min(RING, Math.floor(car.s / DS)));
      const curveLimit = car.dir > 0 ? CURV_FWD[i0] : CURV_REV[i0];
      if (curveLimit < target) target = curveLimit;

      // traffic signals (stop line is STOP_LINE metres before/after the crossing centre)
      for (const sg of signals) {
        const st = sg.state;
        if (!st) continue;
        let d, asp;
        if (car.dir > 0) {
          d = wrapS(sg.s - STOP_LINE - car.length * 0.5 - 0.55 - car.s);
          asp = st.fwd;
        } else {
          d = wrapS(car.s - (sg.s + STOP_LINE + car.length * 0.5 + 0.55));
          asp = st.rev;
        }
        if (d > 90 || asp === 'green') continue;
        // amber: commit if already too close to stop within comfortable braking
        if (asp === 'amber' && d * 2 * 5.5 < car.speed * car.speed + 1) continue;
        // braking profile that arrives at the line with zero speed (0.3 m stand-off, 2.8 m/s^2)
        const vAllow = Math.sqrt(2 * 2.8 * Math.max(0, d - 0.3));
        if (vAllow < target) target = vAllow;
        if (d < stopD) stopD = d;
        if (d < sigD) sigD = d;
      }

      // follow the vehicle ahead in the same lane
      const sameDir = car.dir > 0 ? TRAFFIC_FWD : TRAFFIC_REV;
      for (let oi = 0; oi < sameDir.length; oi++) {
        const other = sameDir[oi];
        if (other === car) continue;
        const gap = car.dir > 0 ? wrapS(other.s - car.s) : wrapS(car.s - other.s);
        if (gap > 70) continue;
        const bd = gap - (car.length + other.length) * 0.5 - 1.25; // bumper gap
        if (bd < stopD) stopD = Math.max(0, bd);
        const vAllowL = Math.sqrt(2 * 3.7 * Math.max(0, bd));
        if (vAllowL < target) target = vAllowL;
        const follow = other.speed + Math.max(0, bd - 1.0) * 0.5;
        if (follow < target) target = follow;
        if (bd < 0.15) target = 0;
      }

      // yield to the player's car sitting in the lane ahead
      const laneLat = laneOf(car.dir);
      if (focusSeen) {
        for (let yi = 0; yi < 2; yi++) {
          const ahead = yi === 0 ? 5.2 : 9.5;
          const q = pointAtS(wrapS(car.s + car.dir * (ahead + car.length * 0.5)), laneLat, spt);
          const dx = tmpFocus.x - q.x, dz = tmpFocus.z - q.z;
          if (dx * dx + dz * dz < 10.5) {
            const yd = Math.max(0, ahead - 5.2);
            target = Math.min(target, yd * 1.3);
            if (yd < stopD) stopD = yd;
            if (yd < sigD) sigD = yd;
          }
        }
      }

      if (target > car.cruise) target = car.cruise;
      if (sigD < 60 && target > car.speed) target = car.speed; // coast up to a stop, never accelerate toward it
      if (stopD <= 0.32) {
        car.speed = 0; // hold at the line / behind the obstacle
      } else {
        if (target >= car.speed) {
          car.speed = Math.min(target, car.speed + Math.min(2.9, 1.2 + (target - car.speed) * 1.1) * dt);
        } else {
          car.speed = Math.max(target, car.speed - Math.min(7.5, (car.speed - target) * 3.0 + 0.5) * dt);
        }
        // hard braking envelope: never carry more speed than can be shed before the obstacle
        if (stopD < Infinity) {
          const vHard = Math.sqrt(2 * 7.0 * Math.max(0, stopD - 0.32));
          if (car.speed > vHard) car.speed = vHard;
        }
        if (car.speed < 0.02 && target <= 0.02) car.speed = 0;
      }

      car.s = wrapS(car.s + car.dir * car.speed * dt);
      if (car.s > car.hi) car.s = car.lo + (car.s - car.hi);
      else if (car.s < car.lo) car.s = car.hi - (car.lo - car.s);
      const p = pointAtS(car.s, laneLat, spt);
      car.x = p.x; car.z = p.z;
      // distance culling (visual only - simulation and colliders above stay fully active)
      const dx = p.x - camPos.x, dz = p.z - camPos.z;
      const d2 = dx * dx + dz * dz;
      if (d2 <= carCull2) {
        if (!car.grp.visible) car.grp.visible = true;
        car.grp.position.set(p.x, roadYAtS(car.s), p.z);
        car.grp.rotation.y = p.heading + (car.dir < 0 ? Math.PI : 0);
        car.body.castShadow = d2 <= carShadowDist2;
      } else if (car.grp.visible) {
        car.grp.visible = false;
        car.body.castShadow = false;
      }

      if (hasDynamic) {
        const off = Math.max(0.3, car.length * 0.5 - car.radius * 0.85);
        const r = car.radius * 0.86;
        for (let k = 0; k < 2; k++) {
          const sgn = k === 0 ? 1 : -1;
          const q = pointAtS(wrapS(car.s + car.dir * off * sgn), laneLat, spt);
          colliders.setDynamic(car.id * 2 + k, q.x, q.z, r);
        }
      }
    }

    // ---------------- pedestrians
    if (mobilePeds) {
      pedAccum += dt;
      if (pedAccum < 1 / 30) return;
      dt = pedAccum;
      pedAccum = 0;
    }
    const lim = CITY_S_END - 9;
    for (const ped of peds) {
      if (ped.mode === 'walk') {
        ped.s += ped.dir * ped.speed * dt;
        if (ped.s > lim) { ped.s = lim; ped.dir = -1; }
        else if (ped.s < 9) { ped.s = 9; ped.dir = 1; }
        ped.phase += dt * (2.6 + ped.speed * 2.3);
        const p = pointAtS(ped.s, ped.lat, sptPed);
        const y = roadYAtS(ped.s) + PAVE_H;
        posePedAt(ped, p.x, y, p.z, p.heading + (ped.dir > 0 ? 0 : Math.PI), Math.sin(ped.phase) * 0.035, Math.abs(Math.sin(ped.phase)) * 0.028);
      } else {
        const look = ped.face > 0 ? -Math.PI / 2 : Math.PI / 2;
        if (ped.mode === 'wait') {
          posePedAt(ped, ped.bx, ped.by, ped.bz, ped.bheading + look + Math.sin(simTime * 0.6 + ped.phase) * 0.12, 0, 0);
        } else {
          posePedAt(ped, ped.bx, ped.by, ped.bz, ped.bheading + look + Math.sin(simTime * 0.35 + ped.phase) * 0.3, Math.sin(simTime * 0.5 + ped.phase) * 0.015, 0);
        }
      }
    }
    for (const inst of pedInstances) inst.instanceMatrix.needsUpdate = true;
  }

  /** 0..1 night factor: headlights and signal lenses brighten after dark. */
  function setNight(k) {
    const v = k < 0 ? 0 : k > 1 ? 1 : k;
    if (Math.abs(v - night) < 0.0005) return;
    night = v;
    carLightMat.color.setRGB(0.92 + 0.9 * v, 0.92 + 0.8 * v, 0.9 + 0.55 * v);
    for (const sg of signals) { sg.fwd.last = ''; sg.rev.last = ''; }
    updateSignals();
    root.userData.night = v;
  }
  updateSignals();
  update(0.0001);

  return { group: root, update, setNight, setQuality, signals, traffic: TRAFFIC, peds };
}
