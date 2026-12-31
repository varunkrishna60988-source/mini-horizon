// Where the notable road features are. Pure data derived from the route and stations,
// shared by terrain (flattening), road meshes, buildings and scenery.

import {
  ROUTE_COUNT, ROUTE_Z, ROUTE_CURV, DS, indexAtZ, OUTBOUND_END_I, BRIDGE_I0, BRIDGE_I1,
} from './route.js';
import { STATIONS, LAKE_CX, LAKE_R, LAKE_DEPTH } from './terrain.js';

export const CITY_END_Z = -990; // pavements, street lights and buildings stop here (outbound leg)
export const MOUNTAIN_ROAD_Z = [-1780, -3330]; // yellow centre line, sharper bends, chevrons
// the lake basin lives in terrain.js (it must stay free of imports from here),
// re-exported so scenery code has one obvious place to look
export { LAKE_CX, LAKE_R, LAKE_DEPTH };
export const LAKE_Z = [-1400, -1200]; // lake basin: centre band where a lake depression sits

// The road is one continuous loop with no junctions: there are no cross streets.
// What the city street does have are signal-controlled mid-block pedestrian
// crossings. Each entry is an arc-length position `s` along the route (metres
// from the start line, on the outbound leg through the city) plus a phase offset
// so neighbouring crossings do not flash green in lock-step.
export const CROSS_STREETS = [
  { id: 'harbor-gate', name: 'Harbor Gate', s: 236, offset: 0.0 },
  { id: 'central', name: 'Central Avenue', s: 476, offset: 4.4 },
  { id: 'market', name: 'Market Street', s: 712, offset: 9.1 },
  { id: 'garden', name: 'Garden Row', s: 908, offset: 2.6 },
  { id: 'south-gate', name: 'South Gate', s: 1080, offset: 6.8 },
];
export const SIGNAL_STREETS = CROSS_STREETS;

/** True when the arc-length position is within `half` metres of a pedestrian crossing. */
export function nearCrossing(s, half = 3.6) {
  return CROSS_STREETS.some((c) => Math.abs(c.s - s) <= half);
}

/** Arc length at which the city street ends and the lakeside countryside begins. */
export const CITY_S_END = ROUTE_Z.findIndex((z) => z <= CITY_END_Z) * DS;

/** Downtown core along the street (arc length): tallest buildings and the neon district. */
export const DOWNTOWN_S = [CITY_S_END * 0.36, CITY_S_END * 0.86];
export function isDowntownS(s) {
  return s >= DOWNTOWN_S[0] && s <= DOWNTOWN_S[1];
}

/** Scenic viewpoint: a pull-off on the outside of the sweeping mountain bend (right-hand side). */
export const VIEWPOINT = (() => {
  let best = indexAtZ(-2229), bestC = 0;
  const lo = indexAtZ(-2150), hi = Math.min(indexAtZ(-2330), OUTBOUND_END_I);
  for (let i = lo; i < hi; i++) {
    if (ROUTE_CURV[i] > bestC) { bestC = ROUTE_CURV[i]; best = i; } // left-hand bend: outer side is the right
  }
  return { i0: best - 5, i1: best + 5, centre: best, side: 1, extra: 9 };
})();

export function isMountainRoad(i) {
  return ROUTE_Z[i] <= MOUNTAIN_ROAD_Z[0] && ROUTE_Z[i] >= MOUNTAIN_ROAD_Z[1];
}
export function isCity(i) {
  return ROUTE_Z[i] > CITY_END_Z;
}
export function nearStation(i, margin = 45) {
  return STATIONS.some((st) => Math.abs(i * DS - st.s) < margin);
}
export { ROUTE_COUNT, BRIDGE_I0, BRIDGE_I1 };
