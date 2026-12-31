// Pure geometry for the player's car (no three.js import, so it can be unit-tested in Node).
//
// The body is ONE closed, lofted surface: cross-sections taken every few centimetres from the
// nose to the tail. Each section runs from the underbody up the flank, over the shoulder,
// through the greenhouse (with tumblehome) to the roof centreline and back down the other side.
// The roof is part of the same surface, so there is no way for it to have missing geometry.
// Wheel arches are cut into the sections themselves (circular outline, recessed wall, dark liner).
//
// Axes: x = right, y = up, z = backwards (the car faces -z). Units: metres.

export const DIM = {
  length: 4.52,
  width: 1.88,
  height: 1.30,
  wheelX: 0.805,
  wheelZ: 1.24,
  wheelR: 0.34,
  zFront: -2.26,
  zRear: 2.26,
  beltY: 0.88,
};

const ARCH_R = 0.385; // tight sporty wheel arch radius
const ARCH_WALL = 0.62; // half-width of the recessed wheel-well wall

// Porsche 911 (992-inspired) cross-sections: low wide front, sculpted sloping fastback flyline,
// wide muscular rear haunches.
//        z      y0    yb    yr    wm    wb    wr   crown
const ROWS = [
  [-2.260, 0.18, 0.60, 0.60, 0.62, 0.58, 0.52, 0.028],
  [-2.200, 0.16, 0.66, 0.66, 0.78, 0.72, 0.64, 0.032],
  [-2.080, 0.15, 0.73, 0.73, 0.88, 0.81, 0.72, 0.035],
  [-1.900, 0.15, 0.79, 0.79, 0.905, 0.835, 0.73, 0.032],
  [-1.600, 0.15, 0.86, 0.86, 0.912, 0.845, 0.71, 0.028],
  [-1.240, 0.15, 0.92, 0.92, 0.918, 0.855, 0.70, 0.025],
  [-0.980, 0.15, 0.90, 0.91, 0.912, 0.855, 0.69, 0.024],
  [-0.680, 0.15, 0.89, 1.09, 0.908, 0.852, 0.67, 0.026],
  [-0.250, 0.15, 0.89, 1.26, 0.908, 0.852, 0.64, 0.028],
  [0.100,  0.15, 0.895, 1.275, 0.914, 0.858, 0.63, 0.028],
  [0.450,  0.15, 0.90, 1.245, 0.926, 0.868, 0.64, 0.028],
  [0.850,  0.15, 0.915, 1.135, 0.938, 0.880, 0.66, 0.028],
  [1.240,  0.15, 0.93, 1.02, 0.940, 0.882, 0.69, 0.028],
  [1.600,  0.15, 0.925, 0.94, 0.935, 0.875, 0.71, 0.028],
  [1.920,  0.17, 0.895, 0.895, 0.912, 0.848, 0.71, 0.028],
  [2.120,  0.20, 0.860, 0.860, 0.868, 0.805, 0.67, 0.026],
  [2.210,  0.24, 0.825, 0.825, 0.790, 0.730, 0.61, 0.025],
  [2.260,  0.29, 0.780, 0.780, 0.640, 0.590, 0.48, 0.025],
];

// ---- monotone cubic interpolation of each table column
function makeSpline(col) {
  const n = ROWS.length;
  const xs = ROWS.map((r) => r[0]);
  const ys = ROWS.map((r) => r[col]);
  const d = [];
  for (let i = 0; i < n - 1; i++) d.push((ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]));
  const m = new Array(n);
  m[0] = d[0];
  m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
  for (let i = 0; i < n - 1; i++) { // Fritsch-Carlson limiter keeps it monotone between rows
    if (d[i] === 0) { m[i] = 0; m[i + 1] = 0; continue; }
    const a = m[i] / d[i], b = m[i + 1] / d[i], s = a * a + b * b;
    if (s > 9) { const t = 3 / Math.sqrt(s); m[i] = t * a * d[i]; m[i + 1] = t * b * d[i]; }
  }
  return (z) => {
    if (z <= xs[0]) return ys[0];
    if (z >= xs[n - 1]) return ys[n - 1];
    let i = 0;
    while (z > xs[i + 1]) i++;
    const h = xs[i + 1] - xs[i], t = (z - xs[i]) / h, t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * h * m[i] + (-2 * t3 + 3 * t2) * ys[i + 1] + (t3 - t2) * h * m[i + 1];
  };
}
const SPL = { y0: makeSpline(1), yb: makeSpline(2), yr: makeSpline(3), wm: makeSpline(4), wb: makeSpline(5), wr: makeSpline(6), crown: makeSpline(7) };

const sstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const lerp = (a, b, t) => a + (b - a) * t;

/** All cross-section parameters at body position z. */
export function params(z) {
  const P = {
    z,
    y0: SPL.y0(z), yb: SPL.yb(z), yr: Math.max(SPL.yr(z), SPL.yb(z)), wm: SPL.wm(z), wb: SPL.wb(z), wr: SPL.wr(z), crown: SPL.crown(z),
  };
  // wheel arch: circular outline, open from the sill upwards, recessed wall inside
  let arch = 0, archTop = 0;
  for (const zc of [-DIM.wheelZ, DIM.wheelZ]) {
    const dz = Math.abs(z - zc);
    if (dz < ARCH_R) { arch = 1; archTop = DIM.wheelR + Math.sqrt(ARCH_R * ARCH_R - dz * dz); }
  }
  // low sports side skirts & bumper lower trim
  const endF = sstep(-1.85, -2.18, z), endR = sstep(1.85, 2.18, z);
  const cladTop = 0.26 + 0.09 * Math.max(endF, endR);
  P.arch = arch;
  P.wl = arch ? ARCH_WALL : P.wm - 0.012;
  P.ya = arch ? archTop : cladTop;
  P.plastic = Math.max(endF, endR);
  P.gh = P.yr - P.yb;
  return P;
}

/** Right-hand half of the section, bottom centre -> roof centre. [x, y, colourKey]. */
export function profile(P) {
  const { y0, yb, wm, wb, wr, crown, wl, ya, gh } = P;
  const lo = Math.min(wl - 0.04, wm - 0.05);
  const archPaintY = Math.min(ya + 0.09, yb - 0.04);
  const shoulderMidY = Math.max(archPaintY + 0.02, yb - 0.02);
  return [
    [0, y0, 'under'],
    [lo, y0, 'low'],
    [wl, y0 + 0.05, 'low'],
    [wl, ya, 'low'],
    [wm, Math.min(ya + 0.04, archPaintY - 0.005), 'low'],
    [wm - 0.003, archPaintY, 'paint'],
    [wm - 0.012, shoulderMidY, 'paint'],
    [wb, yb, 'paint'],
    [lerp(wb, wr, 0.15), yb + 0.006 + gh * 0.06, 'paint'],
    [wr, yb + gh * 0.88 + crown * 0.35, 'paint'],
    [wr * 0.5, yb + gh * 0.985 + crown * 0.8, 'paint'],
    [0, P.yr + crown, 'paint'],
  ];
}
export const PROFILE_POINTS = 12;
const IDX = { shoulder: 7, roofEdge: 9, flankLow: 5 };

/** x of the flank at height y (searching the flank + greenhouse polyline), or null. */
export function flankX(P, y) {
  const pr = profile(P);
  for (let i = IDX.flankLow; i < IDX.roofEdge; i++) {
    const [x0, y0] = pr[i], [x1, y1] = pr[i + 1];
    if ((y - y0) * (y - y1) <= 0 && y1 !== y0) return lerp(x0, x1, (y - y0) / (y1 - y0));
  }
  return null;
}
/** Height of the upper surface at lateral position x (hood, windshield, roof). */
export function topY(P, x) {
  const pr = profile(P);
  const ax = Math.abs(x);
  for (let i = IDX.shoulder; i < pr.length - 1; i++) {
    const [x0, y0] = pr[i], [x1, y1] = pr[i + 1];
    if (ax <= x0 && ax >= x1) return x0 === x1 ? y0 : lerp(y1, y0, (ax - x1) / (x0 - x1));
  }
  return pr[pr.length - 1][1];
}

/** z where the front (dir=-1) or rear (dir=+1) surface reaches half-width x at height y. */
export function endZ(x, y, dir) {
  const steps = 800;
  for (let k = 0; k <= steps; k++) {
    const z = dir < 0 ? DIM.zFront + (k / steps) * 0.6 : DIM.zRear - (k / steps) * 0.6;
    const hw = flankX(params(z), y);
    if (hw !== null && hw >= x) return z;
  }
  return dir < 0 ? DIM.zFront : DIM.zRear;
}

// ------------------------------------------------------------------ the loft
function sampleZ() {
  const zs = new Set();
  for (const r of ROWS) zs.add(+r[0].toFixed(4));
  for (let z = -2.2; z <= 2.2; z += 0.2) zs.add(+z.toFixed(4));
  for (const zc of [-DIM.wheelZ, DIM.wheelZ]) for (let k = -10; k <= 10; k++) zs.add(+(zc + (k / 10) * (ARCH_R + 0.012)).toFixed(4));
  const arr = [...zs].sort((a, b) => a - b);
  const out = [];
  for (const z of arr) if (!out.length || z - out[out.length - 1] > 0.018) out.push(z);
  out[0] = DIM.zFront;
  out[out.length - 1] = DIM.zRear;
  return out;
}

const COLOURS = { paint: [1, 1, 1], under: [0.05, 0.05, 0.055], low: [0.2, 0.2, 0.21], liner: [0.025, 0.025, 0.03], bumper: [0.12, 0.12, 0.13] };

// windows in the (z, y) plane for the interior shell cut-out and the glass meshes
export const SIDE_WINDOWS = [
  // main coupe door glass
  { belt: [-0.88, 0.22], top: [-0.28, 0.22] },
  // tapered 911 rear quarter window
  { belt: [0.30, 1.04], top: [0.30, 0.76] },
];
export const SIDE_WIN_Y = [0.90, 1.21];
export const WINDSHIELD = { z0: -0.96, z1: -0.22, xg: (z) => lerp(0.65, 0.56, (z + 0.96) / 0.74) };
export const REAR_GLASS = {
  z0: 0.46,
  z1: 1.38,
  xg: (z) => lerp(0.54, 0.59, (z - 0.46) / 0.92),
  // slightly wider cut-out so the shell never leaves a stray sliver of bodywork
  // floating over the rear window in the interior view
  surround: (z) => lerp(0.54, 0.59, (z - 0.46) / 0.92) + 0.05,
};

function inSideWindow(z, y) {
  if (y < SIDE_WIN_Y[0] - 0.02 || y > SIDE_WIN_Y[1] + 0.02) return false;
  const v = (y - SIDE_WIN_Y[0]) / (SIDE_WIN_Y[1] - SIDE_WIN_Y[0]);
  return SIDE_WINDOWS.some((w) => z > lerp(w.belt[0], w.top[0], v) + 0.03 && z < lerp(w.belt[1], w.top[1], v) - 0.03);
}

export function buildBody() {
  const zs = sampleZ();
  const pos = [], col = [], idx = [], shellIdx = [];
  const ringN = PROFILE_POINTS + PROFILE_POINTS - 2; // right half + mirrored left without the two centre points
  const stationRing = [];

  for (const z of zs) {
    const P = params(z);
    const pr = profile(P);
    const ring = [];
    const pt = (i, sign) => {
      const [x, y, key] = pr[i];
      let c = COLOURS[key === 'low' && P.plastic > 0.05 ? 'bumper' : key];
      if (key === 'low' && i <= 4 && P.arch) c = COLOURS.liner;
      else if (key === 'low' && P.plastic > 0.05) c = COLOURS.bumper;
      return [x * sign, y, z, c];
    };
    for (let i = 0; i < PROFILE_POINTS; i++) ring.push(pt(i, 1));
    for (let i = PROFILE_POINTS - 2; i >= 1; i--) ring.push(pt(i, -1));
    stationRing.push(ring);
  }
  const vi = (s, k) => s * ringN + (k % ringN);
  for (const ring of stationRing) for (const [x, y, z, c] of ring) { pos.push(x, y, z); col.push(c[0], c[1], c[2]); }

  const quadCentre = (s, k) => {
    const a = stationRing[s][k % ringN], b = stationRing[s][(k + 1) % ringN], c = stationRing[s + 1][(k + 1) % ringN], d = stationRing[s + 1][k % ringN];
    return [(a[0] + b[0] + c[0] + d[0]) / 4, (a[1] + b[1] + c[1] + d[1]) / 4, (a[2] + b[2] + c[2] + d[2]) / 4];
  };
  const dropForShell = (x, y, z) => {
    const ax = Math.abs(x);
    if (y > 0.86 && z > WINDSHIELD.z0 + 0.03 && z < WINDSHIELD.z1 - 0.03 && ax < WINDSHIELD.xg(z) - 0.04) return true;
    if (y > 0.88 && z > REAR_GLASS.z0 + 0.03 && z < REAR_GLASS.z1 - 0.03 && ax < REAR_GLASS.surround(z) - 0.04) return true;
    if (ax > 0.56 && inSideWindow(z, y)) return true;
    return false;
  };
  for (let s = 0; s < zs.length - 1; s++) {
    for (let k = 0; k < ringN; k++) {
      const a = vi(s, k), b = vi(s, k + 1), c = vi(s + 1, k + 1), d = vi(s + 1, k);
      idx.push(a, b, c, a, c, d);
      const [qx, qy, qz] = quadCentre(s, k);
      if (!dropForShell(qx, qy, qz)) shellIdx.push(a, b, c, a, c, d);
    }
  }
  // end caps (flat faces, own vertices so the shading stays crisp)
  const caps = [];
  const addCap = (s, front) => {
    const ring = stationRing[s];
    let cx = 0, cy = 0;
    for (const r of ring) cy += r[1];
    cy /= ring.length;
    const z = ring[0][2];
    const base = pos.length / 3;
    pos.push(cx, cy, z); col.push(0.12, 0.12, 0.13);
    for (const [x, y, zz, c] of ring) { pos.push(x, y, zz); col.push(c[0], c[1], c[2]); }
    for (let k = 0; k < ringN; k++) {
      const r0 = base + 1 + k, r1 = base + 1 + ((k + 1) % ringN);
      const tri = front ? [base, r1, r0] : [base, r0, r1];
      idx.push(...tri); shellIdx.push(...tri);
    }
    caps.push({ front, base, z });
  };
  addCap(0, true);
  addCap(zs.length - 1, false);

  return { positions: pos, colors: col, indices: idx, shellIndices: shellIdx, zs, ringN, stationCount: zs.length };
}

// ------------------------------------------------------------------ glass patches (grids on the surface)
function gridMesh(rows, cols, point) {
  const pos = [], idx = [];
  for (let r = 0; r <= rows; r++) for (let c = 0; c <= cols; c++) pos.push(...point(r / rows, c / cols));
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const a = r * (cols + 1) + c, b = a + 1, d = a + cols + 1, e = d + 1;
    idx.push(a, b, e, a, e, d);
  }
  return { positions: pos, indices: idx };
}

/** Returns { windshield, rear, sideR, sideL } as {positions, indices}. */
export function buildGlass() {
  const off = 0.006;
  const windshield = gridMesh(10, 12, (u, v) => {
    const z = lerp(WINDSHIELD.z0, WINDSHIELD.z1, u);
    const x = lerp(-1, 1, v) * WINDSHIELD.xg(z);
    return [x, topY(params(z), x) + off, z];
  });
  const rear = gridMesh(10, 12, (u, v) => {
    const z = lerp(REAR_GLASS.z0, REAR_GLASS.z1, u);
    const x = lerp(-1, 1, v) * REAR_GLASS.xg(z);
    return [x, topY(params(z), x) + off, z];
  });
  const side = (w, sign) => gridMesh(5, 10, (v, u) => {
    // v: 0 belt -> 1 roof edge ; u: front -> back
    const y = lerp(SIDE_WIN_Y[0], SIDE_WIN_Y[1], v);
    const z = lerp(lerp(w.belt[0], w.top[0], v), lerp(w.belt[1], w.top[1], v), u);
    const x = flankX(params(z), y);
    return [(x === null ? 0.8 : x + off) * sign, y, z];
  });
  return {
    windshield, rear,
    sideR: SIDE_WINDOWS.map((w) => side(w, 1)),
    sideL: SIDE_WINDOWS.map((w) => side(w, -1)),
  };
}
