// Plain-Node tests for the pure game logic (no browser or Three.js needed).
// Run with: npm test

import assert from 'node:assert/strict';
import fs from 'node:fs';

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};

const R = await import('../src/game/route.js');
const T = await import('../src/game/terrain.js');
const { createCar, stepCar, CAR } = await import('../src/game/physics.js');
const { ColliderGrid } = await import('../src/game/colliders.js');
const G = await import('../src/game/gamestate.js');
const S = await import('../src/core/save.js');
const C = await import('../src/core/constants.js');
const GFX = await import('../src/core/graphics.js');

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log('  ok -', name);
}

const idle = { throttle: 0, brake: 0, steer: 0, handbrake: false };
const full = { throttle: 1, brake: 0, steer: 0, handbrake: false };

console.log('route');
test('one continuous closed-loop road, about 11 km, gently sampled', () => {
  assert.ok(R.ROUTE_LENGTH > 10000 && R.ROUTE_LENGTH < 15000, `length ${R.ROUTE_LENGTH}`);
  for (let i = 1; i < R.ROUTE_COUNT; i++) {
    const d = Math.hypot(R.ROUTE_X[i] - R.ROUTE_X[i - 1], R.ROUTE_Z[i] - R.ROUTE_Z[i - 1]);
    assert.ok(Math.abs(d - R.DS) < 0.25, `uneven spacing at ${i}: ${d}`);
  }
  // the last sample lands exactly on the first: there is no dead end, the road loops forever
  assert.ok(Math.hypot(R.ROUTE_X[0] - R.ROUTE_X[R.ROUTE_COUNT - 1], R.ROUTE_Z[0] - R.ROUTE_Z[R.ROUTE_COUNT - 1]) < 0.01);
  // and it is smooth across the seam (no kink in heading)
  assert.ok(Math.abs(R.ROUTE_H[0] - R.ROUTE_H[R.ROUTE_COUNT - 2]) < 0.2);
});
test('curves are smooth: every bend has a radius of at least 30 m', () => {
  assert.ok(R.minTurnRadius() >= 30, `tightest radius ${R.minTurnRadius()}`);
});
test('road is mostly straight with wide sweeping bends: no hairpins, separate legs stay far apart', () => {
  let maxTurn = 0, straight = 0;
  for (let i = 0; i + 75 < R.ROUTE_COUNT; i++) {
    let d = 0;
    for (let k = i; k < i + 75; k++) {
      let a = R.ROUTE_H[k + 1] - R.ROUTE_H[k];
      d += Math.atan2(Math.sin(a), Math.cos(a));
    }
    maxTurn = Math.max(maxTurn, Math.abs(d));
  }
  for (let i = 0; i < R.ROUTE_COUNT - 1; i++) if (Math.abs(R.ROUTE_CURV[i]) < 1 / 600) straight++;
  // the road never doubles back on itself: even the tightest 300 m window turns well under 135 deg
  assert.ok(maxTurn < 2.0, `300 m window turns ${(maxTurn * 57.3).toFixed(0)} deg`);
  // yet the mountain pass still swings through a proper set of sweeping bends
  assert.ok(maxTurn > 0.8, `largest turn over 300 m is only ${(maxTurn * 57.3).toFixed(0)} deg`);
  // and most of the lap is long straight running
  assert.ok(straight > R.ROUTE_COUNT * 0.6, `only ${((straight / R.ROUTE_COUNT) * 100).toFixed(0)}% of the lap is straight`);
  let minSep = Infinity;
  const ring = R.ROUTE_COUNT - 1; // last sample duplicates the first
  for (let i = 0; i < R.ROUTE_COUNT; i += 2)
    for (let j = i + 60; j < R.ROUTE_COUNT; j += 2) {
      // samples that are close along the loop itself (including across the seam) are the same leg
      const along = j - i;
      if (Math.min(along, ring - along) < 60) continue;
      minSep = Math.min(minSep, Math.hypot(R.ROUTE_X[i] - R.ROUTE_X[j], R.ROUTE_Z[i] - R.ROUTE_Z[j]));
    }
  assert.ok(minSep > 100, `legs only ${minSep.toFixed(0)} m apart`);
});
test('nearestRoad finds the centre line, with the right sign for lateral offset', () => {
  const i = 300;
  const h = R.ROUTE_H[i];
  const right = R.nearestRoad(R.ROUTE_X[i] + Math.cos(h) * 3, R.ROUTE_Z[i] - Math.sin(h) * 3, 100);
  assert.ok(Math.abs(right.lateral - 3) < 0.1 && Math.abs(right.d - 3) < 0.1);
  const left = R.nearestRoad(R.ROUTE_X[i] - Math.cos(h) * 4, R.ROUTE_Z[i] + Math.sin(h) * 4, 100);
  assert.ok(Math.abs(left.lateral + 4) < 0.1);
  assert.equal(R.nearestRoad(5000, 5000, 100), null);
});

console.log('terrain');
test('road climbs and falls with grades never above 9%', () => {
  let maxGrade = 0, lo = 1e9, hi = -1e9;
  for (let i = 1; i < R.ROUTE_COUNT; i++) {
    maxGrade = Math.max(maxGrade, Math.abs((T.ROAD_Y[i] - T.ROAD_Y[i - 1]) / R.DS));
    lo = Math.min(lo, T.ROAD_Y[i]);
    hi = Math.max(hi, T.ROAD_Y[i]);
  }
  assert.ok(maxGrade <= 0.09, `grade ${maxGrade}`);
  assert.ok(hi - lo > 100, `only ${(hi - lo).toFixed(0)} m of climb`);
});
test('terrain is flush with the road surface across its whole width (no floating or sunken road)', () => {
  for (let i = 4; i < R.ROUTE_COUNT - 4; i += 2) {
    if (R.BRIDGE[i]) continue;
    const h = R.ROUTE_H[i];
    for (const lat of [-6, -3, 0, 3, 6]) {
      const y = T.terrainHeight(R.ROUTE_X[i] + Math.cos(h) * lat, R.ROUTE_Z[i] - Math.sin(h) * lat);
      assert.ok(Math.abs(y - T.ROAD_Y[i]) < 0.08, `i=${i} lat=${lat} off by ${(y - T.ROAD_Y[i]).toFixed(3)}`);
    }
  }
});
test('cleared road corridor stays below the carriageway along the whole loop', () => {
  let worst = Infinity, at = null;
  for (let i = 4; i < R.ROUTE_COUNT - 4; i += 2) {
    if (R.BRIDGE[i]) continue;
    const h = R.ROUTE_H[i];
    for (const lat of [-6, -3, 0, 3, 6]) {
      const x = R.ROUTE_X[i] + Math.cos(h) * lat, z = R.ROUTE_Z[i] - Math.sin(h) * lat;
      const gap = T.ROAD_Y[i] - T.terrainHeight(x, z, true);
      if (gap < worst) { worst = gap; at = { i, lat }; }
    }
  }
  assert.ok(worst >= 0.05, `terrain only ${worst.toFixed(3)} m below ROAD_Y at i=${at.i} lat=${at.lat}`);
});
test('mountains: large, irregular peaks well above the road', () => {
  let hi = -1e9;
  const seen = new Set();
  for (let x = -800; x <= 800; x += 40)
    for (let z = -1800; z > -3200; z -= 40) {
      const h = T.terrainHeight(x, z);
      hi = Math.max(hi, h);
      seen.add(Math.round(h / 20));
    }
  assert.ok(hi > 320, `highest ${hi.toFixed(0)}`);
  assert.ok(seen.size > 15, 'terrain heights are too uniform');
});
test('both bridges are solid for the car and open valley underneath', () => {
  assert.ok(R.BRIDGE_RUNS.length >= 2, `expected a bridge on each gorge crossing, got ${R.BRIDGE_RUNS.length}`);
  for (const run of R.BRIDGE_RUNS) {
    const mid = Math.round((run.i0 + run.i1) / 2);
    const x = R.ROUTE_X[mid], z = R.ROUTE_Z[mid];
    const deck = T.groundHeight(x, z);
    assert.ok(Math.abs(deck - T.ROAD_Y[mid]) < 1e-3, `deck at ${mid}`);
    assert.ok(deck - T.terrainHeight(x, z) > 20, `gorge only ${(deck - T.terrainHeight(x, z)).toFixed(1)} m below the deck`);
    // beside the deck the ground is the (far lower) valley, so nothing invisible to drive on
    const h = R.ROUTE_H[mid];
    assert.ok(deck - T.groundHeight(x + Math.cos(h) * 12, z - Math.sin(h) * 12) > 15);
    // ramps join with no step
    for (const i of [run.i0 - 1, run.i0, run.i1, run.i1 + 1])
      assert.ok(Math.abs(T.groundHeight(R.ROUTE_X[i], R.ROUTE_Z[i]) - T.ROAD_Y[i]) < 0.05, `step at ${i}`);
  }
});
test('three petrol stations on flat, level forecourts beside the road, one per region', () => {
  assert.equal(T.STATIONS.length, 3);
  assert.deepEqual(T.STATIONS.map((s) => s.zone), ['city', 'mountain', 'plains']);
  for (const st of T.STATIONS) {
    assert.ok(Math.abs(T.gradeAt(Math.round(st.s / R.DS))) < 0.04, `${st.id} too steep`);
    for (const [lx, lz] of [[2.4, 0], [10, 10], [20, -12], [0, 25]]) {
      const w = T.stationToWorld(st, lx, lz);
      assert.ok(Math.abs(T.terrainHeight(w.x, w.z) - T.stationPadY(st, lz)) < 0.05, `${st.id} pad not flat at ${lx},${lz}`);
    }
    const ring = T.stationToWorld(st, 2.4, 0);
    assert.ok(T.stationInRange(ring.x, ring.z), `${st.id} parking spot outside the refuel zone`);
    assert.ok(!T.stationInRange(R.ROUTE_X[Math.round(st.s / R.DS) + 30], R.ROUTE_Z[Math.round(st.s / R.DS) + 30]));
  }
});
test('lap progress wraps round the loop instead of stopping at an end', () => {
  assert.equal(T.journeyProgress(0), 0);
  assert.ok(Math.abs(T.journeyProgress(R.ROUTE_LENGTH / 2) - 0.5) < 1e-6);
  assert.ok(T.journeyProgress(R.ROUTE_LENGTH - 10) > 0.99);
  // crossing the start line starts the next lap at 0, it never pins at 100%
  assert.ok(T.journeyProgress(R.ROUTE_LENGTH) < 0.001);
  assert.ok(T.journeyProgress(R.ROUTE_LENGTH + 12.5) < 0.002);
});
test('terrain queries are fast enough for physics', () => {
  const t0 = Date.now();
  let a = 0;
  for (let k = 0; k < 30000; k++) a += T.groundHeight(-100 + (k % 300), -1500 - (k % 1700));
  assert.ok(Date.now() - t0 < 1500 && Number.isFinite(a), `${Date.now() - t0} ms`);
});

console.log('physics');
test('accelerates forward, caps below max speed', () => {
  const p = T.startPose();
  const car = createCar(p.x, p.z, p.heading);
  for (let i = 0; i < 120 * 12; i++) stepCar(car, full, 1 / 120, {});
  assert.ok(car.forwardSpeed > 20 && car.forwardSpeed <= CAR.maxSpeed + 0.01, `speed ${car.forwardSpeed}`);
});
test('brakes to a stop, then reverses', () => {
  const p = T.startPose();
  const car = createCar(p.x, p.z, p.heading);
  for (let i = 0; i < 120 * 4; i++) stepCar(car, full, 1 / 120, {});
  for (let i = 0; i < 120 * 10; i++) stepCar(car, { throttle: 0, brake: 1, steer: 0, handbrake: false }, 1 / 120, {});
  assert.ok(car.forwardSpeed < -2 && car.forwardSpeed >= -CAR.maxReverse - 0.01, `${car.forwardSpeed}`);
});
test('steering left raises the heading, right lowers it', () => {
  const p = T.startPose();
  const l = createCar(p.x, p.z, p.heading);
  const r = createCar(p.x, p.z, p.heading);
  for (let i = 0; i < 120 * 2; i++) {
    stepCar(l, { throttle: 0.6, brake: 0, steer: 1, handbrake: false }, 1 / 120, {});
    stepCar(r, { throttle: 0.6, brake: 0, steer: -1, handbrake: false }, 1 / 120, {});
  }
  assert.ok(l.heading - p.heading > 0.2 && r.heading - p.heading < -0.2);
});
test('handbrake produces drift and sheds speed', () => {
  const p = T.startPose();
  const a = createCar(p.x, p.z, p.heading);
  const b = createCar(p.x, p.z, p.heading);
  for (let i = 0; i < 120 * 5; i++) { stepCar(a, full, 1 / 120, {}); stepCar(b, full, 1 / 120, {}); }
  let maxLat = 0;
  for (let i = 0; i < 120; i++) {
    stepCar(a, { throttle: 0, brake: 0, steer: 1, handbrake: true }, 1 / 120, {});
    stepCar(b, { throttle: 0, brake: 0, steer: 1, handbrake: false }, 1 / 120, {});
    maxLat = Math.max(maxLat, Math.abs(a.lateralSpeed));
  }
  assert.ok(maxLat > 2 && a.speed < b.speed, `lat ${maxLat}`);
});
test('suspension: body follows a slope smoothly and settles, never sinking into the road', () => {
  const i = 800;
  const car = createCar(R.ROUTE_X[i], R.ROUTE_Z[i], R.ROUTE_H[i]);
  let prevY = car.y, maxJump = 0;
  for (let k = 0; k < 120 * 6; k++) {
    stepCar(car, { throttle: 0.5, brake: 0, steer: 0, handbrake: false }, 1 / 120, {});
    maxJump = Math.max(maxJump, Math.abs(car.y - prevY));
    prevY = car.y;
    assert.ok(car.y >= T.groundHeight(car.x, car.z) - 0.2);
  }
  assert.ok(maxJump < 0.05, `ride height jumped ${maxJump}`);
  assert.ok(Number.isFinite(car.pitch) && Math.abs(car.pitch) < 0.2 && Math.abs(car.roll) < 0.2);
});
test('collision stops the car at a wall', () => {
  const p = T.startPose();
  const grid = new ColliderGrid();
  grid.addBox(p.x, p.z - 80, 30, 2, 0);
  const car = createCar(p.x, p.z, 0);
  for (let i = 0; i < 120 * 15; i++) stepCar(car, full, 1 / 120, { colliders: grid });
  assert.ok(car.z > p.z - 80 + 2 + CAR.bodyRadius + CAR.circleOffset - 0.5, `tunnelled: z=${car.z}`);
  assert.ok(car.speed < 3);
});
test('rotated box and circle colliders push out correctly', () => {
  const grid = new ColliderGrid();
  grid.addBox(0, 0, 3, 1, Math.PI / 4);
  grid.addCircle(20, 20, 2);
  let hits = 0;
  grid.collideCircle(0, 0, 1, () => hits++);
  assert.equal(hits, 1);
  grid.collideCircle(20, 22.5, 1, (nx, nz, pen) => { assert.ok(nz > 0.9 && pen > 0.4); hits++; });
  assert.equal(hits, 2);
});
test('world edges keep the car inside', () => {
  const p = T.startPose();
  const car = createCar(p.x, p.z, Math.PI / 2); // facing -X
  car.vx = -35;
  for (let i = 0; i < 120 * 60; i++) stepCar(car, full, 1 / 120, {});
  assert.ok(car.x >= T.WORLD.xMin - 0.01, `x=${car.x}`);
});
test('a top-speed impact into a barrier never tunnels through it', () => {
  const p = T.startPose();
  const grid = new ColliderGrid();
  const wallZ = p.z - 150;
  grid.addBox(p.x, wallZ, 60, 2, 0); // full-width barrier
  const car = createCar(p.x, p.z, 0);
  car.vx = 0;
  car.vz = -CAR.maxSpeed; // flat out, straight at the wall
  for (let i = 0; i < 120 * 10; i++) stepCar(car, full, 1 / 120, { colliders: grid });
  const clearance = wallZ + 2 + CAR.bodyRadius + CAR.circleOffset - 0.5;
  assert.ok(car.z > clearance, `tunnelled through the barrier: z=${car.z}`);
  assert.ok(car.speed < 12, `still moving at ${car.speed} m/s after impact`);
  assert.ok(Number.isFinite(car.x) && Number.isFinite(car.z), 'car position went non-finite');
});
test('a top-speed impact into a barrier never tunnels through it', () => {
  const p = T.startPose();
  const grid = new ColliderGrid();
  const wallZ = p.z - 150;
  grid.addBox(p.x, wallZ, 60, 2, 0);
  const car = createCar(p.x, p.z, 0);
  // launch at the car's terminal velocity, throttle pinned through the impact
  car.vx = 0;
  car.vz = -CAR.maxSpeed;
  for (let i = 0; i < 120 * 10; i++) stepCar(car, full, 1 / 120, { colliders: grid });
  const clearance = wallZ + 2 + CAR.bodyRadius + CAR.circleOffset - 0.5;
  assert.ok(car.z > clearance, `tunnelled past the barrier: z=${car.z} (limit ${clearance})`);
  assert.ok(car.speed < 10, `still moving at ${car.speed} m/s after the impact`);
  assert.ok(Number.isFinite(car.x) && Number.isFinite(car.z), 'car position went non-finite');
});

console.log('economy');
test('starts with 30 L / 50 L tank and ₹1000 wallet, ₹100 per litre', () => {
  const s = G.newGameState();
  assert.equal(s.fuel, 30);
  assert.equal(C.TANK_CAPACITY, 50);
  assert.equal(s.wallet, 1000);
  assert.equal(C.FUEL_PRICE, 100);
});
test('fuel burns at 30% of the old driving and idle rates (70% slower)', () => {
  const driving = G.newGameState();
  assert.equal(G.consumeFuel(driving, 1000, 1, 0), false);
  // Old full-throttle rate was 0.009 * (0.6 + 0.8) = 0.0126 L/m; new is 0.00378 L/m.
  assert.ok(Math.abs((30 - driving.fuel) - 3.78) < 1e-9, `full throttle used ${30 - driving.fuel} L`);

  const coasting = G.newGameState();
  G.consumeFuel(coasting, 1000, 0, 0);
  // Old coasting rate was 0.009 * 0.6 = 0.0054 L/m; new is 0.00162 L/m.
  assert.ok(Math.abs((30 - coasting.fuel) - 1.62) < 1e-9, `coasting used ${30 - coasting.fuel} L`);

  const idling = G.newGameState();
  G.consumeFuel(idling, 0, 0, 1000);
  // Old idle rate was 0.002 L/s; new is 0.0006 L/s.
  assert.ok(Math.abs((30 - idling.fuel) - 0.6) < 1e-9, `idling used ${30 - idling.fuel} L`);
});
test('fuel burns with distance and runs out exactly at zero', () => {
  const s = G.newGameState();
  let dry = false;
  for (let i = 0; i < 100000 && !dry; i++) dry = G.consumeFuel(s, 0.5, 1, 1 / 60);
  assert.ok(dry && s.fuel === 0 && !G.engineHasFuel(s));
});
test('refuelling charges exactly ₹100/L and respects the tank limit', () => {
  const s = G.newGameState();
  s.wallet = 5000;
  let guard = 0, last;
  while ((last = G.pumpFuel(s, 1 / 60)).reason === 'pumping' && guard++ < 10000);
  assert.equal(last.reason, 'full');
  assert.equal(s.fuel, 50);
  assert.ok(Math.abs(s.wallet - 3000) < 1e-6 && Math.abs(s.spent - 2000) < 1e-6);
});
test('refuelling stops when the wallet runs out and never goes negative', () => {
  const s = G.newGameState();
  let guard = 0, last;
  while ((last = G.pumpFuel(s, 1 / 60)).reason === 'pumping' && guard++ < 10000);
  assert.equal(last.reason, 'broke');
  assert.ok(Math.abs(s.fuel - 40) < 1e-6 && s.wallet === 0);
});
test('roadside rescue only works on an empty tank', () => {
  const s = G.newGameState();
  assert.equal(G.roadsideRescue(s), false);
  s.fuel = 0;
  assert.equal(G.roadsideRescue(s), true);
  assert.equal(s.fuel, C.EMERGENCY_FUEL);
});

console.log('location rewards');
const ZONE_Z = { city: 100, coastal: -1300, forest: -1650, mountain: -2400, desert: -4000 };
test('the five regions (city, coast, forest, mountain, desert) cover the whole loop', () => {
  const seen = new Set();
  for (let i = 0; i < R.ROUTE_COUNT; i += 4) {
    const loc = G.locationAt(R.ROUTE_X[i], R.ROUTE_Z[i]);
    assert.ok(loc, `no region at route sample ${i}`);
    assert.ok(loc.name && loc.name.length > 1);
    seen.add(loc.id);
  }
  assert.deepEqual([...seen].sort(), ['city', 'coastal', 'desert', 'forest', 'mountain']);
  for (const [id, z] of Object.entries(ZONE_Z)) {
    assert.equal(G.locationAt(0, z).id, id, `z=${z} should be ${id}`);
  }
});
test('first entry into each region pays ₹1,000 and never pays twice', () => {
  const s = G.newGameState();
  s.wallet = 1000;
  assert.deepEqual(s.discovered, []);
  let paid = 0;
  for (const z of Object.values(ZONE_Z)) {
    const r = G.discoverLocation(s, 0, z);
    assert.ok(r, `no reward at z=${z}`);
    assert.equal(r.reward, 1000);
    paid += 1000;
    assert.equal(s.wallet, 1000 + paid);
  }
  assert.equal(s.wallet, 6000);
  assert.equal(s.discovered.length, 5);
  // entering the same regions again (either leg, any x) pays nothing
  for (const z of Object.values(ZONE_Z).reverse()) {
    assert.equal(G.discoverLocation(s, 640, z), null);
  }
  assert.equal(s.wallet, 6000);
  assert.equal(s.discovered.length, 5);
});

console.log('save / load');
test('round trip through LocalStorage', () => {
  const s = G.newGameState();
  s.fuel = 12.5; s.wallet = 640; s.cameraMode = 'first';
  s.discovered = ['mountain', 'city'];
  const p = T.startPose();
  assert.equal(S.saveGame(s, createCar(p.x, p.z, 0.4)), true);
  const loaded = S.loadGame();
  assert.equal(loaded.state.fuel, 12.5);
  assert.equal(loaded.state.wallet, 640);
  assert.equal(loaded.state.cameraMode, 'first');
  assert.deepEqual(loaded.state.discovered, ['city', 'mountain']); // persisted, stable order
  assert.equal(G.discoverLocation(loaded.state, 0, -2400), null, 'a saved discovery must not pay again');
  assert.ok(Math.abs(loaded.pos.x - p.x) < 1e-3 && Math.abs(loaded.pos.z - p.z) < 1e-3 && loaded.pos.heading === 0.4);
});
test('corrupt, hostile and old-world saves are rejected or sanitised', () => {
  store.set(C.SAVE_KEY, '{not json');
  assert.equal(S.loadGame(), null);
  store.set(C.SAVE_KEY, JSON.stringify({ fuel: 9999, wallet: -50, car: { x: 'a', z: 1e9, heading: NaN } }));
  const l = S.loadGame();
  assert.equal(l.state.fuel, 50);
  assert.equal(l.state.wallet, 0);
  assert.equal(l.pos.z, T.WORLD.zStart);
  assert.deepEqual(l.state.discovered, []);
  // unknown / duplicated region ids in a save are dropped
  store.set(C.SAVE_KEY, JSON.stringify({ fuel: 10, wallet: 100, discovered: ['city', 'city', 'atlantis', 7, null], car: { x: 0, z: 0, heading: 0 } }));
  assert.deepEqual(S.loadGame().state.discovered, ['city']);
  S.clearSave();
  assert.equal(S.hasSave(), false);
  assert.ok(C.SAVE_KEY.endsWith('v2'), 'old v1 saves from the previous map must not load');
});
test('settings persist and fall back to defaults', () => {
  assert.deepEqual(S.loadSettings(), C.DEFAULT_SETTINGS);
  assert.equal(C.DEFAULT_SETTINGS.quality, 'auto');
  for (const q of ['auto', 'low', 'medium', 'high', 'ultra']) {
    S.saveSettings({ ...C.DEFAULT_SETTINGS, units: 'mph', quality: q, masterVolume: 0.2 });
    const s = S.loadSettings();
    assert.equal(s.units, 'mph');
    assert.equal(s.quality, q);
    assert.equal(s.masterVolume, 0.2);
  }
  S.saveSettings({ ...C.DEFAULT_SETTINGS, quality: 'ultra-max' });
  assert.equal(S.loadSettings().quality, 'auto', 'unknown quality falls back to auto');
});

console.log('distance rewards');
test('distance rewards pay every completed kilometre exactly once', () => {
  const s = G.newGameState();
  assert.equal(s.distanceRewards, 0);
  assert.equal(G.awardDistanceMilestones(s), null);
  s.odometer = 999;
  assert.equal(G.awardDistanceMilestones(s), null);
  assert.equal(s.wallet, C.START_WALLET);
  s.odometer = 1000;
  const first = G.awardDistanceMilestones(s);
  assert.deepEqual({ count: first.count, reward: first.reward, milestone: first.milestone, km: first.km }, { count: 1, reward: C.DISTANCE_REWARD, milestone: 1, km: 1 });
  assert.equal(s.wallet, C.START_WALLET + C.DISTANCE_REWARD * (C.DISTANCE_REWARD_STEP / 1000));
  assert.equal(G.awardDistanceMilestones(s), null, 're-checking the same distance pays nothing');
  s.odometer = 1999.9;
  assert.equal(G.awardDistanceMilestones(s), null);
  s.odometer = 3500;
  const multi = G.awardDistanceMilestones(s);
  assert.equal(multi.count, 2);
  assert.equal(multi.reward, C.DISTANCE_REWARD * 2);
  assert.equal(multi.milestone, 3);
  assert.equal(s.distanceRewards, 3);
  assert.equal(G.awardDistanceMilestones(s), null);
});

test('distance reward progress survives save/load and old saves never pay retroactively', () => {
  const s = G.newGameState();
  const p = T.startPose();
  s.odometer = 2400;
  s.wallet = C.START_WALLET + 2 * C.DISTANCE_REWARD;
  s.distanceRewards = 2;
  assert.equal(G.awardDistanceMilestones(s), null);
  assert.equal(s.wallet, C.START_WALLET + 2 * C.DISTANCE_REWARD);
  assert.equal(s.distanceRewards, 2);
  assert.equal(S.saveGame(s, createCar(p.x, p.z, 0)), true);
  const loaded = S.loadGame();
  assert.equal(loaded.state.distanceRewards, 2);
  loaded.state.odometer += 500;
  assert.equal(G.awardDistanceMilestones(loaded.state), null, 'already-paid milestone is not paid again');
  loaded.state.odometer += 200;
  assert.equal(G.awardDistanceMilestones(loaded.state).count, 1);
  // legacy snapshot (written before distance rewards existed): treat past km as already claimed
  store.set(C.SAVE_KEY, JSON.stringify({ fuel: 20, wallet: 500, odometer: 5200, discovered: [], car: { x: p.x, z: p.z, heading: 0 } }));
  const legacy = S.loadGame();
  assert.equal(legacy.state.distanceRewards, 5);
  assert.equal(G.awardDistanceMilestones(legacy.state), null);
  legacy.state.odometer = 6000;
  assert.equal(G.awardDistanceMilestones(legacy.state).count, 1);
  // hostile values are clamped to what the odometer can justify
  store.set(C.SAVE_KEY, JSON.stringify({ odometer: 1500, distanceRewards: 9999, wallet: 10, car: { x: p.x, z: p.z, heading: 0 } }));
  assert.equal(S.loadGame().state.distanceRewards, 1);
  store.set(C.SAVE_KEY, JSON.stringify({ odometer: 1500, distanceRewards: -7, wallet: 10, car: { x: p.x, z: p.z, heading: 0 } }));
  assert.equal(S.loadGame().state.distanceRewards, 0);
  S.clearSave();
});

console.log('graphics presets');
test('four graphics presets plus auto exist, with a clear cost ordering', () => {
  assert.deepEqual(GFX.GRAPHICS_TIERS, ['low', 'medium', 'high', 'ultra']);
  assert.deepEqual(GFX.QUALITY_SETTINGS, ['auto', 'low', 'medium', 'high', 'ultra']);
  const expected = {
    low: { pixelRatio: 0.7, maxPixels: 360000, skyQuality: 0, vegBuildMs: 1.2, vegLod0: 0, vegLod1: 110, vegLod2: 340, vegUnload: 500, carCull: 130, lampRange: 150, stationRange: 360, rainDensity: 0.4 },
    medium: { pixelRatio: 0.9, maxPixels: 600000, skyQuality: 2, vegBuildMs: 1.6, vegLod0: 48, vegLod1: 135, vegLod2: 430, vegUnload: 620, carCull: 180, lampRange: 200, stationRange: 500, rainDensity: 0.65 },
    high: { pixelRatio: 1.25, maxPixels: 950000, skyQuality: 3, vegBuildMs: 2, vegLod0: 72, vegLod1: 170, vegLod2: 540, vegUnload: 740, carCull: 240, lampRange: 250, stationRange: 660, rainDensity: 1 },
    ultra: { pixelRatio: 1.5, maxPixels: 1300000, skyQuality: 4, vegBuildMs: 2.5, vegLod0: 96, vegLod1: 215, vegLod2: 660, vegUnload: 880, carCull: 300, lampRange: 300, stationRange: 820, rainDensity: 1 },
  };
  const p = GFX.GRAPHICS_TIERS.map((t) => GFX.GRAPHICS_PRESETS[t]);
  for (let i = 0; i < p.length; i++) {
    const tier = GFX.GRAPHICS_TIERS[i];
    for (const [key, value] of Object.entries(expected[tier])) {
      assert.equal(p[i][key], value, `${tier}.${key}`);
    }
    // performance-first contract: every preset is direct-to-canvas with no post stack
    assert.equal(p[i].msaa, 0, `${tier} msaa`);
    assert.equal(p[i].shadows, false, `${tier} shadows`);
    assert.equal(p[i].ao, false, `${tier} ao`);
    assert.equal(p[i].bloom, false, `${tier} bloom`);
  }
  for (let i = 1; i < p.length; i++) {
    for (const key of ['pixelRatio', 'maxPixels', 'skyQuality', 'vegBuildMs', 'vegLod0', 'vegLod1', 'vegLod2', 'vegUnload', 'carCull', 'lampRange', 'stationRange', 'rainDensity']) {
      assert.ok(p[i][key] >= p[i - 1][key], `${key} must not decrease from ${GFX.GRAPHICS_TIERS[i - 1]} to ${GFX.GRAPHICS_TIERS[i]}`);
    }
  }
  assert.equal(GFX.qualityProfile('auto', 'high').tier, 'high');
  assert.equal(GFX.qualityProfile('low', 'high').tier, 'low');
  assert.equal(GFX.validTier('nonsense'), 'medium');
  assert.equal(GFX.validQuality('nonsense'), 'auto');
  // Desktop presets are untouched by the mobile preset table.
  for (const tier of GFX.GRAPHICS_TIERS) {
    const profile = GFX.qualityProfile(tier, 'medium');
    assert.equal(profile.mobile, undefined, `${tier} desktop profile stays untouched`);
    assert.equal(profile.pixelRatio, GFX.GRAPHICS_PRESETS[tier].pixelRatio);
    assert.equal(GFX.qualityProfile(tier, 'medium', { mobile: false }).pixelRatio, profile.pixelRatio);
  }
});

test('mobile graphics presets: crisp medium default for 60 FPS, lighter budgets, optional high tiers', () => {
  assert.equal(GFX.MOBILE_AUTO_TIER, 'medium');
  // Mobile auto starts on the clear, performance-balanced Medium tier: ~2x rendering, not 3x.
  const auto = GFX.qualityProfile('auto', GFX.MOBILE_AUTO_TIER, { mobile: true });
  assert.equal(auto.tier, 'medium');
  assert.equal(auto.mobile, true);
  assert.equal(auto.pixelRatio, 2, 'crisp 2x cap on the default mobile tier');
  assert.ok(auto.maxPixels >= 1200000 && auto.maxPixels <= 1600000, 'about 1.4 M pixel budget');
  // 844x390 CSS stage at DPR 3: budget allows just over 2x -> clamped to the 2x cap, never sub-1x.
  const phoneEffective = Math.min(2, Math.sqrt(auto.maxPixels / (844 * 390)));
  assert.ok(phoneEffective >= 1.9, `844x390 renders at ${phoneEffective.toFixed(2)}x on default mobile`);
  assert.ok(auto.skyQuality <= 2, 'cheap sky clouds on the default mobile tier');
  assert.ok(auto.vegBuildMs <= 1.2, 'small per-frame foliage build budget');
  assert.ok(auto.vegLod2 <= 480, 'shorter foliage draw distance than the desktop high tier');
  assert.ok(auto.rainDensity > 0 && auto.rainDensity < 1, 'reduced rain density on the default mobile tier');
  assert.ok(auto.carCull < 240 && auto.lampRange < 250);
  // High / Ultra remain selectable for powerful phones.
  assert.equal(GFX.qualityProfile('high', 'medium', { mobile: true }).pixelRatio, 3);
  assert.equal(GFX.qualityProfile('ultra', 'medium', { mobile: true }).maxPixels, 3600000);
  // Each mobile tier stays sharper than its desktop counterpart, cheaper in every detail knob,
  // and there are no post-processing passes on any tier.
  const keys = ['pixelRatio', 'maxPixels', 'skyQuality', 'vegBuildMs', 'vegLod0', 'vegLod1', 'vegLod2', 'vegUnload', 'carCull', 'lampRange', 'stationRange', 'rainDensity'];
  for (const tier of GFX.GRAPHICS_TIERS) {
    const desktop = GFX.qualityProfile(tier, 'medium');
    const mobile = GFX.qualityProfile(tier, 'medium', { mobile: true });
    assert.equal(mobile.tier, tier);
    assert.equal(mobile.mobile, true);
    assert.ok(mobile.pixelRatio > desktop.pixelRatio, `${tier}: sharper pixel ratio on mobile`);
    assert.ok(mobile.maxPixels >= desktop.maxPixels, `${tier}: pixel budget on mobile`);
    for (const k of keys) assert.ok(Number.isFinite(mobile[k]), `${tier}.${k}`);
    // The default mobile tiers stay well below even a desktop High detail budget.
    if (tier === 'low' || tier === 'medium') {
      for (const k of ['vegBuildMs', 'vegLod0', 'vegLod1', 'vegLod2', 'vegUnload', 'carCull', 'lampRange', 'stationRange']) {
        assert.ok(mobile[k] <= GFX.GRAPHICS_PRESETS.high[k], `${tier}.${k} must stay within the desktop High budget`);
      }
    }
    assert.equal(mobile.msaa, 0);
    assert.equal(mobile.shadows, false);
    assert.equal(mobile.ao, false);
    assert.equal(mobile.bloom, false);
    if (tier !== 'low') assert.ok(mobile.rainDensity <= desktop.rainDensity);
  }
  for (let i = 1; i < GFX.GRAPHICS_TIERS.length; i++) {
    const lo = GFX.qualityProfile(GFX.GRAPHICS_TIERS[i - 1], 'medium', { mobile: true });
    const hi = GFX.qualityProfile(GFX.GRAPHICS_TIERS[i], 'medium', { mobile: true });
    for (const k of keys) assert.ok(hi[k] >= lo[k], `mobile ${k} must not decrease from ${GFX.GRAPHICS_TIERS[i - 1]} to ${GFX.GRAPHICS_TIERS[i]}`);
  }
  // Mobile governor: reacts in 0.4 s windows, keeps a 0.75x resolution floor (still >= ~1.5x CSS
  // pixels on a DPR 2-3 phone) and can still drop a preset tier when a device struggles.
  assert.equal(GFX.MOBILE_GOVERNOR_OPTS.window, 0.4);
  assert.equal(GFX.MOBILE_GOVERNOR_OPTS.minScale, 0.75);
  assert.equal(GFX.MOBILE_GOVERNOR_OPTS.maxTier, 'medium');
  const mobileGov = new GFX.AutoQuality('medium', GFX.MOBILE_GOVERNOR_OPTS);
  for (let i = 0; i < 20; i++) mobileGov.sample(0.04); // 0.35 s cooldown + 0.4 s window at 25 FPS
  assert.ok(mobileGov.scale < 1 && mobileGov.scale >= 0.75, `mobile governor scales within its floor (${mobileGov.scale})`);
  // A fast 120 Hz phone (or headless test run) must stay on the Medium default instead of
  // silently climbing to High / Ultra; resolution scale can still recover to 1x.
  const fastGov = new GFX.AutoQuality('medium', GFX.MOBILE_GOVERNOR_OPTS);
  fastGov.scale = 0.8;
  for (let i = 0; i < 800; i++) fastGov.sample(1 / 120);
  assert.equal(fastGov.tier, 'medium', 'mobile auto never climbs above Medium');
  assert.equal(fastGov.scale, 1, 'resolution scale recovers on headroom');
  // Desktop auto governor keeps its original unlimited headroom climb.
  const desktopGov = new GFX.AutoQuality('medium');
  for (let i = 0; i < 800; i++) desktopGov.sample(1 / 120);
  assert.ok(desktopGov.tier !== 'medium', `desktop governor still climbs on headroom (${desktopGov.tier})`);
  // An explicit saved tier still wins on mobile.
  assert.equal(GFX.qualityProfile('low', 'high', { mobile: true }).tier, 'low');
});

test('auto mode detects conservative defaults and scales to hold 60 FPS', () => {
  assert.equal(GFX.detectDefaultTier({ gpu: 'ANGLE (Google, SwiftShader Device)', cores: 8, memory: 8 }), 'low');
  assert.equal(GFX.detectDefaultTier({ gpu: 'Intel(R) UHD Graphics 620', cores: 4, memory: 8 }), 'medium');
  assert.equal(GFX.detectDefaultTier({ gpu: 'NVIDIA GeForce RTX 4060', cores: 12, memory: 16 }), 'high');
  assert.equal(GFX.detectDefaultTier({ gpu: 'Mystery GPU', cores: 1, memory: 2 }), 'low');
  const defaults = new GFX.AutoQuality('medium');
  assert.equal(defaults.minScale, 0.6);
  assert.equal(defaults.window, 0.5);
  assert.equal(defaults.slowFps, 54);
  assert.equal(defaults.fastFps, 57.5);
  const gov = new GFX.AutoQuality('high', { minScale: 0.55, window: 0.5, slowFps: 54, fastFps: 57.5 });
  const feed = (dt, seconds, collect) => {
    const n = Math.round(seconds / dt);
    for (let i = 0; i < n; i++) {
      const c = gov.sample(dt);
      if (c) collect.push(c);
    }
  };
  const changes = [];
  assert.equal(gov.sample(0.5), null, 'long tab-switch frames are ignored');
  feed(0.025, 8, changes); // 40 FPS for 8 s: resolution scales down first, then the preset drops a tier
  assert.ok(changes.some((c) => c.reason === 'slow' && c.tier === 'high' && c.scale < 1), 'resolution scales before the preset drops');
  assert.equal(gov.tier, 'medium');
  assert.equal(gov.blockedTier, 'high');
  assert.ok(changes.length >= 5);
  // fast frames: resolution climbs back and the governor will not bounce straight back to the slow tier
  const after = [];
  feed(1 / 60, 20, after);
  assert.equal(gov.tier, 'medium');
  assert.equal(gov.scale, 1);
  assert.ok(after.some((c) => c.reason === 'headroom'));
  // manual reset clears blocked-tier memory
  gov.setTier('high');
  assert.equal(gov.tier, 'high');
  assert.equal(gov.blockedTier, null);
  assert.equal(gov.scale, 1);
  // a severe drop (< 70 % of slowFps) takes a double resolution step; a mild dip takes a single step
  const severe = new GFX.AutoQuality('high');
  assert.equal(severe.sample(0.1), null); // cooldown
  for (let i = 0; i < 9; i++) severe.sample(0.1);
  assert.equal(severe.tier, 'high');
  assert.equal(severe.scale, 0.8);
  const mild = new GFX.AutoQuality('high');
  for (let i = 0; i < 34; i++) mild.sample(0.025); // 0.35 s cooldown + one 0.5 s window at 40 FPS
  assert.equal(mild.scale, 0.9);
});

console.log('integration');
function maxCurvAhead(s) {
  let m = 0;
  for (let d = 0; d <= 70; d += 8) m = Math.max(m, Math.abs(R.ROUTE_CURV[R.indexAtS(s + d)]));
  return m;
}
/** A careful driver: pure pursuit on the road ahead, slowing for bends. */
function autopilot(car) {
  const c = maxCurvAhead(car.roadS);
  const cruise = c > 0.012 ? 11 : c > 0.004 ? 17 : 26;
  const look = 7 + car.speed * 0.65;
  const tp = R.pointAtS(Math.min(R.ROUTE_LENGTH - 1, car.roadS + look), 1.8); // keep to the right lane
  const desired = Math.atan2(-(tp.x - car.x), -(tp.z - car.z));
  const err = Math.atan2(Math.sin(desired - car.heading), Math.cos(desired - car.heading));
  return {
    throttle: car.speed < cruise ? 1 : 0,
    brake: car.speed > cruise + 3 ? 0.6 : 0,
    steer: Math.max(-1, Math.min(1, err * 2.5)),
    handbrake: false,
  };
}
test('autopilot drives the entire route (mountain bends and both bridges included) and stays on the road', () => {
  const p = T.startPose();
  const car = createCar(p.x, p.z, p.heading);
  let t = 0, worst = 0, bridgeSeen = false, minY = 1e9;
  const grid = new ColliderGrid();
  const bridgesSeen = new Set();
  while (car.roadS < R.ROUTE_LENGTH - 60 && t < 1200) {
    stepCar(car, autopilot(car), 1 / 120, { colliders: grid });
    const c = T.roadContact(car.x, car.z);
    worst = Math.max(worst, Math.abs(c.lateral));
    if (c.bridge) { bridgeSeen = true; bridgesSeen.add(c.s > R.ROUTE_LENGTH / 2 ? 1 : 0); }
    assert.ok(car.y > T.terrainHeight(car.x, car.z) - 0.3 || c.bridge, 'car fell below the ground');
    t += 1 / 120;
  }
  assert.ok(car.roadS >= R.ROUTE_LENGTH - 60, `stuck at s=${car.roadS.toFixed(0)} after ${t.toFixed(0)} s`);
  assert.ok(worst < 5.0, `drifted ${worst.toFixed(1)} m from the centre line`);
  assert.ok(bridgeSeen, 'never crossed a bridge');
  assert.equal(bridgesSeen.size, R.BRIDGE_RUNS.length, 'did not cross every bridge span');
  console.log(`      (whole route in ${t.toFixed(0)} s, max offset ${worst.toFixed(2)} m)`);
});
test('the car can park at every station and the refuel zone covers it', () => {
  for (const st of T.STATIONS) {
    const w = T.stationToWorld(st, 2.4, 0);
    const car = createCar(w.x, w.z, st.heading);
    for (let i = 0; i < 120; i++) stepCar(car, idle, 1 / 120, {});
    assert.ok(car.speed < 0.3 && T.stationInRange(car.x, car.z), `${st.id}: car drifted off the forecourt`);
  }
});
test('fuel pressure: stations matter (30 L does not last the whole route at cruising speed)', () => {
  const s = G.newGameState();
  const p = T.startPose();
  const car = createCar(p.x, p.z, p.heading);
  let dist = 0;
  while (G.engineHasFuel(s) && car.roadS < R.ROUTE_LENGTH - 60 && dist < 9000) {
    const inp = autopilot(car);
    stepCar(car, inp, 1 / 120, { colliders: null });
    G.consumeFuel(s, car.stepDistance, inp.throttle, 1 / 120, true);
    dist += car.stepDistance;
  }
  assert.ok(dist > 2000 && dist < R.ROUTE_LENGTH, `30 L lasted ${dist.toFixed(0)} m of ${R.ROUTE_LENGTH.toFixed(0)}`);
});

// ---------------------------------------------------------------- living city (signals, layout, dynamic colliders)
const TL = await import('../src/game/trafficLogic.js');
const LY = await import('../src/game/layout.js');

console.log('signals & living city');
test('signal timing phases alternate with amber and all-red clearance', () => {
  const { green, amber, allRed, half, cycle } = TL.SIGNAL_TIMING;
  assert.ok(Math.abs(half - (green + amber + allRed)) < 1e-9);
  assert.ok(Math.abs(cycle - 2 * half) < 1e-9);
  const at = (t, o) => TL.signalStateAt(t, o);
  assert.equal(at(0).fwd, 'green'); assert.equal(at(0).rev, 'red'); assert.equal(at(0).remaining, green);
  assert.equal(at(green).fwd, 'amber'); assert.equal(at(green).rev, 'red');
  assert.equal(at(green + amber).fwd, 'red'); assert.equal(at(green + amber).rev, 'red'); // all-red
  assert.equal(at(green + amber + allRed / 2).fwd, 'red');
  assert.equal(at(half).rev, 'green');
  assert.equal(at(half + green).rev, 'amber'); assert.equal(at(half + green).fwd, 'red');
  assert.equal(at(half + green + amber).rev, 'red'); assert.equal(at(half + green + amber).fwd, 'red');
  // wraps seamlessly every cycle
  const first = at(0), next = at(cycle);
  assert.deepEqual(next, first);
  assert.ok(Math.abs(at(-0.3).phase - (cycle - 0.3)) < 1e-9, 'negative time must wrap into the cycle');
});

test('signal cycle never shows green to both directions and amber always precedes red', () => {
  const prev = { fwd: TL.signalStateAt(0).fwd, rev: TL.signalStateAt(0).rev };
  let fwdAmber = 0, revAmber = 0, allRed = 0;
  for (let t = 0.05; t <= 60; t += 0.05) {
    const s = TL.signalStateAt(t);
    assert.ok(!(s.fwd === 'green' && s.rev === 'green'), `both green at t=${t}`);
    assert.ok(!(s.fwd === 'amber' && s.rev === 'amber'), `both amber at t=${t}`);
    assert.ok(s.remaining > 0 && s.remaining <= TL.SIGNAL_TIMING.half + 1e-9);
    for (const k of ['fwd', 'rev']) {
      const a = prev[k], b = s[k];
      if (a !== b) {
        const legal = (a === 'green' && b === 'amber') || (a === 'amber' && b === 'red') || (a === 'red' && b === 'green');
        assert.ok(legal, `${k}: ${a} -> ${b} at t=${t.toFixed(2)}`);
      }
      prev[k] = b;
    }
    if (s.fwd === 'amber') fwdAmber++;
    if (s.rev === 'amber') revAmber++;
    if (s.fwd === 'red' && s.rev === 'red') allRed++;
  }
  assert.ok(fwdAmber > 0 && revAmber > 0 && allRed > 0);
});

test('crossing offsets shift the cycle without changing its length', () => {
  for (const off of [2.6, 4.4, 6.8, 9.1]) {
    for (const t of [0, 3.3, 11.9, 19.2, 26.4, 77.7]) {
      assert.deepEqual(TL.signalStateAt(t, off), TL.signalStateAt(t + off, 0));
    }
  }
});

test('signal speed limit brakes for red/amber only when a stop is still possible', () => {
  const cruise = 14;
  const green = { fwd: 'green', rev: 'red' };
  const fwdRed = { fwd: 'red', rev: 'green' };
  const fwdAmber = { fwd: 'amber', rev: 'red' };
  assert.equal(TL.signalSpeedLimit(green, 'fwd', 5, cruise), cruise);
  assert.equal(TL.signalSpeedLimit(fwdRed, 'fwd', 0, cruise), cruise, 'already on the line: keep going');
  assert.equal(TL.signalSpeedLimit(fwdRed, 'fwd', -3, cruise), cruise);
  assert.equal(TL.signalSpeedLimit(fwdRed, 'fwd', 40, cruise), cruise, 'enough room to shed full cruise speed');
  const far = TL.signalSpeedLimit(fwdRed, 'fwd', 22, cruise);
  const near = TL.signalSpeedLimit(fwdRed, 'fwd', 12, cruise);
  assert.ok(far < cruise && far > near && near > 0, `expected 0 < near < far < cruise, got ${near}, ${far}`);
  assert.ok(Math.abs(near - Math.sqrt(2 * 3.2 * (12 - 0.4))) < 1e-9);
  assert.equal(TL.signalSpeedLimit(fwdRed, 'rev', 40, cruise), cruise, 'the other direction has green');
  // amber: too close to stop comfortably -> clear the junction; plenty of room -> slow down
  assert.equal(TL.signalSpeedLimit(fwdAmber, 'fwd', 4, cruise), cruise);
  assert.ok(TL.signalSpeedLimit(fwdAmber, 'fwd', 25, cruise) < cruise, 'amber with room to stop slows down');
});

test('pedestrian crossings sit on the city straight and are sorted, unique and spaced apart', () => {
  const cs = LY.CROSS_STREETS;
  assert.ok(cs.length >= 4);
  const ids = new Set(), offs = new Set();
  for (let i = 0; i < cs.length; i++) {
    const c = cs[i];
    assert.ok(c.s > 60 && c.s < LY.CITY_S_END - 30, `${c.id} outside the city street`);
    if (i > 0) assert.ok(c.s - cs[i - 1].s > 120, `${c.id} too close to the previous crossing`);
    ids.add(c.id); offs.add(c.offset);
    assert.ok(c.offset >= 0 && c.offset < TL.SIGNAL_TIMING.cycle);
    assert.ok(LY.nearCrossing(c.s, 0.01));
    assert.ok(!LY.nearCrossing(c.s + 40, 3.6));
  }
  assert.equal(ids.size, cs.length);
  assert.ok(offs.size > 1, 'crossings should not all change in lock-step');
  assert.equal(LY.SIGNAL_STREETS, LY.CROSS_STREETS);
});

test('downtown core lies inside the city street', () => {
  const [a, b] = LY.DOWNTOWN_S;
  assert.ok(a > 0 && b > a && b < LY.CITY_S_END);
  assert.ok(LY.isDowntownS(a) && LY.isDowntownS(b) && LY.isDowntownS((a + b) / 2));
  assert.ok(!LY.isDowntownS(a - 1) && !LY.isDowntownS(b + 1));
  assert.ok(LY.isCity(0) && !LY.isCity(R.ROUTE_COUNT));
});

test('dynamic colliders register, move and clear', () => {
  const grid = new ColliderGrid();
  let hits = [];
  const hit = (nx, nz, pen) => hits.push({ nx, nz, pen });
  grid.setDynamic(42, 100, 5, 1.5);
  grid.collideCircle(100.5, 5, 1, hit);
  assert.equal(hits.length, 1);
  assert.ok(hits[0].pen > 1.99 && hits[0].pen < 2.01);
  assert.ok(Math.abs(hits[0].nx - 1) < 1e-9 && Math.abs(hits[0].nz) < 1e-9);
  // moved away: no collision at the old position
  hits = [];
  grid.setDynamic(42, 300, 5, 1.5);
  grid.collideCircle(100.5, 5, 1, hit);
  assert.equal(hits.length, 0);
  grid.collideCircle(300, 5, 1, hit);
  assert.equal(hits.length, 1);
  // cleared: inert
  hits = [];
  grid.clearDynamic(42);
  grid.collideCircle(300, 5, 1, hit);
  assert.equal(hits.length, 0);
  // re-registering reactivates the same slot
  grid.setDynamic(42, 300, 5, 2);
  grid.collideCircle(301, 5, 1, hit);
  assert.equal(hits.length, 1);
  assert.equal(grid.dynamic.size, 1);
});

// ---------------------------------------------------------------- automatic day/night cycle + streetlights
const DC = await import('../src/game/dayCycle.js');
const THREE = await import('three');
const { WeatherSystem } = await import('../src/world/weather.js');

console.log('day/night cycle');
test('cycle timing: 5 minutes of day + 5 minutes of night = 10 minute loop', () => {
  assert.equal(DC.DAY_SECONDS, 300);
  assert.equal(DC.NIGHT_SECONDS, 300);
  assert.equal(DC.CYCLE_SECONDS, 600);
  assert.ok(Math.abs(DC.HOURS_PER_SECOND * DC.CYCLE_SECONDS - 24) < 1e-12, '24 game hours per 10 real minutes');
  assert.equal(DC.SUNRISE_HOUR, 6);
  assert.ok(Math.abs(DC.SUNSET_HOUR - 18) < 1e-12);
  // one full cycle of real seconds at the default clock speed returns to the same clock time
  let t = 7;
  for (let i = 0; i < 600; i++) t = (t + DC.HOURS_PER_SECOND) % 24;
  assert.ok(Math.abs(t - 7) < 1e-9, `clock wrapped to ${t}`);
  // phase <-> clock round-trips, including times before sunrise
  for (const h of [0, 3.25, 6, 12, 18, 23.9]) {
    assert.ok(Math.abs(DC.phaseToClock(DC.clockToPhase(h)) - h) < 1e-9, `round trip ${h}`);
  }
  assert.ok(Math.abs(DC.clockToPhase(30) - DC.clockToPhase(6)) < 1e-12, 'clock wraps every 24 h');
});

test('the sun is above the horizon for exactly 5 minutes and below for 5 minutes', () => {
  const dt = 0.1;
  for (const start of [6, 10, 17.5, 23]) {
    let dayS = 0, nightS = 0;
    for (let k = 0; k < Math.round(DC.CYCLE_SECONDS / dt); k++) {
      const st = DC.cycleState((start + k * dt * DC.HOURS_PER_SECOND) % 24);
      assert.equal(st.isDay, st.elevation >= 0);
      if (st.isDay) dayS += dt; else nightS += dt;
    }
    assert.ok(Math.abs(dayS - DC.DAY_SECONDS) < 0.25, `day lasted ${dayS}s from ${start}:00`);
    assert.ok(Math.abs(nightS - DC.NIGHT_SECONDS) < 0.25, `night lasted ${nightS}s from ${start}:00`);
  }
});

test('sun path: rises at 06:00, peaks at noon, sets at 18:00 and is lowest at midnight', () => {
  const rise = DC.cycleState(6), noon = DC.cycleState(12), set = DC.cycleState(18), mid = DC.cycleState(0);
  assert.ok(Math.abs(rise.elevation) < 1e-9 && Math.abs(set.elevation) < 1e-9);
  assert.ok(Math.abs(noon.elevation - DC.PEAK_SUN_ELEVATION) < 1e-6);
  assert.ok(Math.abs(mid.elevation + DC.PEAK_SUN_ELEVATION) < 1e-6);
  // morning and afternoon mirror each other; the sun sweeps from one side of the sky to the other
  assert.ok(Math.abs(DC.cycleState(9).elevation - DC.cycleState(15).elevation) < 1e-9);
  assert.ok(DC.cycleState(9).azimuth > noon.azimuth && noon.azimuth > DC.cycleState(15).azimuth);
  for (let p = 0; p < 1; p += 0.001) {
    const st = DC.cycleStateAtPhase(p);
    assert.ok(st.elevation <= DC.PEAK_SUN_ELEVATION + 1e-9 && st.elevation >= -DC.PEAK_SUN_ELEVATION - 1e-9);
    assert.ok(st.azimuth >= 0 && st.azimuth <= 360);
  }
});

test('daylight, night, dusk and moon factors are continuous and bounded (no brightness jumps)', () => {
  const keys = ['day', 'night', 'dusk', 'moon'];
  const step = 1 / 8000;
  let prev = DC.cycleStateAtPhase(0);
  for (let k = 1; k <= 8000; k++) {
    const cur = DC.cycleStateAtPhase(k * step);
    for (const key of keys) {
      assert.ok(cur[key] >= 0 && cur[key] <= 1, `${key} out of range at phase ${k * step}`);
      assert.ok(Math.abs(cur[key] - prev[key]) < 0.02, `${key} jumped at phase ${(k * step).toFixed(4)}`);
    }
    prev = cur;
  }
  // anchors: full daylight at noon, full night at midnight
  const noon = DC.cycleState(12), mid = DC.cycleState(0), set = DC.cycleState(18);
  assert.equal(noon.day, 1); assert.equal(noon.night, 0); assert.equal(noon.dusk, 0); assert.equal(noon.moon, 0);
  assert.equal(mid.day, 0); assert.equal(mid.night, 1); assert.equal(mid.dusk, 0); assert.equal(mid.moon, 1);
  // sunset is golden hour: warm dusk accent peaks right at the horizon while streetlights fade in
  assert.ok(set.dusk > 0.9, `dusk at sunset ${set.dusk}`);
  assert.ok(set.night > 0.5 && set.night < 1, `night factor at sunset ${set.night}`);
  // lamps are fully off in the middle of the day and fully on in the middle of the night
  assert.equal(DC.cycleState(12).night, 0);
  assert.equal(DC.cycleState(0).night, 1);
});

test('weather system runs the 10-minute cycle and ramps sun, ambient and night lights without snaps', () => {
  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2('#cfe6f6', 0.00028);
  const sun = new THREE.DirectionalLight('#fff1d8', 1.9);
  const hemi = new THREE.HemisphereLight('#c2e2fb', '#87967b', 1.02);
  const calls = { sun: null, key: null };
  const env = {
    setSunAngle: (e, a) => { calls.sun = [e, a]; },
    setKeyLight: (e, a, me, ma, m) => { calls.key = [e, a, me, ma, m]; },
  };
  const w = new WeatherSystem(scene, sun, hemi, null, env);
  assert.ok(Math.abs(w.daySpeed - DC.HOURS_PER_SECOND) < 1e-12, 'default clock = 24 game hours per 10 minutes');
  w.setWeather('clear', true);
  w.setTime(7);
  const dt = 0.25;
  const trace = [];
  let prevSun = null, prevHemi = null, prevNight = null, prevColor = null;
  let maxDSun = 0, maxDHemi = 0, maxDNight = 0, maxDColor = 0;
  for (let k = 0; k < Math.round(DC.CYCLE_SECONDS / dt); k++) {
    w.update(dt, { x: 0, y: 0, z: 0 });
    assert.ok(w.time >= 0 && w.time < 24);
    assert.ok(w.dayAmount >= 0 && w.dayAmount <= 1 && w.nightAmount >= 0 && w.nightAmount <= 1);
    assert.ok(calls.key && calls.key[4] >= 0 && calls.key[4] <= 1, 'moon blend stays in 0..1');
    assert.ok(Math.abs(calls.sun[0] - w.cycle.elevation) < 1e-9, 'sun elevation follows the clock');
    if (prevNight !== null) {
      maxDNight = Math.max(maxDNight, Math.abs(w.nightAmount - prevNight));
      maxDSun = Math.max(maxDSun, Math.abs(sun.intensity - prevSun));
      maxDHemi = Math.max(maxDHemi, Math.abs(hemi.intensity - prevHemi));
      maxDColor = Math.max(maxDColor, Math.abs(sun.color.r - prevColor.r), Math.abs(sun.color.b - prevColor.b));
    }
    prevSun = sun.intensity; prevHemi = hemi.intensity; prevNight = w.nightAmount; prevColor = sun.color.clone();
    trace.push({ t: w.time, day: w.dayAmount, night: w.nightAmount, sun: sun.intensity, hemi: hemi.intensity, elev: calls.sun[0], r: sun.color.r, b: sun.color.b });
  }
  assert.ok(Math.abs(w.time - 7) < 1e-6, `clock returned to ${w.time}`);
  // "no sudden brightness changes": per 0.25 s frame nothing moves by more than a few percent
  assert.ok(maxDNight < 0.035, `night factor jumped by ${maxDNight.toFixed(4)} per frame`);
  assert.ok(maxDSun < 0.05, `sun intensity jumped by ${maxDSun.toFixed(4)} per frame`);
  assert.ok(maxDHemi < 0.03, `hemisphere intensity jumped by ${maxDHemi.toFixed(4)} per frame`);
  assert.ok(maxDColor < 0.03, `sun colour jumped by ${maxDColor.toFixed(4)} per frame`);
  const wrap = (t) => ((t % 24) + 24) % 24;
  const at = (h) => trace.find((r) => Math.abs(wrap(r.t - h + 12) - 12) < 0.011);
  const noon = at(12), midnight = at(0), sunset = at(18);
  assert.ok(noon && midnight && sunset);
  assert.ok(noon.day > 0.99 && noon.night < 0.01 && midnight.night > 0.99 && midnight.day < 0.01);
  assert.ok(noon.sun > midnight.sun * 4, `noon sun ${noon.sun.toFixed(2)} vs midnight ${midnight.sun.toFixed(2)}`);
  assert.ok(noon.hemi > midnight.hemi * 2, `noon ambient ${noon.hemi.toFixed(2)} vs midnight ${midnight.hemi.toFixed(2)}`);
  assert.ok(Math.abs(sunset.elev) < 2.5, `sunset elevation ${sunset.elev}`);
  assert.ok(sunset.night > 0.5 && sunset.night < 1, 'streetlights are fading in at sunset');
  // night light turns warm gold at the horizon, cold blue at midnight
  assert.ok(sunset.r > sunset.b, 'sunset light is warm');
  assert.ok(midnight.b > midnight.r, 'moonlight is cold blue');
  // weather still blends independently of the clock
  w.setTime(12);
  w.setWeather('heavyRain', true);
  w.update(0.016);
  assert.ok(w.rainAmount > 0.9 && w.dayAmount > 0.99, 'rain at noon stays bright daylight');
  w.setTime(0);
  w.update(0.016);
  assert.ok(w.rainAmount > 0.9 && w.nightAmount > 0.99 && sun.intensity < noon.sun * 0.5, 'rain at midnight is dark with lights on');
});

// ---------------------------------------------------------------- automatic weather
const WC = await import('../src/game/weatherCycle.js');

console.log('automatic weather');

function makeWeather() {
  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2('#cfe6f6', 0.00028);
  const sun = new THREE.DirectionalLight('#fff1d8', 1.9);
  const hemi = new THREE.HemisphereLight('#c2e2fb', '#87967b', 1.02);
  const env = {
    setSunAngle() {},
    setKeyLight() {},
    rim: new THREE.DirectionalLight('#bfe0ff', 0.28),
  };
  return { scene, sun, hemi, env, w: new WeatherSystem(scene, sun, hemi, null, env) };
}

test('weather schedule: 4 conditions, one every 5 minutes, 12 s smooth blend, dry gap capped at 5 minutes', () => {
  assert.equal(WC.WEATHER_PERIOD_SECONDS, 300);
  assert.ok(WC.WEATHER_TRANSITION_SECONDS >= 10 && WC.WEATHER_TRANSITION_SECONDS <= 15, 'blend lasts 10-15 s');
  assert.deepEqual([...WC.WEATHER_SEQUENCE], ['clear', 'lightRain', 'cloudy', 'heavyRain']);
  assert.equal(new Set(WC.WEATHER_SEQUENCE).size, 4);
  assert.equal(WC.WEATHER_SEQUENCE.filter((s) => WC.isRainWeather(s)).length, 2);
  // the cycle visits both rain conditions and both dry conditions in turn
  let s = 'clear';
  const seen = [];
  for (let i = 0; i < 4; i++) { seen.push(s); s = WC.nextWeather(s); }
  assert.deepEqual(seen, ['clear', 'lightRain', 'cloudy', 'heavyRain']);
  assert.equal(WC.nextWeather('heavyRain'), 'clear');
  // odd/text-based naming gives different times for a given elapsed time, but never repeats a condition
  assert.equal(WC.weatherAtElapsed(0), 'clear');
  assert.equal(WC.weatherAtElapsed(299.9), 'clear');
  assert.equal(WC.weatherAtElapsed(300), 'lightRain');
  assert.equal(WC.weatherAtElapsed(600), 'cloudy');
  assert.equal(WC.weatherAtElapsed(900), 'heavyRain');
  assert.equal(WC.weatherAtElapsed(1200), 'clear');
  assert.equal(WC.weatherAtElapsed(-50), 'clear');
  // no two dry conditions sit next to each other, and rain starts in every 5-minute slot
  for (let i = 0; i < 4; i++) {
    const a = WC.WEATHER_SEQUENCE[i], b = WC.WEATHER_SEQUENCE[(i + 1) % 4];
    assert.ok(WC.isRainWeather(a) || WC.isRainWeather(b), `${a} -> ${b} leaves a whole dry slot`);
  }
  // the longest stretch without rain equals one 5-minute period, so rain is never more than 5 minutes away
  assert.ok(WC.longestDryRunSeconds() <= 300, `dry run ${WC.longestDryRunSeconds()} s`);
  assert.ok(WC.longestDryRunSeconds() >= 300 - 1e-9, 'not every slot is rainy either');
  assert.equal(WC.weatherLabel('heavyRain'), 'Heavy rain');
  assert.equal(WC.weatherLabel('lightRain'), 'Light rain');
  assert.equal(WC.resolveWeatherName('rain'), 'lightRain');
  assert.equal(WC.resolveWeatherName('thunderstorm'), 'heavyRain');
  assert.equal(WC.resolveWeatherName('fog'), 'cloudy');
  assert.equal(WC.resolveWeatherName('hail'), null);
});

test('weather clock: advances only when ticked, changes exactly every 300 s, survives a long frame', () => {
  const c = new WC.WeatherClock();
  assert.equal(c.state, 'clear');
  assert.equal(c.remaining, 300);
  for (let i = 0; i < 299; i++) assert.equal(c.tick(1), 0);
  assert.equal(c.state, 'clear');
  assert.equal(c.remaining, 1);
  assert.equal(c.tick(1), 1);
  assert.equal(c.state, 'lightRain');
  assert.equal(c.remaining, 300);
  assert.equal(c.tick(300), 1);
  assert.equal(c.state, 'cloudy');
  // a long frame spanning two boundaries reports both changes (cloudy -> heavy rain -> clear)
  assert.equal(c.tick(600), 2);
  assert.equal(c.state, 'clear');
  assert.equal(c.remaining, 300);
  // manual skip resets the countdown; manual set without reset keeps it
  c.setState('clear', false);
  assert.ok(Math.abs(c.remaining - 300) < 1e-9);
  c.tick(120);
  c.setState('heavyRain', false);
  assert.equal(c.state, 'heavyRain');
  assert.ok(Math.abs(c.remaining - 180) < 1e-6);
  c.setState('lightRain', true);
  assert.equal(c.remaining, 300);
  assert.equal(c.tick(0), 0);
  assert.equal(c.tick(-5), 0);
  assert.equal(c.tick(NaN), 0);
});

test('automatic weather: clear for 5 minutes, then smooth 12 s rain onset (never snaps), timer freezes when paused', () => {
  const { w } = makeWeather();
  w.resetAuto(true);
  w.setTime(12);
  w.daySpeed = 0; // isolate weather from the day/night clock
  assert.equal(w.currentState, 'clear');
  assert.equal(w.autoRemaining, 300);
  // 299 s of active play: still clear and dry
  let prevOvercast = w.overcast, prevRain = w.rainAmount, prevWet = w.wetRoad, prevSun = w.sun.intensity, prevCloud = w.cloudCover;
  for (let i = 0; i < 299 * 4; i++) {
    w.update(0.25, { x: 0, y: 0, z: 0 }, true);
    assert.ok(w.overcast >= prevOvercast - 1e-6 && w.rainAmount >= prevRain - 1e-6);
    prevOvercast = w.overcast; prevRain = w.rainAmount; prevWet = w.wetRoad; prevSun = w.sun.intensity; prevCloud = w.cloudCover;
  }
  assert.equal(w.currentState, 'clear');
  assert.ok(w.autoRemaining < 1.01 && w.autoRemaining > 0.9);
  assert.equal(w.rainAmount, 0);
  assert.equal(w.wetRoad, 0);
  assert.equal(w.rainParticles.visible, false);
  // the next 1 s crosses the 5-minute boundary and only starts the blend
  w.update(1, { x: 0, y: 0, z: 0 }, true);
  assert.equal(w.currentState, 'lightRain');
  assert.equal(w.targetState, 'lightRain');
  assert.ok(w.blend > 0 && w.blend < 0.2, `blend just started (${w.blend})`);
  assert.ok(w.rainAmount > 0 && w.rainAmount < 0.15, 'rain ramps up gradually, not all at once');
  // over the next 12 s the blend completes smoothly: every 0.25 s frame moves a little, no jump
  let maxRainStep = 0, maxOvercastStep = 0, maxWetStep = 0, maxSunStep = 0, maxCloudStep = 0;
  let pRain = w.rainAmount, pOver = w.overcast, pWet = w.wetRoad, pSun = w.sun.intensity, pCloud = w.cloudCover;
  for (let i = 0; i < 46; i++) {
    w.update(0.25, { x: 0, y: 0, z: 0 }, true);
    maxRainStep = Math.max(maxRainStep, Math.abs(w.rainAmount - pRain));
    maxOvercastStep = Math.max(maxOvercastStep, Math.abs(w.overcast - pOver));
    maxWetStep = Math.max(maxWetStep, Math.abs(w.wetRoad - pWet));
    maxSunStep = Math.max(maxSunStep, Math.abs(w.sun.intensity - pSun));
    maxCloudStep = Math.max(maxCloudStep, Math.abs(w.cloudCover - pCloud));
    pRain = w.rainAmount; pOver = w.overcast; pWet = w.wetRoad; pSun = w.sun.intensity; pCloud = w.cloudCover;
  }
  assert.ok(maxRainStep < 0.045, `rain amount stepped ${maxRainStep.toFixed(3)} in one frame`);
  assert.ok(maxOvercastStep < 0.03, `overcast stepped ${maxOvercastStep.toFixed(3)} in one frame`);
  assert.ok(maxWetStep < 0.04, `wet road stepped ${maxWetStep.toFixed(3)} in one frame`);
  assert.ok(maxSunStep < 0.02, `sun intensity stepped ${maxSunStep.toFixed(3)} in one frame`);
  assert.ok(maxCloudStep < 0.02, `cloud cover stepped ${maxCloudStep.toFixed(3)} in one frame`);
  assert.equal(w.blend, 1);
  const light = { rain: w.rainAmount, wet: w.wetRoad, overcast: w.overcast, cloud: w.cloudCover, sun: w.sun.intensity, head: w.currentHeadlightIntensity };
  assert.ok(Math.abs(light.rain - 0.42) < 1e-6);
  assert.ok(Math.abs(light.wet - 0.72) < 1e-6);
  assert.ok(light.overcast > 0.6 && light.cloud > 0.8 && light.head > 0.4);
  assert.ok(w.rainParticles.visible && w.currentRainDrops > 0);

  // pause: no tick while autoActive=false, countdown stays put; the day/night clock still moves
  const rem = w.autoRemaining;
  const before = { state: w.currentState, time: w.time };
  w.daySpeed = 0.04;
  for (let i = 0; i < 1000; i++) w.update(0.1, { x: 0, y: 0, z: 0 }, false);
  assert.equal(w.currentState, before.state);
  assert.ok(Math.abs(w.autoRemaining - rem) < 1e-9, 'auto weather timer paused');
  assert.ok(w.time !== before.time, 'day/night clock keeps running independently');

  // rain at midnight: same weather, independent clock = dark night with headlights on
  w.resetAuto(true);
  w.setWeather('heavyRain', true);
  w.setTime(0);
  w.update(0.016, { x: 0, y: 0, z: 0 }, true);
  assert.ok(w.nightAmount > 0.99 && w.rainAmount > 0.99 && w.wetRoad > 0.99);
  assert.ok(w.currentHeadlightIntensity > 0.6, 'headlights brighten in heavy rain');
  assert.ok(w.rainParticles.visible && w.currentRainDrops > 0, 'heavy rain at night draws rain streaks');
  // the auto clock still works at night
  w.setWeather('clear', true);
  w.setTime(0);
  w.daySpeed = 0; // hold midnight so only the weather clock advances
  for (let i = 0; i < 3001; i++) w.update(0.1, { x: 0, y: 0, z: 0 }, true);
  assert.equal(w.currentState, 'lightRain', 'weather cycles automatically regardless of time of day');
  assert.ok(w.nightAmount > 0.99, 'still night');
});

test('rain is lightweight: one line-segment draw call, capped drops, thinner field on Low', () => {
  const { w, scene } = makeWeather();
  const rainMeshes = [];
  scene.traverse((o) => { if (o.name === 'rain-streaks') rainMeshes.push(o); });
  assert.equal(rainMeshes.length, 1, 'rain is a single object');
  const mesh = w.rainParticles;
  assert.ok(mesh.isLineSegments, 'drawn as LineSegments (one draw call)');
  assert.equal(mesh.material.transparent, true);
  assert.equal(mesh.material.depthWrite, false);
  assert.ok(mesh.geometry.attributes.position.count <= 640 * 2, 'drop count is capped');
  w.setTime(12);
  w.daySpeed = 0;
  w.setWeather('heavyRain', true);
  w.update(0.016, { x: 0, y: 0, z: 0 }, true);
  const high = w.currentRainDrops;
  assert.ok(high > 300 && high <= 640, `high drops ${high}`);
  assert.equal(mesh.geometry.drawRange.count, high * 2);
  w.setQuality({ rainDensity: 0.4 });
  w.update(0.016, { x: 0, y: 0, z: 0 }, true);
  const low = w.currentRainDrops;
  assert.ok(low > 0 && low < high * 0.5, `low drops ${low} vs high ${high}`);
  assert.equal(mesh.geometry.drawRange.count, low * 2);
  // light rain uses fewer drops than heavy rain at the same quality
  w.setQuality({ rainDensity: 1 });
  w.setWeather('lightRain', true);
  w.update(0.016, { x: 0, y: 0, z: 0 }, true);
  assert.ok(w.currentRainDrops > 0 && w.currentRainDrops < high);
  // rain stops completely when the weather clears again
  w.setWeather('clear', true);
  w.update(0.016, { x: 0, y: 0, z: 0 }, true);
  assert.equal(w.currentRainDrops, 0);
  assert.equal(mesh.visible, false);
  assert.equal(w.rainAmount, 0);
  assert.equal(w.wetRoad, 0);
  w.dispose();
});

// ---------------------------------------------------------------- automatic headlights
const HL = await import('../src/game/headlights.js');

console.log('automatic headlights');
test('headlights: off in clear daylight, full at night, smooth fades in both directions', () => {
  assert.equal(HL.headlightLevel(0, 0), 0);
  assert.ok(Math.abs(HL.headlightLevel(0, 1) - 0.9) < 1e-12);
  assert.equal(HL.headlightLevel(1, 1), 1); // capped
  assert.equal(HL.headlightBeamOpacity(0), 0);
  assert.equal(HL.headlampEmissive(0), 0);
  // sweep a whole 10-minute day/night loop and inspect the fade on both transitions
  const dt = 0.05;
  const dClock = dt * DC.HOURS_PER_SECOND;
  let prev = null, maxStep = 0, maxBeamStep = 0, maxTailStep = 0;
  let noon = null, midnight = null, dusk = null, dawn = null;
  const steps = Math.round(DC.CYCLE_SECONDS / dt);
  for (let k = 0; k <= steps; k++) {
    const h = ((7 + k * dClock) % 24 + 24) % 24;
    const st = DC.cycleState(h);
    const lvl = HL.headlightLevel(0, st.night);
    const beam = HL.headlightBeamOpacity(lvl);
    const tail = HL.taillightLevels(st.night, false);
    assert.ok(lvl >= 0 && lvl <= 1 && beam >= 0 && beam <= 1);
    if (prev) {
      maxStep = Math.max(maxStep, Math.abs(lvl - prev.lvl));
      maxBeamStep = Math.max(maxBeamStep, Math.abs(beam - prev.beam));
      maxTailStep = Math.max(maxTailStep, Math.abs(tail.bar - prev.bar));
    }
    prev = { lvl, beam, bar: tail.bar };
    const s = { lvl, beam, lens: HL.headlampEmissive(lvl), tail };
    if (Math.abs(h - 12) < dClock * 0.6) noon = s;
    if (h < dClock * 0.6 || h > 24 - dClock * 0.6) midnight = s;
    if (Math.abs(h - 18) < dClock * 0.6) dusk = s;
    if (Math.abs(h - 6) < dClock * 0.6) dawn = s;
  }
  assert.ok(noon && midnight && dusk && dawn);
  assert.equal(noon.lvl, 0);
  assert.equal(noon.beam, 0);
  assert.equal(noon.lens, 0);
  assert.ok(midnight.lvl > 0.85 && midnight.beam > 0.5 && midnight.lens > 1.9);
  // mid-transition values are partial and equal at sunset and sunrise
  assert.ok(dusk.lvl > 0.4 && dusk.lvl < 0.85, `dusk headlights ${dusk.lvl}`);
  assert.ok(Math.abs(dusk.lvl - dawn.lvl) < 0.01, 'sunset and sunrise fade symmetrically');
  assert.ok(dusk.beam > 0.1 && dusk.beam < midnight.beam);
  // per 0.05 s frame nothing jumps (fade is gradual in both directions)
  assert.ok(maxStep < 0.02, `level step ${maxStep}`);
  assert.ok(maxBeamStep < 0.02, `beam step ${maxBeamStep}`);
  assert.ok(maxTailStep < 0.02, `tail step ${maxTailStep}`);
  // beam opacity rises monotonically with the headlight level
  let last = 0;
  for (let l = 0; l <= 1.0001; l += 0.01) {
    const b = HL.headlightBeamOpacity(Math.min(1, l));
    assert.ok(b >= last - 1e-12); last = b;
  }
  // day -> night (17:00 to 19:15) fades up from 0 to full night level
  const nightUp = [];
  for (let h = 17; h <= 19.251; h += 0.05) nightUp.push(HL.headlightLevel(0, DC.cycleState(h).night));
  assert.ok(nightUp[0] < 0.02 && nightUp[nightUp.length - 1] > 0.85, 'day -> night ends on');
  assert.ok(nightUp.every((v, i) => i === 0 || v >= nightUp[i - 1] - 1e-9), 'day -> night fades smoothly up');
  // night -> day (05:00 to 07:15) fades down from full night level to off
  const nightDown = [];
  for (let h = 5; h <= 7.251; h += 0.05) nightDown.push(HL.headlightLevel(0, DC.cycleState(h).night));
  assert.ok(nightDown[0] > 0.85 && nightDown[nightDown.length - 1] < 0.02, 'night -> day ends off');
  assert.ok(nightDown.every((v, i) => i === 0 || v <= nightDown[i - 1] + 1e-9), 'night -> day fades smoothly down');
});

test('headlights: weather keeps its existing partial daytime boost; taillights stay on and brighten at night', () => {
  assert.ok(Math.abs(HL.headlightLevel(0.45, 0) - 0.45) < 1e-12); // light rain day
  assert.ok(Math.abs(HL.headlightLevel(0.68, 0) - 0.68) < 1e-12); // heavy rain day
  assert.ok(Math.abs(HL.headlightLevel(0.68, 1) - 1) < 1e-12); // rain at night = full
  const day = HL.taillightLevels(0, false), night = HL.taillightLevels(1, false);
  const dayBrake = HL.taillightLevels(0, true), nightBrake = HL.taillightLevels(1, true);
  assert.ok(day.lens > 0 && day.bar > 0, 'tails stay on by day too');
  assert.ok(night.lens > day.lens && night.bar > day.bar, 'tails brighten at night');
  assert.ok(dayBrake.lens > day.lens && dayBrake.bar > day.bar, 'brake lights brighter');
  assert.ok(nightBrake.lens > night.lens && nightBrake.bar > night.bar, 'brake brighter at night');
  const half = HL.taillightLevels(0.5, false);
  assert.ok(half.lens > day.lens && half.lens < night.lens, 'tail fade is gradual');
  // projector LEDs dim by day and bright at night
  const p0 = HL.projectorLedColor(0), p1 = HL.projectorLedColor(1);
  assert.ok(p1[0] > p0[0] && p1[2] > p0[2]);
});

// ---------------------------------------------------------------- PC-only gate & touch input
const MOB = await import('../src/core/mobile.js');
const { Input } = await import('../src/core/input.js');

console.log('PC-only gate & touch input');

test('mobile detection: phones, tablets and in-app browsers get the PC-only message; desktops stay desktop', () => {
  const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
  const android = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';
  const instagram = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 331.0.0.0';
  const whatsapp = 'Mozilla/5.0 (Linux; Android 13; SM-A546E Build/TP1A.220624.014; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/116.0.0.0 Mobile Safari/537.36 WhatsApp/2.23.18.78';
  const androidTablet = 'Mozilla/5.0 (Linux; Android 13; SM-X700) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
  const ipadDesktopUa = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15';
  const windowsDesktop = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
  assert.equal(MOB.detectMobile({ userAgent: iphone }), true);
  assert.equal(MOB.detectMobile({ userAgent: android }), true);
  assert.equal(MOB.detectMobile({ userAgent: instagram }), true, 'Instagram in-app browser');
  assert.equal(MOB.detectMobile({ userAgent: whatsapp }), true, 'WhatsApp in-app browser');
  assert.equal(MOB.detectMobile({ userAgent: androidTablet }), true);
  assert.equal(MOB.detectMobile({ userAgent: ipadDesktopUa, maxTouchPoints: 5 }), true, 'iPadOS desktop-UA mode');
  assert.equal(MOB.detectMobile({ userAgent: ipadDesktopUa, maxTouchPoints: 0 }), false, 'real Mac stays desktop');
  // Desktop / laptop (even a touchscreen laptop with a fine pointer and hover) never gets the mobile UI.
  assert.equal(MOB.detectMobile({ userAgent: windowsDesktop, finePointer: true }), false);
  assert.equal(MOB.detectMobile({
    userAgent: windowsDesktop, maxTouchPoints: 10, finePointer: true, coarsePointer: true, noHover: false,
    screenWidth: 1920, screenHeight: 1080, width: 1280, height: 720,
  }), false);
  // Stripped-down webview user agent: trust coarse pointer + no hover + touch on a small screen.
  assert.equal(MOB.detectMobile({
    userAgent: 'Mozilla/5.0', coarsePointer: true, finePointer: false, noHover: true,
    maxTouchPoints: 5, screenWidth: 390, screenHeight: 844, width: 390, height: 844,
  }), true);
});

test('PC-only gate: message, early detection and no mobile controls / landscape / fullscreen layer remain', () => {
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.ok(html.includes('Mini Horizon is a PC game'), 'PC-only headline present');
  assert.ok(html.includes('Please open this link on a desktop or laptop to play.'), 'PC-only instruction present');
  assert.ok(html.includes('pc-only-device'), 'early gate class present');
  assert.ok(!/mobile-controls|mbtn-|mctl-|data-touch/.test(html), 'no mobile driving buttons in HTML');
  const css = fs.readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  assert.ok(!/mobile-controls|\.mbtn|\.ml-rot|is-mobile/.test(css), 'no mobile controls / landscape CSS remains');
  const main = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.ok(main.includes("import('./game/game.js')"), '3D game is loaded dynamically after the PC-only check');
  assert.ok(main.includes('showPcOnly'), 'mobile path shows the PC-only message');
  const game = fs.readFileSync(new URL('../src/game/game.js', import.meta.url), 'utf8');
  assert.ok(!/MobileShell|TouchControls|requestFullscreen|orientation\.lock|ml-rot|is-mobile/.test(game), 'no mobile shell / fullscreen / landscape code in the game');
  assert.equal(fs.existsSync(new URL('../src/ui/mobile.js', import.meta.url)), false, 'mobile UI module removed');
  assert.equal(MOB.mobileStage, undefined, 'landscape stage helper removed');
});

test('touch input: throttle / brake / steering work with multiple fingers and stop immediately on release', () => {
  const hadWindow = 'window' in globalThis;
  const prevWindow = globalThis.window;
  globalThis.window = { addEventListener() {} };
  try {
    const handlers = {};
    const target = {
      addEventListener(type, fn) { (handlers[type] ||= []).push(fn); },
      fire(type, e) { for (const fn of handlers[type] || []) fn(e); },
    };
    const input = new Input(target);
    // Touch states are ignored while not driving; keyboard behaviour is unchanged.
    input.setTouch('throttle', true);
    input.update(0.1);
    assert.equal(input.throttle, 0, 'no throttle before the journey starts');
    input.enabled = true;

    // Steering left + throttle with two thumbs at once.
    input.setTouch('left', true);
    input.setTouch('throttle', true);
    let prevSteer = 0;
    for (let i = 0; i < 12; i++) {
      input.update(1 / 60);
      assert.ok(input.steer >= prevSteer - 1e-12, 'steering eases in smoothly');
      if (i === 2) {
        // Touch controls respond within three frames (~50 ms): snappier than the keyboard rates.
        assert.ok(input.steer > 0.28, `touch steering reaches ${input.steer} within 3 frames`);
        assert.ok(input.throttle > 0.42, `touch throttle reaches ${input.throttle} within 3 frames`);
      }
      prevSteer = input.steer;
    }
    assert.ok(input.steer > 0.4, `left steer ${input.steer}`);
    assert.ok(input.throttle > 0.7, `throttle ${input.throttle}`);

    // Releasing the throttle stops acceleration at once, without affecting steering.
    input.setTouch('throttle', false);
    assert.equal(input.throttle, 0, 'throttle stops immediately');
    assert.equal(input.thr, 0);
    assert.ok(input.steer > 0.4, 'other finger keeps steering');
    input.update(1 / 60);
    assert.equal(input.throttle, 0);

    // Steering right while left is released reverses the wheel direction and re-centres on release.
    input.setTouch('left', false);
    input.setTouch('right', true);
    for (let i = 0; i < 40; i++) input.update(1 / 60);
    assert.ok(input.steer < -0.85, `right steer ${input.steer}`);
    input.setTouch('right', false);
    for (let i = 0; i < 90; i++) input.update(1 / 60);
    assert.ok(Math.abs(input.steer) < 1e-6, 'wheel returns to centre after release');

    // Brake / reverse pedal also drops immediately on release and eases in faster under a thumb.
    input.setTouch('brake', true);
    input.update(1 / 30);
    assert.ok(input.brake > 0.25, `touch brake eases in quickly (${input.brake})`);
    input.update(0.1);
    assert.ok(input.brake > 0.4, `brake ${input.brake}`);
    input.setTouch('brake', false);
    assert.equal(input.brake, 0, 'brake stops immediately');
    assert.equal(input.brk, 0);

    // Keyboard steering keeps its original, slower progressive rate.
    input.reset();
    target.fire('keydown', { code: 'KeyD', repeat: false, preventDefault() {} });
    for (let i = 0; i < 3; i++) input.update(1 / 60);
    assert.ok(Math.abs(input.steer) > 0.15 && Math.abs(input.steer) < 0.28, `keyboard steering unchanged (${input.steer})`);
    target.fire('keyup', { code: 'KeyD' });
    for (let i = 0; i < 90; i++) input.update(1 / 60);
    assert.ok(Math.abs(input.steer) < 1e-6, 'keyboard steering re-centres');

    // A held keyboard key keeps working alongside touch: letting go of the button does not cut it off.
    target.fire('keydown', { code: 'KeyW', repeat: false, preventDefault() {} });
    input.update(0.15);
    const keyThr = input.thr;
    assert.ok(keyThr > 0.3, 'keyboard W still accelerates');
    input.setTouch('throttle', true);
    input.setTouch('throttle', false);
    assert.ok(input.thr >= keyThr - 1e-9, 'keyboard throttle survives touch release');
    target.fire('keyup', { code: 'KeyW' });
    for (let i = 0; i < 120; i++) input.update(1 / 60);
    assert.equal(input.throttle, 0, 'keyboard release eases off as before');

    // One-shot buttons queue actions and reset clears everything (pause / blur cannot leave stuck input).
    input.trigger('pause');
    assert.equal(input.wasPressed('pause'), true);
    assert.equal(input.wasPressed('pause'), false, 'one-shot is consumed once');
    input.setTouch('throttle', true);
    input.setTouch('horn', true);
    assert.equal(input.horn, true);
    input.reset();
    assert.equal(input.horn, false);
    assert.equal(input.throttle, 0);
    assert.equal(input.steer, 0);
    input.enabled = false;
  } finally {
    if (hadWindow) globalThis.window = prevWindow;
    else delete globalThis.window;
  }
});

console.log(`\n${passed} tests passed`);
