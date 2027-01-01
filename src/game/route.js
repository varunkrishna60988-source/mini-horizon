// The one continuous road. A centripetal Catmull-Rom spline through hand-placed
// control points, resampled every DS metres, with a spatial grid for fast
// "nearest road" queries. Pure maths, no Three.js, so it can be unit-tested.
//
// Heading convention (shared with physics): heading 0 faces -Z,
//   forward = (-sin h, -cos h), right = (cos h, -sin h).

export const DS = 4; // metres between road samples
export const ROAD_HALF_WIDTH = 5; // asphalt incl. shoulders = 10 m
export const LANE_HALF = 3.6; // centre line to the white edge line is one 3.6 m lane

// x, z control points of the closed ring road. One continuous main road with long
// straights and wide, sweeping bends: city -> lake countryside -> mountain pass ->
// gorge bridge -> plains -> wide southern turn -> straight return leg over the
// second gorge bridge -> sweeping turn above the city back to the start. The road
// is one endless loop: there is no start barrier, no junction and no dead end.
const CONTROL = [
  // city straight
  [0, 140], [0, 30], [0, -90], [0, -230], [0, -390], [0, -560], [0, -740], [0, -900],
  // countryside sweep that keeps the lake on the right
  [6, -1000], [26, -1100], [60, -1210], [90, -1330], [100, -1460], [86, -1580], [58, -1700],
  [28, -1810], [4, -1910], [-8, -1990],
  // mountain pass: a wide left-hand sweep (viewpoint on the outside, radius 320 m)
  // then a matching right-hand sweep down past the summit, and a 200 m-radius S back
  // onto the straight run to the gorge bridge
  [-10, -2050], [-16.4, -2113.6], [-35.2, -2174.6], [-65.9, -2230.7], [-107.0, -2279.5],
  [-148.2, -2328.4], [-178.8, -2384.5], [-197.7, -2445.5], [-204.0, -2509.0],
  [-191.9, -2577.6], [-157.0, -2637.8], [-102.1, -2703.0], [-47.1, -2768.3], [-12.2, -2828.6], [0, -2897.1],
  // first gorge bridge (straight across, z = -3000 .. -3110)
  [0, -3060], [0, -3180],
  // plains straight, then a wide U-turn onto the return leg
  [0, -3340], [0, -3540], [0, -3800], [0, -4080], [0, -4320], [0, -4420],
  [27, -4554], [103, -4668], [216, -4743], [350, -4770], [484, -4743], [598, -4668], [673, -4554],
  // return straight north along x = 700 (second gorge bridge at the same gorge)
  [700, -4420], [700, -4200], [700, -3900], [700, -3500], [700, -3180],
  [700, -2880], [700, -2550], [700, -2200], [700, -1850], [700, -1500], [700, -1150], [700, -800],
  [700, -450], [700, -120], [700, 60], [700, 140],
  // sweeping turn above the city back onto the start straight
  [672.6, 274], [598.4, 386.7], [484.4, 462.6], [350, 490], [215.6, 462.6], [101.6, 386.7], [27.4, 274],
];
// Start of the southern U-turn: samples before this belong to the outbound leg,
// samples after to the return leg.
const OUTBOUND_END_XY = [0, -4420];

// The gorge (and bridge) sits across the route here.
export const GORGE_Z = -3055;
export const BRIDGE_Z_FROM = -3000; // first deck z (travelling -Z)
export const BRIDGE_Z_TO = -3110; // last deck z

function dist(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

// Barry-Goldman evaluation of a centripetal Catmull-Rom segment.
function crSegment(p0, p1, p2, p3, steps, out) {
  const a = 0.5;
  const t0 = 0;
  const t1 = t0 + Math.pow(dist(p0, p1), a);
  const t2 = t1 + Math.pow(dist(p1, p2), a);
  const t3 = t2 + Math.pow(dist(p2, p3), a);
  const lerp2 = (A, B, ta, tb, t) => {
    const k = tb === ta ? 0 : (t - ta) / (tb - ta);
    return [A[0] + (B[0] - A[0]) * k, A[1] + (B[1] - A[1]) * k];
  };
  for (let i = 0; i < steps; i++) {
    const t = t1 + ((t2 - t1) * i) / steps;
    const A1 = lerp2(p0, p1, t0, t1, t);
    const A2 = lerp2(p1, p2, t1, t2, t);
    const A3 = lerp2(p2, p3, t2, t3, t);
    const B1 = lerp2(A1, A2, t0, t2, t);
    const B2 = lerp2(A2, A3, t1, t3, t);
    out.push(lerp2(B1, B2, t1, t2, t));
  }
}

function buildPolyline() {
  const pts = CONTROL;
  const N = pts.length;
  const dense = [];
  // closed centripetal Catmull-Rom: every segment wraps around, including the
  // closing segment from the last control point back to the first.
  for (let i = 0; i < N; i++) {
    const p0 = pts[(i - 1 + N) % N];
    const p1 = pts[i];
    const p2 = pts[(i + 1) % N];
    const p3 = pts[(i + 2) % N];
    crSegment(p0, p1, p2, p3, 40, dense);
  }
  dense.push(pts[0]);
  return dense;
}

function resample(dense) {
  // cumulative length
  const cum = [0];
  for (let i = 1; i < dense.length; i++) cum.push(cum[i - 1] + dist(dense[i], dense[i - 1]));
  const total = cum[cum.length - 1];
  // Uniform spacing over the closed loop. The final sample duplicates the first one, so
  // the last segment i = COUNT-2 -> COUNT-1 closes the loop and every consumer that
  // walks consecutive samples (meshes, terrain, nearestRoad) sees a seamless ring.
  const n = Math.max(1, Math.round(total / DS));
  const step = total / n;
  const X = new Float32Array(n + 1);
  const Z = new Float32Array(n + 1);
  let j = 1;
  for (let i = 0; i <= n; i++) {
    const s = Math.min(total, i * step);
    while (j < cum.length - 1 && cum[j] < s) j++;
    const k = (s - cum[j - 1]) / Math.max(1e-9, cum[j] - cum[j - 1]);
    X[i] = dense[j - 1][0] + (dense[j][0] - dense[j - 1][0]) * k;
    Z[i] = dense[j - 1][1] + (dense[j][1] - dense[j - 1][1]) * k;
  }
  X[n] = X[0];
  Z[n] = Z[0];
  return { X, Z, n: n + 1, total };
}

const { X, Z, n: COUNT, total: LOOP_LENGTH } = resample(buildPolyline());

export const ROUTE_X = X;
export const ROUTE_Z = Z;
export const ROUTE_COUNT = COUNT;
export const ROUTE_LENGTH = LOOP_LENGTH;

// Number of unique samples around the ring. Sample COUNT-1 is a copy of sample 0
// (the seam), so neighbour lookups wrap over 0 .. COUNT-2.
export const RING = COUNT - 1;

// Per-sample heading and signed curvature (1/m, + = turning left).
// Computed circularly so the loop seam has no kink in either quantity.
export const ROUTE_H = new Float32Array(COUNT);
export const ROUTE_CURV = new Float32Array(COUNT);
{
  for (let i = 0; i < RING; i++) {
    const a = (i - 1 + RING) % RING;
    const b = (i + 1) % RING;
    ROUTE_H[i] = Math.atan2(-(X[b] - X[a]), -(Z[b] - Z[a]));
  }
  ROUTE_H[COUNT - 1] = ROUTE_H[0];
  for (let i = 0; i < RING; i++) {
    const prev = (i - 1 + RING) % RING;
    const next = (i + 1) % RING;
    // signed shortest angular difference between the two neighbouring headings
    let d = ROUTE_H[next] - ROUTE_H[prev];
    d = Math.atan2(Math.sin(d), Math.cos(d));
    ROUTE_CURV[i] = d / (2 * DS);
  }
  ROUTE_CURV[COUNT - 1] = ROUTE_CURV[0];
}

// Bridge samples: index ranges whose z lies inside the gorge span. The outbound drive
// crosses the gorge once and the return leg crosses it again further east, so there are
// normally two spans (BRIDGE_RUNS). BRIDGE_I0 / BRIDGE_I1 keep describing the first run.
export const BRIDGE = new Uint8Array(COUNT);
export const BRIDGE_RUNS = [];
{
  let runStart = -1;
  for (let i = 0; i < COUNT; i++) {
    const on = Z[i] <= BRIDGE_Z_FROM && Z[i] >= BRIDGE_Z_TO;
    if (on) {
      BRIDGE[i] = 1;
      if (runStart < 0) runStart = i;
    } else if (runStart >= 0) {
      BRIDGE_RUNS.push({ i0: runStart, i1: i - 1 });
      runStart = -1;
    }
  }
  if (runStart >= 0) BRIDGE_RUNS.push({ i0: runStart, i1: COUNT - 1 });
}
export let BRIDGE_I0 = BRIDGE_RUNS.length ? BRIDGE_RUNS[0].i0 : -1;
export let BRIDGE_I1 = BRIDGE_RUNS.length ? BRIDGE_RUNS[0].i1 : -1;

/** True when route sample i belongs to any bridge deck span (used for guardrails, puddles, terrain). */
export function isBridgeSample(i) {
  const k = Math.max(0, Math.min(COUNT - 1, Math.round(i)));
  return BRIDGE[k] === 1;
}
/** True when route sample i is on / right next to a bridge (deck touches segments i-1..i+1). */
export function isBridgeZone(i) {
  for (let k = i - 1; k <= i + 2; k++) {
    if (BRIDGE[Math.max(0, Math.min(COUNT - 1, k))]) return true;
  }
  return false;
}

/** Wrap any arc length / distance along the loop into [0, ROUTE_LENGTH). */
export function wrapS(s) {
  const L = LOOP_LENGTH;
  let v = s % L;
  if (v < 0) v += L;
  return v;
}

// Sample index nearest to the end of the outbound leg (the old end of the road).
// Everything up to here is the classic city -> plains drive; after it the return leg begins.
export const OUTBOUND_END_I = (() => {
  let best = 0, bestD = Infinity;
  for (let i = 0; i < COUNT; i++) {
    const d = Math.hypot(X[i] - OUTBOUND_END_XY[0], Z[i] - OUTBOUND_END_XY[1]);
    if (d < bestD) { bestD = d; best = i; }
  }
  return best;
})();

const TWO_PI = Math.PI * 2;
export function headingAt(i, t = 0) {
  const i2 = Math.min(COUNT - 1, i + 1);
  let d = ROUTE_H[i2] - ROUTE_H[i];
  // shortest signed angular difference without sin/cos/atan2 (values lie in [-2π, 2π])
  if (d > Math.PI) d -= TWO_PI;
  else if (d < -Math.PI) d += TWO_PI;
  return ROUTE_H[i] + d * t;
}

export function indexAtS(s) {
  return Math.max(0, Math.min(COUNT - 1, Math.round(s / DS)));
}

/** First route index whose z has passed `z` (travelling towards -Z). */
export function indexAtZ(z) {
  for (let i = 0; i < COUNT; i++) if (Z[i] <= z) return i;
  return COUNT - 1;
}

export function routeBounds() {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < COUNT; i++) {
    minX = Math.min(minX, X[i]);
    maxX = Math.max(maxX, X[i]);
    minZ = Math.min(minZ, Z[i]);
    maxZ = Math.max(maxZ, Z[i]);
  }
  return { minX, maxX, minZ, maxZ };
}

// ---- spatial grid over segments ---------------------------------------------
// Dense typed-array grid (CSR layout): fixed-size cells over the world bounds covering
// every query radius used by gameplay (up to 400 m). Lookups are a single offset read
// instead of Map hashing, and distances use squared lengths (one sqrt per query).
const CELL = 48;
let GX0 = Infinity, GX1 = -Infinity, GZ0 = Infinity, GZ1 = -Infinity;
for (let i = 0; i < COUNT; i++) {
  if (X[i] < GX0) GX0 = X[i];
  if (X[i] > GX1) GX1 = X[i];
  if (Z[i] < GZ0) GZ0 = Z[i];
  if (Z[i] > GZ1) GZ1 = Z[i];
}
const PAD_CELLS = 12; // generous padding for maxR up to 400 m queries
const GX = Math.floor(GX0 / CELL) - PAD_CELLS;
const GZ = Math.floor(GZ0 / CELL) - PAD_CELLS;
const GW = Math.floor(GX1 / CELL) + PAD_CELLS - GX + 1;
const GH = Math.floor(GZ1 / CELL) + PAD_CELLS - GZ + 1;
const GCELLS = GW * GH;
const gridCount = new Int32Array(GCELLS);
for (let i = 0; i < COUNT - 1; i++) {
  const x0 = Math.min(X[i], X[i + 1]);
  const x1 = Math.max(X[i], X[i + 1]);
  const z0 = Math.min(Z[i], Z[i + 1]);
  const z1 = Math.max(Z[i], Z[i + 1]);
  for (let ix = Math.floor(x0 / CELL); ix <= Math.floor(x1 / CELL); ix++) {
    for (let iz = Math.floor(z0 / CELL); iz <= Math.floor(z1 / CELL); iz++) {
      gridCount[(ix - GX) * GH + (iz - GZ)]++;
    }
  }
}
const gridStart = new Int32Array(GCELLS + 1);
for (let c = 0; c < GCELLS; c++) gridStart[c + 1] = gridStart[c] + gridCount[c];
const gridEnd = new Int32Array(gridStart);
const gridItems = new Int32Array(gridStart[GCELLS]);
for (let i = 0; i < COUNT - 1; i++) {
  const x0 = Math.min(X[i], X[i + 1]);
  const x1 = Math.max(X[i], X[i + 1]);
  const z0 = Math.min(Z[i], Z[i + 1]);
  const z1 = Math.max(Z[i], Z[i + 1]);
  for (let ix = Math.floor(x0 / CELL); ix <= Math.floor(x1 / CELL); ix++) {
    for (let iz = Math.floor(z0 / CELL); iz <= Math.floor(z1 / CELL); iz++) {
      const c = (ix - GX) * GH + (iz - GZ);
      gridItems[gridEnd[c]++] = i;
    }
  }
}

const HIT = { i: 0, t: 0, d: Infinity, lateral: 0, s: 0, cx: 0, cz: 0, heading: 0, bridge: false };
let bestD2 = Infinity;

function scanCell(ix, iz, x, z, skipBridge) {
  if (ix < GX || ix >= GX + GW || iz < GZ || iz >= GZ + GH) return;
  const c = (ix - GX) * GH + (iz - GZ);
  const end = gridStart[c + 1];
  for (let q = gridStart[c]; q < end; q++) {
    const i = gridItems[q];
    if (skipBridge && BRIDGE[i] && BRIDGE[i + 1]) continue;
    const ax = X[i], az = Z[i];
    const dx = X[i + 1] - ax, dz = Z[i + 1] - az;
    const len2 = dx * dx + dz * dz;
    let t = ((x - ax) * dx + (z - az) * dz) / len2;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const px = ax + dx * t, pz = az + dz * t;
    const ex = x - px, ez = z - pz;
    const d2 = ex * ex + ez * ez;
    if (d2 < bestD2) {
      bestD2 = d2;
      HIT.i = i;
      HIT.t = t;
      HIT.cx = px;
      HIT.cz = pz;
    }
  }
}

/**
 * Nearest point on the road within maxR metres, or null. The returned object is
 * shared and overwritten by the next call: copy what you need.
 * skipBridge: ignore the bridge deck (used for terrain, which passes under it).
 */
export function nearestRoad(x, z, maxR = 400, skipBridge = false) {
  bestD2 = Infinity;
  const cx = Math.floor(x / CELL);
  const cz = Math.floor(z / CELL);
  const maxK = Math.ceil(maxR / CELL) + 1;
  for (let k = 0; k <= maxK; k++) {
    if (k === 0) scanCell(cx, cz, x, z, skipBridge);
    else {
      for (let ix = cx - k; ix <= cx + k; ix++) {
        scanCell(ix, cz - k, x, z, skipBridge);
        scanCell(ix, cz + k, x, z, skipBridge);
      }
      for (let iz = cz - k + 1; iz <= cz + k - 1; iz++) {
        scanCell(cx - k, iz, x, z, skipBridge);
        scanCell(cx + k, iz, x, z, skipBridge);
      }
    }
    if (bestD2 <= k * CELL * k * CELL) break;
  }
  if (!(bestD2 <= maxR * maxR)) return null;
  HIT.d = Math.sqrt(bestD2);
  const i = HIT.i;
  const h = headingAt(i, HIT.t);
  HIT.heading = h;
  HIT.s = (i + HIT.t) * DS;
  const ch = Math.cos(h), sh = Math.sin(h);
  HIT.lateral = (x - HIT.cx) * ch - (z - HIT.cz) * sh;
  HIT.bridge = !!(BRIDGE[i] && BRIDGE[i + 1]);
  return HIT;
}

/** World position of the road centre at arc length s, plus lateral offset. */
export function pointAtS(s, lateral = 0, out = null) {
  const f = Math.max(0, Math.min(COUNT - 1.0001, s / DS));
  const i = Math.floor(f);
  const t = f - i;
  const h = headingAt(i, t);
  const cx = X[i] + (X[i + 1] - X[i]) * t;
  const cz = Z[i] + (Z[i + 1] - Z[i]) * t;
  const p = out || {};
  p.x = cx + Math.cos(h) * lateral;
  p.z = cz - Math.sin(h) * lateral;
  p.heading = h;
  p.i = i;
  p.t = t;
  return p;
}

export function minTurnRadius(from = 0, to = COUNT - 1) {
  let m = Infinity;
  for (let i = Math.max(1, from); i < Math.min(COUNT - 1, to); i++) {
    const c = Math.abs(ROUTE_CURV[i]);
    if (c > 1e-6) m = Math.min(m, 1 / c);
  }
  return m;
}
