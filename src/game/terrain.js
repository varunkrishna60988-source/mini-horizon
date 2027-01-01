// Continuous world: one heightfield for the whole map plus the road's elevation
// profile, bridge, gorge and petrol-station pads. Pure maths (no Three.js).
//
// terrainHeight(x,z)  - the land itself (the bridge deck is NOT part of it)
// groundHeight(x,z)   - what the car drives on (land, or the bridge deck)

import {
  ROUTE_X,
  ROUTE_Z,
  ROUTE_COUNT,
  ROUTE_CURV,
  ROUTE_LENGTH,
  BRIDGE_RUNS,
  RING,
  OUTBOUND_END_I,
  GORGE_Z,
  DS,
  ROAD_HALF_WIDTH,
  nearestRoad,
  pointAtS,
  routeBounds,
  wrapS,
} from './route.js';

// ---- lake basin constants (defined here so terrain.js stays a leaf) ----
export const LAKE_CX = 300; // lake centre x (east side of the road)
export const LAKE_R = 105; // lake radius
export const LAKE_DEPTH = 5; // metres below surrounding land

export function smoothstep(a, b, x) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}
export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const lerp = (a, b, t) => a + (b - a) * t;

// ---- deterministic value noise ----------------------------------------------
function hash(ix, iz) {
  let h = Math.imul(ix, 374761393) + Math.imul(iz, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967295;
}
export function noise2(x, z) {
  const ix = Math.floor(x), iz = Math.floor(z);
  const fx = x - ix, fz = z - iz;
  const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const v = fz * fz * fz * (fz * (fz * 6 - 15) + 10);
  const a = hash(ix, iz), b = hash(ix + 1, iz), c = hash(ix, iz + 1), d = hash(ix + 1, iz + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
export function fbm(x, z, oct = 4) {
  let sum = 0, amp = 0.5, f = 1, norm = 0;
  for (let i = 0; i < oct; i++) {
    sum += amp * noise2(x * f + i * 17.3, z * f - i * 9.1);
    norm += amp;
    amp *= 0.5;
    f *= 2.03;
  }
  return sum / norm; // 0..1
}
function ridged(x, z, oct = 5) {
  let sum = 0, amp = 0.5, f = 1, norm = 0, prev = 1;
  for (let i = 0; i < oct; i++) {
    let n = 1 - Math.abs(noise2(x * f + i * 31.7, z * f + i * 11.3) * 2 - 1);
    n = n * n * prev;
    prev = clamp(n * 1.6, 0, 1);
    sum += n * amp;
    norm += amp;
    amp *= 0.5;
    f *= 2.1;
  }
  return sum / norm;
}

// ---- zones (used only for scenery and colour; there are no labels in-game) ---
export function zoneWeights(z) {
  const city = 1 - smoothstep(-900, -1150, z);
  const mountain = smoothstep(-1650, -1950, z) * (1 - smoothstep(-3100, -3400, z));
  const plains = smoothstep(-3150, -3500, z);
  const country = Math.max(0, 1 - city - mountain - plains);
  return { city, country, mountain, plains };
}
export function aridity(z) {
  return smoothstep(-3250, -3900, z);
}

const BASE = [
  [400, 5], [-900, 5], [-1150, 10], [-1700, 26], [-2050, 50], [-2500, 105],
  [-2850, 135], [-3050, 125], [-3250, 105], [-3600, 85], [-4000, 68], [-4700, 60],
];
function baseElevation(z) {
  if (z >= BASE[0][0]) return BASE[0][1];
  for (let i = 1; i < BASE.length; i++) {
    if (z >= BASE[i][0]) {
      const t = smoothstep(BASE[i - 1][0], BASE[i][0], z);
      return lerp(BASE[i - 1][1], BASE[i][1], t);
    }
  }
  return BASE[BASE.length - 1][1];
}
function hillAmplitude(z) {
  const w = zoneWeights(z);
  return w.city * 2.2 + w.country * 15 + w.mountain * 24 + w.plains * 8;
}
function mountainMask(z) {
  return smoothstep(-1500, -2000, z) * (1 - smoothstep(-2950, -3400, z));
}

const GORGE_DEPTH = 40;
export function gorge(x, z) {
  const dz = Math.abs(z - GORGE_Z + (noise2(x * 0.02, 5.5) - 0.5) * 16);
  return GORGE_DEPTH * (1 - smoothstep(30, 78, dz));
}

// The road cross-section. Everything within CORRIDOR_FLAT metres of the road centre is a
// level roadbed shelf (carriageway, guardrail strip, pavement/forecourt edge). Beyond it
// the terrain eases back into the natural landscape over CORRIDOR_BLEND metres with a
// smoothstep whose slope starts at zero, so the hillside can never wall off the road.
const CORRIDOR_FLAT = 13;
const CORRIDOR_BLEND = 140;
// Mountain ridges only start rising once the terrain is well outside that cleared shelf.
const MOUNTAIN_START = 70;

// ---- lake basin ---------------------------------------------------------------
// A shallow depression at the east side of the road in the countryside zone
// that collects rain water and becomes a lake surface
export function lakeBasin(x, z) {
  const dx = x - LAKE_CX;
  const dz = z - ((-1300) + 5); // approximate z; the caller passes exact z
  const d2 = dx * dx + dz * dz;
  if (d2 > LAKE_R * LAKE_R) return 0;
  // bowl shape: deepest at centre, shallower at edges
  const d = Math.sqrt(d2);
  return -LAKE_DEPTH * (1 - smoothstep(0, LAKE_R - 20, d)) * (1 - smoothstep(LAKE_R - 5, LAKE_R, d));
}

/** Natural ground before the road is cut into it. d = distance to the road. */
export function natural(x, z, d = 400, withGorge = true) {
  const w = zoneWeights(z);
  const amp = w.city * 2.2 + w.country * 15 + w.mountain * 24 + w.plains * 8;
  let h = baseElevation(z);
  h += (fbm(x * 0.0045 + 7.3, z * 0.0045 - 2.1, 4) * 2 - 1) * amp;
  h += (fbm(x * 0.03, z * 0.03, 3) - 0.5) * 2 * (0.6 + w.mountain * 2.2 + w.country * 1.2);

  // lake basin - a shallow depression at the east side of the road
  h += lakeBasin(x, z);

  const M = mountainMask(z);
  if (M > 0) {
    const m = smoothstep(MOUNTAIN_START, 330, d);
    if (m > 0) {
      const wx = (fbm(x * 0.0016 + 3, z * 0.0016, 2) - 0.5) * 220;
      const wz = (fbm(x * 0.0016, z * 0.0016 + 9, 2) - 0.5) * 220;
      const r = ridged((x + wx) * 0.0021, (z + wz) * 0.0021, 5);
      const peak = Math.pow(r, 1.65);
      const crag = (fbm(x * 0.012, z * 0.012, 4) - 0.5) * 2;
      h += M * m * (350 * peak + 55 * crag * (0.3 + peak));
    }
  }
  const a = aridity(z);
  if (a > 0) {
    const dune = Math.pow(0.5 + 0.5 * Math.sin(x * 0.028 + z * 0.011 + (fbm(x * 0.006, z * 0.006, 2) - 0.5) * 9), 2);
    h += a * (dune * 6.5 + (fbm(x * 0.0035, z * 0.0035, 3) - 0.5) * 14);
  }
  if (withGorge) h -= gorge(x, z);
  return h;
}

// ---- road elevation profile ---------------------------------------------------
// The route is a closed ring, so every filter here wraps around the seam (sample
// RING is a duplicate of sample 0 and is filled in at the end).
export const ROAD_Y = (() => {
  const M = RING;
  let y = new Float32Array(M);
  for (let i = 0; i < M; i++) y[i] = natural(ROUTE_X[i], ROUTE_Z[i], 0, false);
  for (let pass = 0; pass < 4; pass++) {
    const out = new Float32Array(M);
    for (let i = 0; i < M; i++) {
      let s = 0;
      for (let k = -6; k <= 6; k++) s += y[(((i + k) % M) + M) % M];
      out[i] = s / 13;
    }
    y = out;
  }
  // Keep grades gentle all the way around the loop: relax each sample into the range
  // allowed by both of its circular neighbours until nothing moves. Around the two
  // outbound stations outside the city the allowed grade dips to a few percent, which
  // carves a short, nearly level shelf into the profile for each forecourt.
  const STATION_SHELVES = [
    { z: -2140, flat: 78, ramp: 96, cap: 0.024 }, // mountain pass
    { z: -3560, flat: 78, ramp: 96, cap: 0.024 }, // high plains
  ];
  const gradeCapAt = (i) => {
    let cap = 0.085;
    if (i < OUTBOUND_END_I) {
      const z = ROUTE_Z[i];
      for (const sh of STATION_SHELVES) {
        const k = 1 - smoothstep(sh.flat, sh.flat + sh.ramp, Math.abs(z - sh.z));
        const c = lerp(0.085, sh.cap, k);
        if (c < cap) cap = c;
      }
    }
    return cap;
  };
  // Maximum elevation step between sample i and sample i + 1.
  const edgeCap = new Float32Array(M);
  for (let i = 0; i < M; i++) edgeCap[i] = Math.min(gradeCapAt(i), gradeCapAt((i + 1) % M)) * DS;
  for (let it = 0; it < 60; it++) {
    let moved = 0;
    // Forward sweep: each sample may not exceed the previous one by more than its cap.
    for (let i = 0; i < M; i++) {
      const pi = (i - 1 + M) % M;
      const prev = y[pi], cap = edgeCap[pi];
      const t = clamp(y[i], prev - cap, prev + cap);
      moved = Math.max(moved, Math.abs(t - y[i]));
      y[i] = t;
    }
    // Backward sweep: same constraint from the next sample, closing the ring at the seam.
    for (let i = M - 1; i >= 0; i--) {
      const next = y[(i + 1) % M], cap = edgeCap[i];
      const t = clamp(y[i], next - cap, next + cap);
      moved = Math.max(moved, Math.abs(t - y[i]));
      y[i] = t;
    }
    if (moved < 1e-5) break;
  }
  // Round off any slope kinks left where the grade limit kicked in. A convex
  // combination of slopes can only get gentler, so the 8.5% cap still holds.
  for (let pass = 0; pass < 6; pass++) {
    const out = new Float32Array(M);
    for (let i = 0; i < M; i++) {
      out[i] = 0.25 * y[(i - 1 + M) % M] + 0.5 * y[i] + 0.25 * y[(i + 1) % M];
    }
    y = out;
  }
  // each bridge deck is a straight, smooth span between its abutments
  for (const run of BRIDGE_RUNS) {
    const ia = (run.i0 - 1 + M) % M, ib = (run.i1 + 1) % M;
    const a = y[ia], b = y[ib];
    const span = run.i1 + 1 - (run.i0 - 1);
    for (let i = run.i0; i <= run.i1; i++) y[i % M] = a + ((b - a) * (i - (run.i0 - 1))) / span;
  }
  // Ease the grade change where each deck meets the hillside: a few gentle relaxation
  // passes round off the join at both abutments, turning what would be a sharp crest
  // into a smooth sag curve (and keeping every slope within the 8.5% cap).
  for (let pass = 0; pass < 12; pass++) {
    const out = new Float32Array(M);
    for (let i = 0; i < M; i++) out[i] = 0.25 * y[(i - 1 + M) % M] + 0.5 * y[i] + 0.25 * y[(i + 1) % M];
    y = out;
  }
  const full = new Float32Array(ROUTE_COUNT);
  full.set(y, 0);
  full[ROUTE_COUNT - 1] = y[0];
  return full;
})();

export function roadYAt(i, t = 0) {
  const j = Math.min(ROUTE_COUNT - 1, i + 1);
  return ROAD_Y[i] + (ROAD_Y[j] - ROAD_Y[i]) * t;
}
export function roadYAtS(s) {
  const f = clamp(s / DS, 0, ROUTE_COUNT - 1.0001);
  const i = Math.floor(f);
  return roadYAt(i, f - i);
}
export function gradeAt(i) {
  const a = Math.max(0, i - 1), b = Math.min(ROUTE_COUNT - 1, i + 1);
  return (ROAD_Y[b] - ROAD_Y[a]) / ((b - a) * DS);
}

// ---- petrol stations -----------------------------------------------------------
export const STATION_OFFSET = 19; // station origin is this far right of the road centre
export const STATION_RADIUS = 11; // refuel zone around the station origin
export const STATION_PAD = { cx: 11, r: 40, blend: 26 }; // flattened area (local x, metres)

const STATION_DEFS = [
  { id: 'harbor', name: 'Harbor Fuel', zone: 'city', z: -430 },
  { id: 'pinecrest', name: 'Pinecrest Fuel', zone: 'mountain', z: -2140 },
  { id: 'oasis', name: 'Oasis Fuel', zone: 'plains', z: -3560 },
];

function pickStationIndex(zTarget) {
  let best = -1, bestScore = Infinity;
  // stations live along the classic outbound city -> plains leg, never on the return leg
  const hi = Math.min(ROUTE_COUNT - 5, OUTBOUND_END_I);
  for (let i = 5; i < hi; i++) {
    if (Math.abs(ROUTE_Z[i] - zTarget) > 70) continue;
    let curv = 0;
    for (let k = -12; k <= 12; k++) curv = Math.max(curv, Math.abs(ROUTE_CURV[Math.min(ROUTE_COUNT - 2, Math.max(1, i + k))]));
    const score = curv * 2000 + Math.abs(gradeAt(i)) * 60 + Math.abs(ROUTE_Z[i] - zTarget) * 0.002;
    if (score < bestScore) { bestScore = score; best = i; }
  }
  return best;
}

export const STATIONS = STATION_DEFS.map((def) => {
  const i = pickStationIndex(def.z);
  const s = i * DS;
  const p = pointAtS(s, STATION_OFFSET);
  return { id: def.id, name: def.name, zone: def.zone, s, x: p.x, z: p.z, heading: p.heading, y: ROAD_Y[i] };
});

/** Station-local (lx = away from the road, lz = backwards) to world. */
export function stationToWorld(st, lx, lz) {
  const c = Math.cos(st.heading), sn = Math.sin(st.heading);
  return { x: st.x + lx * c + lz * sn, z: st.z - lx * sn + lz * c };
}
function worldToStation(st, x, z) {
  const c = Math.cos(st.heading), sn = Math.sin(st.heading);
  const dx = x - st.x, dz = z - st.z;
  return { lx: dx * c - dz * sn, lz: dx * sn + dz * c };
}

export function nearestStation(x, z, out = null) {
  let best = null, bestD2 = Infinity;
  for (let i = 0; i < STATIONS.length; i++) {
    const s = STATIONS[i];
    const dx = s.x - x, dz = s.z - z;
    const d2 = dx * dx + dz * dz;
    if (d2 < bestD2) { bestD2 = d2; best = s; }
  }
  const res = out || {};
  res.station = best;
  res.distance = Math.sqrt(bestD2);
  return res;
}
const STATION_RADIUS2 = STATION_RADIUS * STATION_RADIUS;
export function stationInRange(x, z) {
  for (let i = 0; i < STATIONS.length; i++) {
    const s = STATIONS[i];
    const dx = s.x - x, dz = s.z - z;
    if (dx * dx + dz * dz <= STATION_RADIUS2) return s;
  }
  return null;
}

/** Height of the forecourt surface at station-local lz: it follows the road's own grade. */
export function stationPadY(st, lz) {
  return roadYAtS(st.s - lz);
}

function padBlend(x, z, h) {
  let hit = null, hitChecked = false;
  for (let si = 0; si < STATIONS.length; si++) {
    const st = STATIONS[si];
    const dx = x - st.x, dz = z - st.z;
    if (dx * dx + dz * dz > 120 * 120) continue;
    const c = Math.cos(st.heading), sn = Math.sin(st.heading);
    const lx = dx * c - dz * sn;
    const lz = dx * sn + dz * c;
    // rounded-box distance to the forecourt
    const qx = Math.max(0, Math.abs(lx - STATION_PAD.cx) - 26);
    const qz = Math.max(0, Math.abs(lz) - 32);
    const q = Math.sqrt(qx * qx + qz * qz);
    let k = 1 - smoothstep(0, STATION_PAD.blend, q);
    if (k <= 0) continue;
    // Never let the forecourt blend lift or dent the asphalt itself: fade it
    // out across the road edge so the carriageway keeps its own exact profile.
    if (!hitChecked) { hitChecked = true; hit = nearestRoad(x, z, 40, true); }
    if (hit) k *= smoothstep(6.5, 12, Math.abs(hit.lateral));
    if (k > 0) h = lerp(h, stationPadY(st, lz), k);
  }
  return h;
}

// ---- height queries --------------------------------------------------------------

// A scenic pull-off at the outside of the sweeping mountain bend widens the flat road
// corridor. (Index range is found from the route itself so terrain.js stays independent of layout.js.)
export const VIEWPOINT_BULGE = (() => {
  let best = 0, bestC = 0;
  for (let i = 4; i < OUTBOUND_END_I; i++) {
    if (ROUTE_Z[i] < -2150 && ROUTE_Z[i] > -2330 && ROUTE_CURV[i] > bestC) { bestC = ROUTE_CURV[i]; best = i; }
  }
  return { i0: best - 5, i1: best + 5, extra: 9, side: 1 };
})();

function corridorExtraAt(i, lateral) {
  const v = VIEWPOINT_BULGE;
  if (lateral * v.side <= 0 || i < v.i0 - 3 || i > v.i1 + 3) return 0;
  const k = smoothstep(v.i0 - 3, v.i0 + 1, i) * (1 - smoothstep(v.i1 - 1, v.i1 + 3, i));
  return v.extra * k;
}

/** Half-width of the level, obstacle-free roadbed shelf at a nearest-road hit. */
export function roadClearance(hit) {
  return CORRIDOR_FLAT + (hit ? corridorExtraAt(hit.i, hit.lateral) : 0);
}

// The roadbed sits a hair below the asphalt (which itself floats ASPHALT_DY above
// ROAD_Y) so that linear interpolation of the 7 m terrain mesh can never poke up
// through the road surface, even on tight, steep bends. `visual` adds the extra
// clearance used only by the rendered terrain mesh; physics queries use the
// analytic surface (which stays within a few centimetres of ROAD_Y).
const ROADBED_SINK = 0.035;
// Bridge abutment apron: how far under a deck, and how far sideways, the ground stays
// pinned just below the asphalt so coarse terrain triangles can never poke through it.
const APRON_HALF = 13.5;
const APRON_FADE = 16.5;
const APRON_LEN = 22;
const APRON_END = 30;
// Beyond an abutment, how far along the deck the hillside blending fades back to the
// natural gorge (keeps the banks beside the bridge end smooth while leaving the
// valley under mid-span deep and untouched).
const BRIDGE_FADE_START = 16;
const BRIDGE_FADE_END = 48;

export function terrainHeight(x, z, visual = false, knownHit = null) {
  // Nearest road of any kind: tells us whether the point is beside an ordinary road,
  // under a bridge deck, or out in open country. `knownHit` lets callers (groundHeight)
  // pass a hit they already obtained for the same point, avoiding a second grid scan.
  const a = knownHit || nearestRoad(x, z, 340, false);
  const hasAll = !!a;
  let allI = 0, allT = 0, allD = 340, allS = 0, allBridge = false, allLat = 0;
  if (hasAll) { allI = a.i; allT = a.t; allD = a.d; allS = a.s; allBridge = a.bridge; allLat = a.lateral; }

  // Nearest non-bridge stretch of road (same point when the nearest feature is not a deck).
  let hasNb = false, nbI = 0, nbT = 0, nbD = 340, nbLat = 0;
  if (hasAll && !allBridge) {
    hasNb = true; nbI = allI; nbT = allT; nbD = allD; nbLat = allLat;
  } else if (allBridge) {
    const b = nearestRoad(x, z, 340, true);
    if (b) { hasNb = true; nbI = b.i; nbT = b.t; nbD = b.d; nbLat = b.lateral; }
  }

  // Natural land, with the mountain term suppressed close to the road (mountains only
  // grow outside the corridor). Under a bridge allD is the distance to the deck, so the
  // valley floor stays natural there.
  const nat = natural(x, z, allD, true);
  const sink = ROADBED_SINK + (visual ? 0.045 : 0);
  let h = nat;

  if (hasNb) {
    const yc = roadYAt(nbI, nbT);
    const extra = corridorExtraAt(nbI, nbLat);
    const flatW = CORRIDOR_FLAT + extra;
    const dEff = Math.max(0, nbD - extra);
    let hc;
    if (dEff <= CORRIDOR_FLAT) {
      // Continuous cleared, level shelf: road, shoulders, guardrails, pavements and
      // roadside furniture all sit over the same road elevation, safely sunk below it.
      hc = yc;
    } else {
      // Smooth hillside/embankment: zero slope at the shelf edge, natural ground at the
      // outer end. The wide blend keeps mountain slopes gentle next to the carriageway.
      const t = smoothstep(CORRIDOR_FLAT, CORRIDOR_FLAT + CORRIDOR_BLEND, dEff);
      hc = yc + (nat - yc) * t;
    }
    // Sink the whole flat shelf (and fade the sink out through the first metres of the
    // blend) so no coarse triangle can ever rise through the asphalt.
    hc -= sink * (1 - smoothstep(flatW - 1.5, flatW + 0.5, nbD));
    h = hc;
  }

  if (hasAll && allBridge) {
    // Distance along the deck from its nearest end.
    let e = Infinity;
    for (const run of BRIDGE_RUNS) {
      const s0 = run.i0 * DS, s1 = (run.i1 + 1) * DS;
      if (allS >= s0 && allS <= s1) e = Math.min(allS - s0, s1 - allS);
    }
    if (hasNb) {
      // Let the approach-road cut continue a little way beside each bridge end, then
      // ease completely back to the natural valley as we move under the span.
      const k = smoothstep(BRIDGE_FADE_START, BRIDGE_FADE_END, e);
      h = lerp(h, nat, k);
    }
    // Apron under the first metres of each deck (never lifts, only clips downward).
    if (e < APRON_END) {
      const ka = (1 - smoothstep(APRON_HALF, APRON_FADE, allD)) * (1 - smoothstep(APRON_LEN, APRON_END, e));
      h = Math.min(h, roadYAt(allI, allT) - sink * ka);
    }
  }
  return padBlend(x, z, h);
}

/** Height the car rests on: the road deck on the carriageway, otherwise the land. */
export function groundHeight(x, z) {
  const hit = nearestRoad(x, z, 40, false);
  if (hit && Math.abs(hit.lateral) < ROAD_HALF_WIDTH + 1.4) return roadYAt(hit.i, hit.t);
  // When a hit within 40 m exists it is also the global nearest road, so terrainHeight
  // can reuse it instead of rescanning the grid with a 340 m radius.
  return terrainHeight(x, z, false, hit || null);
}

export function groundGradient(x, z, out = null) {
  const e = 1.4;
  const g = out || {};
  g.x = (groundHeight(x + e, z) - groundHeight(x - e, z)) / (2 * e);
  g.z = (groundHeight(x, z + e) - groundHeight(x, z - e)) / (2 * e);
  return g;
}

export function terrainSlope(x, z) {
  const e = 2;
  const gx = (terrainHeight(x + e, z) - terrainHeight(x - e, z)) / (2 * e);
  const gz = (terrainHeight(x, z + e) - terrainHeight(x, z - e)) / (2 * e);
  return Math.hypot(gx, gz);
}

/** Road query for physics: lateral offset and whether the car is on the asphalt. */
export function roadContact(x, z, out = null) {
  const hit = nearestRoad(x, z, 60, false);
  const c = out || {};
  if (!hit) {
    c.onRoad = false; c.lateral = 99; c.s = 0; c.bridge = false;
    return c;
  }
  c.onRoad = Math.abs(hit.lateral) < ROAD_HALF_WIDTH + 1.0;
  c.lateral = hit.lateral;
  c.s = hit.s;
  c.bridge = hit.bridge;
  return c;
}

// ---- world bounds, start, progress -----------------------------------------------
const RB = routeBounds();
export const WORLD = {
  xMin: RB.minX - 280,
  xMax: RB.maxX + 280,
  zStart: RB.maxZ + 120,
  zEnd: RB.minZ - 100,
  length: ROUTE_LENGTH,
};

export const START_S = 64;
export function startPose() {
  const p = pointAtS(START_S, 0);
  return { x: p.x, z: p.z, heading: p.heading };
}

/**
 * A safe pose back on the centre line nearest to (x, z). Used to rescue the car
 * when it is wedged off-road, has fallen out of the world or is stuck against a
 * barrier - the player is always put back on tarmac, facing down the road.
 */
export function roadRespawnPose(x, z) {
  const hit = nearestRoad(x, z, 400);
  if (!hit) return startPose();
  const p = pointAtS(hit.s, 0);
  return { x: p.x, z: p.z, heading: p.heading };
}

/** Progress around the current lap, 0..1. The loop wraps, so the journey never ends. */
export function journeyProgress(s) {
  return wrapS(s || 0) / ROUTE_LENGTH;
}

export { ROUTE_LENGTH, ROAD_HALF_WIDTH, GORGE_Z };
