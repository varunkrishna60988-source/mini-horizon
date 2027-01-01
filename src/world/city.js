import * as THREE from 'three';
import { ROUTE_COUNT, ROUTE_Z, DS, pointAtS } from '../game/route.js';
import { STATIONS, terrainHeight, roadYAt } from '../game/terrain.js';
import { CITY_END_Z, isDowntownS } from '../game/layout.js';
import {
  facadePBR, facadeEmissiveTexture, kawaraRoofPBR,
  neonSignTexture, billboardTexture, radialGlowTexture,
} from './textures.js';
import { applyAnimeShading } from './animeToon.js';
import { mergeColoured, mulberry32 } from './utils.js';
import { buildLandmark } from './cityLandmarks.js';

// ============================================================================
// Harbor City — the urban half of MINI HORIZON
//
//   * Front row: machiya townhouses, shotengai shops, brick restaurants,
//     apartments with balconies, offices — all with glass shopfronts, awnings,
//     projecting neon blade signs and illuminated fascia boards.
//   * Second row: hotels, offices, residential high-rises, glass towers and
//     rooftop billboards.
//   * Skyline: curtain-wall skyscrapers with stepped crowns, spires, aviation
//     beacons and illuminated logos, plus distant backdrop towers.
//   * Landmarks: Harbor City Mall and the Grand Horizon Hotel on the street.
//   * Every facade has an emissive window map; neon, billboards, window glow
//     and light halos ramp up after dark via setNight(0..1).
// ============================================================================

const BAY = 3.4;
const FLOOR = 3.25;
const KINDS = ['apartment', 'brick', 'office', 'shop', 'glass', 'concrete', 'machiya', 'tower', 'hotel', 'mall', 'curtain'];
const BAYS = { curtain: 3.0, tower: 6.8, hotel: 7.2, mall: 7.6, glass: 4.4 };
const FLOORS_H = { curtain: 3.6, tower: 3.4, hotel: 3.3, mall: 4.6, glass: 3.4 };

// Shop name paired with its neon colour: fixed pairs keep the sign-atlas texture count small.
const SHOP_SIGNS = [
  ['RAMEN', '#ff5a3c'], ['SUSHI', '#38bdf8'], ['CAFE', '#ffb020'], ['BAKERY', '#f472b6'], ['BOOKS', '#34d399'],
  ['MART', '#a855f7'], ['PHARMACY', '#22d3ee'], ['IZAKAYA', '#ff2d7a'], ['ARCADE', '#a855f7'], ['FLOWERS', '#f472b6'],
  ['TEA HOUSE', '#34d399'], ['RECORDS', '#22d3ee'], ['NOODLES', '#ffb020'], ['BISTRO', '#ff5a3c'], ['CINEMA', '#38bdf8'],
];
const BOARD_STYLES = ['sunset', 'neon', 'ocean', 'auto', 'sale', 'bazaar', 'hotel'];

class Acc {
  constructor() { this.pos = []; this.nor = []; this.uv = []; this.col = []; this.idx = []; this.n = 0; }
  quad(a, b, c, d, nx, ny, nz, ua, ub, va, vb, tint) {
    const base = this.n;
    this.pos.push(...a, ...b, ...c, ...d);
    for (let i = 0; i < 4; i++) { this.nor.push(nx, ny, nz); this.col.push(tint[0], tint[1], tint[2]); }
    this.uv.push(ua, va, ub, va, ub, vb, ua, vb);
    this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    this.n += 4;
  }
  geometry() {
    if (!this.n) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.idx);
    return g;
  }
}

export function createCity(colliders, opts = {}) {
  const mobile = !!opts.mobile;
  const root = new THREE.Group();
  root.name = 'city';
  const rand = mulberry32(2026);
  const walls = Object.fromEntries(KINDS.map((k) => [k, new Acc()]));
  const flatRoofs = new Acc();
  const pitchedRoofs = new Acc();
  const details = [];
  const trees = [];
  const nightMats = [];
  let glowMat = null;
  const boardItems = []; // every neon board / billboard, merged into one atlas mesh at the end
  const glowItems = []; // every light halo, rendered as a single Points cloud
  const texCache = new Map();
  const glowTex = radialGlowTexture(2.1);
  const cityLast = ROUTE_Z.findIndex((z) => z <= CITY_END_Z);
  const sEnd = cityLast * DS;

  // ---- local frame helper: local -x faces the road, local z runs along the frontage
  let F = null;
  const setFrame = (ox, oy, oz, h) => { F = { ox, oy, oz, h, c: Math.cos(h), s: Math.sin(h) }; };
  const W = (lx, lz) => ({ x: F.ox + lx * F.c + lz * F.s, z: F.oz - lx * F.s + lz * F.c });

  const wall = (kind, ax, az, bx_, bz, y0, y1, tint, yRef = null) => {
    const A = W(ax, az), B = W(bx_, bz);
    const dx = bx_ - ax, dz = bz - az;
    const len = Math.hypot(dx, dz);
    const nl = [-dz / len, dx / len];
    const nx = nl[0] * F.c + nl[1] * F.s, nz = -nl[0] * F.s + nl[1] * F.c;
    const bay = BAYS[kind] || BAY, fl = FLOORS_H[kind] || FLOOR;
    const uOff = Math.floor(rand() * 3);
    const v0 = (y0 - (yRef ?? y0)) / fl, v1 = (y1 - (yRef ?? y0)) / fl;
    walls[kind].quad([A.x, y0, A.z], [B.x, y0, B.z], [B.x, y1, B.z], [A.x, y1, A.z], nx, 0, nz, uOff, uOff + len / bay, v0, v1, tint);
  };

  const boxWalls = (kind, x0, x1, z0, z1, y0, y1, tint, yRef = null) => {
    wall(kind, x0, z0, x0, z1, y0, y1, tint, yRef); // front (-x, facing street)
    wall(kind, x1, z1, x1, z0, y0, y1, tint, yRef); // back (+x)
    wall(kind, x1, z0, x0, z0, y0, y1, tint, yRef); // -z side
    wall(kind, x0, z1, x1, z1, y0, y1, tint, yRef); // +z side
  };

  const flatTop = (x0, x1, z0, z1, y, tint) => {
    const a = W(x0, z0), b = W(x1, z0), c = W(x1, z1), d = W(x0, z1);
    flatRoofs.quad([a.x, y, a.z], [d.x, y, d.z], [c.x, y, c.z], [b.x, y, b.z], 0, 1, 0, 0, 1, 0, 1, tint);
  };

  // Add a merged detail part in local building coordinates
  const part = (geo, color, lx, y, lz, ry = 0, rx = 0, rz = 0) => {
    const p = W(lx, lz);
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(p.x, y, p.z),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, F.h + ry, rz, 'YXZ')),
      new THREE.Vector3(1, 1, 1)
    );
    details.push({ geo, color, matrix: m });
  };
  const bx = (w, h, d, color, lx, y, lz, ry = 0, rx = 0, rz = 0) => part(new THREE.BoxGeometry(w, h, d), color, lx, y, lz, ry, rx, rz);
  const cy = (r, h, color, lx, y, lz, seg = 10) => part(new THREE.CylinderGeometry(r, r, h, seg), color, lx, y, lz);

  // ---- signs, billboards and light halos
  const neon = (text, opts = {}) => {
    const key = 'n|' + text + '|' + JSON.stringify(opts);
    if (!texCache.has(key)) texCache.set(key, neonSignTexture(text, opts));
    return texCache.get(key);
  };
  const billboard = (style) => {
    const key = 'b|' + style;
    if (texCache.has(key)) return texCache.get(key);
    const specs = {
      sunset: { style: 'sunset', brand: 'HORIZON', sub: 'VISIT HARBOR CITY', tagline: 'DRIVE THE COAST', accent: '#ffd166' },
      neon: { style: 'neon', brand: 'NEXUS', sub: 'DOWNTOWN', tagline: 'OPEN ALL NIGHT', accent: '#5fe3ff', fg: '#ffffff' },
      ocean: { style: 'ocean', brand: 'HARBOR', sub: 'SEAFOOD & GRILL', tagline: 'FRESH DAILY', accent: '#ffe9a8' },
      auto: { style: 'auto', brand: 'KAI MOTORS', sub: 'NEW 2026 LINE-UP', tagline: 'FEEL THE ROAD', accent: '#ffcf6b' },
      sale: { style: 'sale', brand: 'MEGA SALE', sub: 'HARBOR CITY MALL', tagline: 'UP TO 50% OFF', accent: '#ffe066', fg: '#ffffff', bg: ['#b02a5e', '#ff7e5f'] },
      bazaar: { style: 'sale', brand: 'NEON BAZAAR', sub: 'MARKET STREET', tagline: 'EVERY WEEKEND', accent: '#fff3a8', fg: '#ffffff', bg: ['#14235c', '#7b2cbf'] },
      hotel: { style: 'ocean', brand: 'GRAND HORIZON', sub: 'HOTEL & SPA', tagline: 'STAY ABOVE THE CITY', accent: '#ffd27a', fg: '#ffffff' },
    };
    const t = billboardTexture(specs[style] || specs.sunset);
    texCache.set(key, t);
    return t;
  };
  const addGlow = (color, x, y, z, size, strength) => {
    const c = new THREE.Color(color);
    glowItems.push({ x, y, z, size, strength, r: c.r, g: c.g, b: c.b });
  };
  /** Illuminated board on the local frame; y is absolute world height. Batched into the sign atlas later. */
  const addBoard = (tex, w, h, lx, y, lz, opts = {}) => {
    const p = W(lx, lz);
    const ry = F.h - Math.PI / 2 + (opts.rot || 0);
    const rx = Math.cos(ry), rz = -Math.sin(ry);
    const hw = w / 2, hh = h / 2;
    boardItems.push({
      tex, night: opts.night ?? 2.3,
      corners: [
        [p.x - rx * hw, y - hh, p.z - rz * hw],
        [p.x + rx * hw, y - hh, p.z + rz * hw],
        [p.x + rx * hw, y + hh, p.z + rz * hw],
        [p.x - rx * hw, y + hh, p.z - rz * hw],
      ],
    });
    if (opts.glow) {
      const gx = opts.glowAt ? opts.glowAt[0] : lx - 0.7;
      const gz = opts.glowAt ? opts.glowAt[1] : lz;
      const q = W(gx, gz);
      addGlow(opts.glow, q.x, y, q.z, opts.glowSize ?? Math.max(3.6, w * 0.5), opts.glowStrength ?? 0.42);
    }
  };
  /** Rooftop billboard with steel backing frame and masts; bottomY is where the artwork starts. */
  const addBillboard = (tex, w, h, lx, bottomY, lz, opts = {}) => {
    const y = bottomY + h / 2;
    addBoard(tex, w, h, lx, y, lz, { night: 1.85 });
    bx(0.26, h + 0.42, w + 0.42, '#1b2027', lx + 0.16, y, lz);
    bx(0.55, 0.14, w + 0.1, '#343b43', lx - 0.1, bottomY - 0.14, lz);
    if (opts.mast !== false) {
      const postBottom = bottomY - 1.7, postTop = bottomY + h - 0.25;
      for (const s of [-0.3, 0.3]) {
        const p = W(lx + 0.3, lz + s * w);
        part(new THREE.BoxGeometry(0.2, postTop - postBottom, 0.2), '#4a525a', lx + 0.3, (postTop + postBottom) / 2, lz + s * w);
        void p;
      }
      bx(0.14, 0.14, w * 0.66, '#4a525a', lx + 0.38, bottomY - 1.5, lz);
    }
  };

  const B = {
    get F() { return F; },
    W, bx, cy, part, flatTop, wall, boxWalls, addBoard, addGlow, addBillboard, neon, billboard, rand,
    warmTint: () => {
      const v = 0.92 + rand() * 0.10;
      return [v * (0.98 + rand() * 0.04), v * (0.96 + rand() * 0.04), v * (0.93 + rand() * 0.05)];
    },
    pickTint: () => pastelTints[Math.floor(rand() * pastelTints.length)],
  };
  const warmTint = B.warmTint;
  const pickTint = B.pickTint;
  const pastelTints = [
    [0.99, 0.96, 0.90], // warm cream
    [0.97, 0.92, 0.86], // soft sand
    [0.93, 0.95, 0.91], // gentle sage tint
    [0.98, 0.93, 0.89], // pale apricot plaster
    [0.95, 0.95, 0.94], // clean warm ivory
  ];

  // ---- Japanese roof / facade helpers
  function pitchedRoof(x0, x1, z0, z1, baseY, peakH, overhang = 0.85, tint = [1, 1, 1]) {
    const xm = (x0 + x1) * 0.5;
    const rx0 = x0 - overhang;
    const rx1 = x1 + overhang;
    const rz0 = z0 - overhang * 0.85;
    const rz1 = z1 + overhang * 0.85;
    const peakY = baseY + peakH;
    const A = W(rx0, rz0), Bp = W(rx0, rz1), C = W(xm, rz1), Dp = W(xm, rz0);
    const slopeLen = Math.hypot(xm - rx0, peakH);
    const ny = (xm - rx0) / slopeLen;
    const nxL = -peakH / slopeLen;
    const fnx = nxL * F.c, fnz = -nxL * F.s;
    const uSpan = (rz1 - rz0) / 2.6;
    const vSpan = slopeLen / 2.4;
    pitchedRoofs.quad([A.x, baseY, A.z], [Dp.x, peakY, Dp.z], [C.x, peakY, C.z], [Bp.x, baseY, Bp.z], fnx, ny, fnz, 0, uSpan, 0, vSpan, tint);
    const E = W(rx1, rz1), G = W(rx1, rz0);
    const bnx = -nxL * F.c, bnz = nxL * F.s;
    pitchedRoofs.quad([E.x, baseY, E.z], [C.x, peakY, C.z], [Dp.x, peakY, Dp.z], [G.x, baseY, G.z], bnx, ny, bnz, 0, uSpan, 0, vSpan, tint);
    // fascia, soffit apron & ridge cap
    const eaveC = '#4c3a2c', ridgeC = '#2e3540';
    bx(0.20, 0.28, rz1 - rz0 + 0.12, eaveC, rx0, baseY - 0.04, (rz0 + rz1) * 0.5);
    bx(0.20, 0.28, rz1 - rz0 + 0.12, eaveC, rx1, baseY - 0.04, (rz0 + rz1) * 0.5);
    bx(overhang + 0.15, 0.10, rz1 - rz0 + 0.06, '#5c4636', x0 - overhang * 0.5, baseY - 0.08, (rz0 + rz1) * 0.5);
    bx(overhang + 0.15, 0.10, rz1 - rz0 + 0.06, '#5c4636', x1 + overhang * 0.5, baseY - 0.08, (rz0 + rz1) * 0.5);
    bx(0.34, 0.30, rz1 - rz0 + 0.20, ridgeC, xm, peakY + 0.08, (rz0 + rz1) * 0.5);
    // gable end walls
    const gShape = new THREE.Shape();
    gShape.moveTo(-((x1 - x0) * 0.5), 0);
    gShape.lineTo((x1 - x0) * 0.5, 0);
    gShape.lineTo(0, peakH);
    gShape.closePath();
    const gGeo = new THREE.ExtrudeGeometry(gShape, { depth: 0.24, bevelEnabled: false });
    part(gGeo, '#e6ddcc', xm, baseY, z0);
    part(gGeo, '#e6ddcc', xm, baseY, z1 - 0.24);
  }

  function hisashiEave(x0, z0, z1, y, depth = 1.45, color = '#46505e') {
    const w = z1 - z0, zc = (z0 + z1) * 0.5;
    bx(depth, 0.12, w + 0.3, color, x0 - depth * 0.5, y, zc, 0, 0, 0.26);
    bx(0.12, 0.14, w + 0.34, '#4c3a2c', x0 - depth + 0.04, y - Math.sin(0.26) * (depth * 0.5), zc);
    const nBrk = Math.max(2, Math.floor(w / 3.4));
    for (let k = 0; k < nBrk; k++) {
      const lz = z0 + 0.9 + (k / Math.max(1, nBrk - 1)) * Math.max(0.1, w - 1.8);
      bx(depth * 0.72, 0.11, 0.11, '#5a4332', x0 - depth * 0.35, y - 0.32, lz, 0, 0, 0.42);
    }
  }

  function kanbanSign(x0, y, lz, bgColor) {
    bx(0.14, 0.06, 0.06, '#3d434a', x0 - 0.25, y + 0.95, lz);
    bx(0.14, 0.06, 0.06, '#3d434a', x0 - 0.25, y - 0.95, lz);
    bx(0.62, 2.3, 0.14, '#3d434a', x0 - 0.55, y, lz);
    bx(0.54, 2.18, 0.16, bgColor, x0 - 0.55, y, lz);
  }

  function gutterPipe(x0, y0, y1, lz) {
    cy(0.055, y1 - y0, '#788088', x0 - 0.08, y0 + (y1 - y0) * 0.5, lz, 8);
  }

  function acUnit(x0, y, lz) {
    bx(0.36, 0.58, 0.84, '#d8d4ca', x0 - 0.22, y, lz);
    bx(0.38, 0.40, 0.40, '#626a72', x0 - 0.24, y, lz - 0.16);
    bx(0.06, 0.08, 0.74, '#8b8e92', x0 - 0.14, y - 0.32, lz);
  }

  // ------------------------------------------------------------------ one classic Japanese building
  function building(kind, W_, D_, floors, opts = {}) {
    const x0 = 0, x1 = D_, z0 = -W_ / 2, z1 = W_ / 2;
    const base = F.oy;
    if (BUILD_SPECIAL(kind)) {
      buildLandmark(B, kind, W_, D_, floors, opts);
      const c = W(D_ / 2, 0);
      colliders.addBox(c.x, c.z, D_ / 2, W_ / 2, F.h);
      return;
    }
    const t = kind === 'apartment' ? pickTint() : warmTint();
    const dark = [t[0] * 0.65, t[1] * 0.63, t[2] * 0.60];
    const isNew = kind === 'glass';
    const fh = FLOORS_H[kind] || FLOOR;

    // foundation plinth below grade
    boxWalls('concrete', x0, x1, z0, z1, base - 1.8, base, dark, base - 1.8);

    const isMachiya = kind === 'machiya';
    const isShopLike = kind === 'shop' || kind === 'machiya' || kind === 'brick';
    const groundKind = isMachiya ? 'machiya' : (kind !== 'office' && kind !== 'glass' && kind !== 'concrete' ? 'shop' : kind);
    const podiumFloors = opts.tower ? Math.min(3, floors - 2) : floors;
    const topY = base + floors * fh;
    const roofBaseY = base + podiumFloors * fh;

    boxWalls(groundKind, x0, x1, z0, z1, base, base + FLOOR, t, base);
    if (podiumFloors > 1) {
      boxWalls(kind, x0, x1, z0, z1, base + FLOOR, roofBaseY, t, base + FLOOR);
    }

    // string course separating the ground floor from upper storeys
    const bandColor = isMachiya ? '#5c4330' : (isNew ? '#aeb8c2' : '#d5cfc2');
    bx(0.28, 0.18, W_ + 0.24, bandColor, x0 - 0.08, base + FLOOR, 0);
    bx(0.18, 0.18, D_ + 0.12, bandColor, D_ * 0.5, base + FLOOR, z0 - 0.04);
    bx(0.18, 0.18, D_ + 0.12, bandColor, D_ * 0.5, base + FLOOR, z1 + 0.04);
    gutterPipe(x0, base, roofBaseY, z0 + 0.22);

    // --- ROOFLINES ---
    if (isMachiya) {
      const roofColors = [[0.92, 0.95, 1.0], [0.85, 0.88, 0.94], [1.0, 0.92, 0.86]];
      pitchedRoof(x0, x1, z0, z1, roofBaseY, 2.1 + rand() * 0.7, 0.85, roofColors[Math.floor(rand() * roofColors.length)]);
      hisashiEave(x0, z0 + 0.2, z1 - 0.2, base + FLOOR - 0.18, 1.45, '#3b4452');
      const norenColors = ['#2e4a73', '#b84b3e', '#4d7356', '#c98e3b'];
      const nc = norenColors[Math.floor(rand() * norenColors.length)];
      for (let k = -2; k <= 1; k++) bx(0.05, 0.82, 0.44, nc, x0 - 0.52, base + 2.38, k * 0.48 + 0.24);
      bx(0.07, 0.07, 2.1, '#4a3728', x0 - 0.52, base + 2.82, 0);
      // paper lanterns
      cy(0.17, 0.44, '#f7ebd0', x0 - 0.62, base + 2.18, 1.45, 10);
      cy(0.11, 0.06, '#362d26', x0 - 0.62, base + 2.41, 1.45, 8);
      cy(0.11, 0.06, '#362d26', x0 - 0.62, base + 1.95, 1.45, 8);
      const lp = W(x0 - 0.7, 1.45);
      addGlow('#ffb65c', lp.x, base + 2.2, lp.z, 2.0, 0.7);
    } else if (kind === 'brick' || (kind === 'shop' && floors <= 3)) {
      pitchedRoof(x0, x1, z0, z1, roofBaseY, 1.85 + rand() * 0.9, 0.65, [0.95, 0.92, 0.88]);
    } else if (kind === 'glass') {
      // modern glass block with slight upper setback and parapet
      flatTop(x0, x1, z0, z1, roofBaseY, [0.56, 0.58, 0.62]);
      bx(D_ + 0.28, 0.55, 0.3, '#aeb8c2', D_ * 0.5, roofBaseY + 0.28, z0);
      bx(D_ + 0.28, 0.55, 0.3, '#aeb8c2', D_ * 0.5, roofBaseY + 0.28, z1);
      bx(0.3, 0.55, W_ - 0.3, '#aeb8c2', x0, roofBaseY + 0.28, 0);
      bx(3.4, 1.9, 3.0, '#8894a0', D_ * 0.55, roofBaseY + 0.95, 0);
      cy(0.09, 5.5, '#c0cad2', D_ * 0.55, roofBaseY + 4.6, 0, 8);
    } else if (opts.tower) {
      const ins = 2.0;
      flatTop(x0, x1, z0, z1, roofBaseY, [0.66, 0.66, 0.68]);
      const tx0 = x0 + ins, tx1 = x1 - ins, tz0 = z0 + ins, tz1 = z1 - ins;
      boxWalls('glass', tx0, tx1, tz0, tz1, roofBaseY, topY, [0.92, 0.95, 0.98], roofBaseY);
      flatTop(tx0, tx1, tz0, tz1, topY, [0.62, 0.64, 0.66]);
      bx(tx1 - tx0 + 0.5, 0.55, tz1 - tz0 + 0.5, '#d5d1c8', (tx0 + tx1) * 0.5, topY + 0.25, 0);
      cy(0.08, 4.5, '#a4aab0', (tx0 + tx1) * 0.5, topY + 2.75, 0);
      const bp = W((tx0 + tx1) * 0.5, (tz0 + tz1) * 0.5);
      addGlow('#ff3b30', bp.x, topY + 4.9, bp.z, 1.8, 0.9);
    } else {
      flatTop(x0, x1, z0, z1, roofBaseY, [0.64, 0.63, 0.61]);
      const pc = '#d4cec2', cap = '#aca79c';
      bx(D_ + 0.24, 0.62, 0.28, pc, D_ * 0.5, roofBaseY + 0.31, z0);
      bx(D_ + 0.24, 0.62, 0.28, pc, D_ * 0.5, roofBaseY + 0.31, z1);
      bx(0.28, 0.62, Math.max(0.2, W_ - 0.28), pc, x0, roofBaseY + 0.31, 0);
      bx(0.28, 0.62, Math.max(0.2, W_ - 0.28), pc, x1, roofBaseY + 0.31, 0);
      bx(D_ + 0.34, 0.12, 0.34, cap, D_ * 0.5, roofBaseY + 0.68, z0);
      bx(D_ + 0.34, 0.12, 0.34, cap, D_ * 0.5, roofBaseY + 0.68, z1);
      bx(0.34, 0.12, Math.max(0.2, W_ - 0.34), cap, x0, roofBaseY + 0.68, 0);
      bx(0.34, 0.12, Math.max(0.2, W_ - 0.34), cap, x1, roofBaseY + 0.68, 0);
      // rooftop plant: lift core, HVAC units, water tank
      bx(3.2, 2.3, 3.0, '#cfc9bd', D_ * 0.62, roofBaseY + 1.15, W_ * 0.18);
      bx(3.45, 0.18, 3.25, cap, D_ * 0.62, roofBaseY + 2.39, W_ * 0.18);
      bx(1.3, 0.72, 1.0, '#b5b8bc', D_ * 0.28, roofBaseY + 0.36, -W_ * 0.22);
      cy(0.38, 0.05, '#596068', D_ * 0.28, roofBaseY + 0.745, -W_ * 0.22, 12);
      if (rand() < 0.5) {
        cy(1.0, 1.6, '#b9bfc4', D_ * 0.35, roofBaseY + 1.4, W_ * 0.3, 12);
        cy(0.12, 0.9, '#7e8790', D_ * 0.35, roofBaseY + 0.45, W_ * 0.3 + 0.6, 6);
      }
    }

    // --- continuous front balconies (apartments)
    if (kind === 'apartment' && podiumFloors >= 2) {
      const balDepth = 1.05;
      const balW = Math.max(2.6, W_ - 1.2);
      const railC = '#525b64', slabC = '#dcd6ca', glassC = '#9abbd0', dividerC = '#cbc4b6';
      for (let f = 1; f < podiumFloors; f++) {
        const y = base + f * fh;
        bx(balDepth, 0.18, balW, slabC, x0 - balDepth * 0.5, y + 0.09, 0);
        bx(0.06, 0.90, Math.max(0.2, balW - 0.16), glassC, x0 - balDepth + 0.04, y + 0.635, 0);
        bx(0.09, 0.06, balW + 0.04, railC, x0 - balDepth + 0.04, y + 1.12, 0);
        bx(balDepth - 0.02, 0.91, 0.08, dividerC, x0 - balDepth * 0.5 + 0.01, y + 0.635, -balW * 0.5);
        bx(balDepth - 0.02, 0.91, 0.08, dividerC, x0 - balDepth * 0.5 + 0.01, y + 0.635, balW * 0.5);
        const nBays = Math.max(1, Math.floor(balW / 4.2));
        for (let b = 1; b < nBays; b++) {
          bx(balDepth - 0.10, 1.82, 0.09, dividerC, x0 - balDepth * 0.5 + 0.05, y + 1.09, -balW * 0.5 + (b / nBays) * balW);
        }
        acUnit(x0 - 0.12, y + 0.45, -balW * 0.5 + 0.65);
      }
    }

    // --- office sun-louver fins
    if (kind === 'office') {
      for (let f = 1; f <= podiumFloors; f++) bx(0.32, 0.16, W_ + 0.25, '#c7c4bc', x0 - 0.12, base + f * fh, 0);
    }
    if (kind === 'glass') {
      // thin horizontal transoms + vertical mullions as real relief on the glass box
      for (let f = 1; f <= podiumFloors; f++) bx(0.18, 0.12, W_ + 0.2, '#8d99a4', x0 - 0.06, base + f * fh, 0);
      for (let k = 1; k < Math.max(2, Math.round(W_ / 4.4)); k++) bx(0.16, topY - base - 0.5, 0.14, '#b8c2cc', x0 - 0.06, base + (topY - base) / 2, z0 + (k / Math.max(2, Math.round(W_ / 4.4))) * W_);
    }

    // --- GROUND-FLOOR SHOPFRONT DETAILS
    if (isShopLike && !isMachiya) {
      const awningPalettes = ['#b8544b', '#416b94', '#4e7d5a', '#c9883e', '#7c5c8a'];
      const c1 = awningPalettes[Math.floor(rand() * awningPalettes.length)];
      const awW = W_ - 0.8;
      const stripes = Math.max(4, Math.floor(awW / 1.1));
      const sw = awW / stripes;
      for (let k = 0; k < stripes; k++) {
        const lz = -awW * 0.5 + (k + 0.5) * sw;
        bx(1.35, 0.07, sw + 0.02, k % 2 ? '#f2eee4' : c1, x0 - 0.68, base + 2.86, lz, 0, 0, 0.22);
      }
      bx(0.08, 0.30, awW + 0.04, c1, x0 - 1.32, base + 2.57, 0);
      // glass shop door + steel frame under the awning
      const doorW = Math.min(2.6, W_ - 3.2);
      if (doorW > 1.2) {
        bx(0.06, 2.15, doorW, '#2e4a60', x0 - 0.05, base + 1.12, 0);
        bx(0.09, 2.25, 0.09, '#aeb6bd', x0 - 0.08, base + 1.15, -doorW / 2);
        bx(0.09, 2.25, 0.09, '#aeb6bd', x0 - 0.08, base + 1.15, doorW / 2);
        bx(0.09, 2.25, 0.07, '#aeb6bd', x0 - 0.08, base + 1.15, 0);
        bx(0.5, 0.08, doorW + 0.5, '#8e8579', x0 - 0.25, base + 0.05, 0);
      }
      // illuminated fascia board above the awning
      const [label, glowC] = SHOP_SIGNS[Math.floor(rand() * SHOP_SIGNS.length)];
      const bw = Math.min(W_ - 2.2, 7.6);
      if (bw > 3.0) {
        bx(0.16, 1.12, bw + 0.34, '#171c22', x0 - 0.05, base + 3.5, 0);
        addBoard(
          neon(label, { bg: '#120b08', fg: '#fff5e2', glow: glowC, border: glowC, w: 512, h: 96 }),
          bw, 0.94, x0 - 0.2, base + 3.5, 0, { night: 2.35, glow: glowC, glowSize: Math.max(4.0, bw * 0.65), glowStrength: 0.38 }
        );
      }
      // projecting vertical neon blade sign
      if (rand() < 0.85 && floors >= 2) {
        const signColors = ['#c95d4c', '#3c6794', '#4b8259', '#d49a42', '#e8dfd0'];
        const sy = base + 4.9 + (floors > 2 ? 0.9 : 0);
        const lz = z1 - 0.85;
        kanbanSign(x0, sy, lz, signColors[Math.floor(rand() * signColors.length)]);
        addBoard(
          neon(label, { vertical: true, bg: '#0d1018', fg: '#ffffff', glow: glowC, border: glowC, h: 512, w: 128 }),
          0.44, 2.02, x0 - 0.55, sy, lz, { rot: Math.PI / 2, night: 2.5, glow: glowC, glowAt: [x0 - 1.0, lz], glowSize: 3.2, glowStrength: 0.45 }
        );
      }
      if (floors >= 2) acUnit(x0, base + FLOOR + 0.52, z0 + 0.95);
    } else if (!isMachiya) {
      // modern entrance canopy & recessed doorway
      bx(1.9, 0.16, 3.6, '#4c5660', x0 - 0.95, base + 2.82, 0);
      bx(0.10, 2.45, 2.2, '#43505c', x0 + 0.04, base + 1.22, 0);
      bx(1.85, 0.07, 3.7, '#ffe9c4', x0 - 0.95, base + 2.73, 0);
      bx(0.08, 2.3, 2.3, '#2c465c', x0 - 0.04, base + 1.2, 0);
      bx(0.1, 2.35, 0.09, '#aab3bb', x0 - 0.07, base + 1.2, 0);
      const lp = W(x0 - 1.0, 0);
      addGlow('#ffddb0', lp.x, base + 2.4, lp.z, 3.6, 0.4);
    }

    // potted shrubs beside shopfront entrances
    if (rand() < 0.72) {
      for (const lz of [-W_ * 0.5 + 1.1, W_ * 0.5 - 1.1]) {
        bx(0.55, 0.38, 0.55, '#9d8c79', x0 - 0.45, base + 0.19, lz);
        part(new THREE.IcosahedronGeometry(0.32, 1), '#5c944c', x0 - 0.45, base + 0.56, lz);
      }
    }

    const c = W(D_ / 2, 0);
    colliders.addBox(c.x, c.z, D_ / 2, W_ / 2, F.h);
  }
  const BUILD_SPECIAL = (k) => k === 'curtain' || k === 'tower' || k === 'hotel' || k === 'mall';

  // ------------------------------------------------------------------ parks
  function park(side, sc, width, depth) {
    const p0 = pointAtS(sc, side * (9.8 + depth / 2));
    const base = terrainHeight(p0.x, p0.z);
    const o = pointAtS(sc, side * 9.8);
    setFrame(o.x, base, o.z, side > 0 ? o.heading : o.heading + Math.PI);
    bx(depth, 0.06, 2.6, '#dcd2bd', depth / 2, base + 0.03, 0);
    bx(2.6, 0.06, width, '#dcd2bd', depth / 2, base + 0.03, 0);
    cy(4.4, 0.12, '#ccc5b4', depth / 2, base + 0.06, 0, 24);
    cy(3.1, 0.24, '#ada79a', depth / 2, base + 0.12, 0, 24);
    cy(2.6, 0.30, '#6bb2cf', depth / 2, base + 0.14, 0, 24);
    cy(0.34, 1.35, '#ddd7c9', depth / 2, base + 0.78, 0, 10);
    for (const lz of [-5.5, 5.5]) {
      bx(0.5, 0.08, 1.9, '#a67d50', depth / 2 + 3.4, base + 0.5, lz);
      bx(0.06, 0.45, 1.9, '#a67d50', depth / 2 + 3.65, base + 0.78, lz);
      bx(0.5, 0.5, 0.09, '#444b52', depth / 2 + 3.4, base + 0.25, lz - 0.8);
      bx(0.5, 0.5, 0.09, '#444b52', depth / 2 + 3.4, base + 0.25, lz + 0.8);
    }
    for (const [lx, lz] of [[3, -width / 2 + 2], [3, width / 2 - 2], [depth - 3, -width / 2 + 2], [depth - 3, width / 2 - 2]]) {
      cy(0.06, 4.2, '#535b63', lx, base + 2.1, lz, 8);
      part(new THREE.SphereGeometry(0.22, 8, 6), '#f8eed2', lx, base + 4.3, lz);
      const lp = W(lx, lz);
      addGlow('#ffe2a8', lp.x, base + 4.3, lp.z, 2.6, 0.6);
    }
    for (let k = 0; k < 8; k++) {
      const lz = -width / 2 + 3 + (k / 7) * (width - 6);
      bx(1.25, 0.92, 3.2, '#538a46', depth - 1.2, base + 0.46, lz);
    }
    for (let k = 0; k < 14; k++) {
      const lx = 3 + rand() * (depth - 6), lz = (rand() - 0.5) * (width - 5);
      if (Math.abs(lz) < 2.5 || Math.abs(lx - depth / 2) < 2.5) continue;
      if (Math.hypot(lx - depth / 2, lz) < 5.2) continue;
      const w = W(lx, lz);
      const sp = rand() < 0.35 ? 'sakura' : rand() < 0.75 ? 'oak' : 'poplar';
      trees.push({ species: sp, x: w.x, z: w.z, s: 0.75 + rand() * 0.45 });
      colliders.addCircle(w.x, w.z, 0.4);
    }
    for (let k = 0; k < 10; k++) {
      const w = W(1.5 + rand() * (depth - 3), (rand() - 0.5) * (width - 3));
      trees.push({ species: 'bush', x: w.x, z: w.z, s: 0.8 + rand() * 0.7 });
    }
    colliders.addCircle(W(depth / 2, 0).x, W(depth / 2, 0).z, 4.2);
  }

  // ------------------------------------------------------------------ landmark buildings on the street
  const LANDMARKS = [
    { side: -1, s0: 432, s1: 508, kind: 'mall', floors: 3, billboard: 'sale', title: 'HARBOR CITY MALL', accent: '#ff5fa8' },
    { side: 1, s0: 742, s1: 792, kind: 'hotel', floors: 12 },
    { side: -1, s0: 852, s1: 900, kind: 'hotel', floors: 10 },
  ];
  for (const lm of LANDMARKS) {
    const sc = (lm.s0 + lm.s1) / 2;
    const frontage = lm.s1 - lm.s0;
    const o = pointAtS(sc, lm.side * 10.6);
    const i = Math.min(ROUTE_COUNT - 2, Math.round(sc / DS));
    const roadY = roadYAt(i, 0) + 0.12;
    setFrame(o.x, roadY, o.z, lm.side > 0 ? o.heading : o.heading + Math.PI);
    building(lm.kind, frontage, lm.kind === 'mall' ? 26 : 22, lm.floors, lm);
  }

  // ------------------------------------------------------------------ front row along the street
  let parks = 0;
  for (const side of [1, -1]) {
    let s = 26;
    while (s < sEnd - 20) {
      const frontage = 13 + rand() * 11;
      const sc = s + frontage / 2;
      const hitLm = LANDMARKS.find((l) => l.side === side && sc + frontage / 2 > l.s0 - 1 && sc - frontage / 2 < l.s1 + 1);
      if (hitLm) { s = hitLm.s1 + 4; continue; }
      const blockedByStation = side > 0 && STATIONS.some((st) => Math.abs(sc - st.s) < frontage / 2 + 48);
      if (blockedByStation) { s += 7; continue; }
      const i = Math.min(ROUTE_COUNT - 2, Math.round(sc / DS));
      const o = pointAtS(sc, side * 10.6);
      const roadY = roadYAt(i, 0) + 0.12;
      const dt = isDowntownS(sc);
      const r = rand();
      if (r < 0.13 && parks < 5 && frontage > 18) {
        setFrame(o.x, roadY, o.z, side > 0 ? o.heading : o.heading + Math.PI);
        park(side, sc, frontage, 28);
        parks++;
        s += frontage + 2.5;
        continue;
      }
      const depth = 14 + rand() * 8;
      setFrame(o.x, roadY, o.z, side > 0 ? o.heading : o.heading + Math.PI);
      let kind, floors, tower = false;
      const opts = {};
      if (r < (dt ? 0.20 : 0.34)) { kind = 'machiya'; floors = 2; }
      else if (r < (dt ? 0.36 : 0.54)) { kind = 'shop'; floors = 2 + (rand() < 0.4 ? 1 : 0); }
      else if (r < (dt ? 0.52 : 0.73)) { kind = 'apartment'; floors = 3 + Math.floor(rand() * 3) + (dt ? 2 : 0); }
      else if (r < (dt ? 0.62 : 0.86)) { kind = 'brick'; floors = 2 + Math.floor(rand() * 2); }
      else if (r < (dt ? 0.78 : 0.93)) {
        kind = 'office'; floors = 4 + Math.floor(rand() * (dt ? 6 : 2));
        if (floors >= 7 && rand() < 0.55) opts.billboard = BOARD_STYLES[Math.floor(rand() * BOARD_STYLES.length)];
      } else if (r < (dt ? 0.91 : 0.985)) {
        kind = 'glass'; floors = 4 + Math.floor(rand() * 4);
        if (rand() < 0.35) opts.billboard = BOARD_STYLES[Math.floor(rand() * BOARD_STYLES.length)];
      } else {
        kind = 'tower'; floors = 9 + Math.floor(rand() * 5);
        if (rand() < 0.5) opts.billboard = BOARD_STYLES[Math.floor(rand() * BOARD_STYLES.length)];
      }
      building(kind, frontage, depth, floors, opts);
      // courtyard apron seated cleanly below the pavement lip
      bx(1.15, 0.08, frontage, '#cfc9bc', -0.58, roadY - 0.055, 0);
      s += frontage + 2.6 + rand() * 3.2;
    }
  }

  // ------------------------------------------------------------------ second row: hotels, offices, towers & billboards
  for (const side of [1, -1]) {
    let s = 34;
    while (s < sEnd - 30) {
      const frontage = 19 + rand() * 12;
      const sc = s + frontage / 2;
      const blocked = side > 0 && STATIONS.some((st) => Math.abs(sc - st.s) < frontage / 2 + 60);
      if (blocked || rand() < 0.18) { s += frontage * 0.6; continue; }
      const o = pointAtS(sc, side * 44);
      const depth = 18 + rand() * 8;
      const y = terrainHeight(o.x, o.z);
      setFrame(o.x, y, o.z, side > 0 ? o.heading : o.heading + Math.PI);
      const dt = isDowntownS(sc);
      const r = rand();
      const opts = {};
      let kind, floors;
      if (r < 0.15) {
        kind = 'hotel'; floors = 8 + Math.floor(rand() * 5);
        if (rand() < 0.45) opts.billboard = 'hotel';
      } else if (r < 0.40) {
        kind = 'office'; floors = (dt ? 9 : 6) + Math.floor(rand() * 6);
        opts.billboard = BOARD_STYLES[Math.floor(rand() * BOARD_STYLES.length)];
      } else if (r < 0.64) {
        kind = 'apartment'; floors = 7 + Math.floor(rand() * 5);
        if (rand() < 0.45) opts.billboard = BOARD_STYLES[Math.floor(rand() * BOARD_STYLES.length)];
      } else if (r < 0.86) {
        kind = 'tower'; floors = (dt ? 13 : 9) + Math.floor(rand() * 7);
        if (rand() < 0.5) opts.billboard = BOARD_STYLES[Math.floor(rand() * BOARD_STYLES.length)];
      } else {
        kind = 'curtain'; floors = (dt ? 15 : 10) + Math.floor(rand() * 7);
        if (rand() < 0.4) opts.billboard = BOARD_STYLES[Math.floor(rand() * BOARD_STYLES.length)];
      }
      building(kind, frontage, depth, floors, opts);
      s += frontage + 8 + rand() * 7;
    }
  }

  // ------------------------------------------------------------------ skyline: glass skyscraper cluster + backdrop
  for (const row of [{ lat: 82, step: 9, minF: 15, maxF: 30, p: 0.72 }, { lat: 124, step: 12, minF: 19, maxF: 36, p: 0.62 }]) {
    for (const side of [1, -1]) {
      let s = 44 + (row.lat > 100 ? 14 : 0);
      while (s < sEnd - 44) {
        const frontage = 25 + rand() * 13;
        const sc = s + frontage / 2;
        const dt = isDowntownS(sc);
        const o = pointAtS(sc, side * (row.lat + rand() * 8));
        const y = terrainHeight(o.x, o.z);
        const r = rand();
        if (r > (dt ? row.p + 0.22 : row.p - 0.2)) { s += frontage + row.step + rand() * 8; continue; }
        setFrame(o.x, y, o.z, side > 0 ? o.heading : o.heading + Math.PI);
        const tall = dt ? 1 : 0;
        const opts = {};
        if (rand() < (row.lat > 100 ? 0.28 : 0.45)) opts.billboard = BOARD_STYLES[Math.floor(rand() * BOARD_STYLES.length)];
        let kind, floors;
        if (row.lat > 100) {
          kind = rand() < 0.72 ? 'curtain' : 'tower';
          floors = row.minF + Math.floor(rand() * (row.maxF - row.minF + 1)) + tall * 6;
        } else {
          if (rand() < 0.68) { kind = 'curtain'; floors = row.minF + Math.floor(rand() * 15) + tall * 7; }
          else { kind = 'tower'; floors = 16 + Math.floor(rand() * 9) + tall * 4; }
        }
        // taller landmark spire in the heart of downtown
        if (dt && rand() < 0.16) { opts.brand = 'HORIZON'; opts.sub = 'INTERNATIONAL'; floors += 4; }
        building(kind, frontage, 22 + rand() * 8, floors, opts);
        s += frontage + row.step + rand() * 9;
      }
    }
  }

  // ------------------------------------------------------------------ street trees along the pavements
  for (let i = 8; i < cityLast; i += 6) {
    for (const side of [1, -1]) {
      if (side > 0 && STATIONS.some((st) => Math.abs(i * DS - st.s) < 46)) continue;
      if ((Math.floor(i / 6) + (side > 0 ? 0 : 1)) % 2) continue;
      const p = pointAtS(i * DS + 5, side * 6.35);
      const isSakura = (Math.floor(i / 12) + (side > 0 ? 0 : 1)) % 3 === 0;
      trees.push({ species: isSakura ? 'sakura' : 'oak', x: p.x, z: p.z, s: 0.46 + rand() * 0.12 });
      colliders.addCircle(p.x, p.z, 0.3);
    }
  }

  // ------------------------------------------------------------------ materials (PBR + emissive windows + night glow)
  const wallCfg = {
    apartment: { roughness: 1.0, metalness: 0.04, envMapIntensity: 0.55, ns: 0.55, glow: [0.03, 1.15] },
    brick:     { roughness: 1.0, metalness: 0.02, envMapIntensity: 0.42, ns: 0.85, glow: [0.03, 1.15] },
    office:    { roughness: 1.0, metalness: 0.14, envMapIntensity: 0.72, ns: 0.50, glow: [0.04, 1.35] },
    shop:      { roughness: 1.0, metalness: 0.05, envMapIntensity: 0.52, ns: 0.62, glow: [0.08, 1.75] },
    glass:     { roughness: 1.0, metalness: 0.42, envMapIntensity: 1.15, ns: 0.45, glow: [0.04, 1.4] },
    concrete:  { roughness: 1.0, metalness: 0.02, envMapIntensity: 0.34, ns: 0.60, glow: [0.02, 0.8] },
    machiya:   { roughness: 1.0, metalness: 0.02, envMapIntensity: 0.40, ns: 0.80, glow: [0.05, 1.45] },
    tower:     { roughness: 1.0, metalness: 0.08, envMapIntensity: 0.78, ns: 0.55, glow: [0.035, 1.15] },
    hotel:     { roughness: 1.0, metalness: 0.06, envMapIntensity: 0.68, ns: 0.62, glow: [0.05, 1.5] },
    mall:      { roughness: 1.0, metalness: 0.10, envMapIntensity: 0.86, ns: 0.50, glow: [0.10, 1.85] },
    curtain:   { roughness: 1.0, metalness: 0.52, envMapIntensity: 1.30, ns: 0.42, glow: [0.045, 1.45] },
  };
  for (const k of KINDS) {
    const geo = walls[k].geometry();
    if (!geo) continue;
    const pbr = facadePBR(k);
    const cfg = wallCfg[k];
    const wm = new THREE.MeshStandardMaterial({
      map: pbr.map,
      normalMap: pbr.normalMap,
      normalScale: new THREE.Vector2(cfg.ns, cfg.ns),
      roughnessMap: pbr.roughnessMap,
      vertexColors: true,
      roughness: cfg.roughness,
      metalness: cfg.metalness,
      envMapIntensity: cfg.envMapIntensity,
      emissive: new THREE.Color(1, 1, 1),
      emissiveMap: facadeEmissiveTexture(k),
      emissiveIntensity: cfg.glow[0],
    });
    applyAnimeShading(wm, {
      shadowLift: 0.12,
      rimStrength: 0.03,
      stepStrength: 0.14,
      cacheKey: `anime-city-${k}`,
    });
    nightMats.push({ mat: wm, day: cfg.glow[0], night: cfg.glow[1] });
    const m = new THREE.Mesh(geo, wm);
    m.castShadow = true;
    m.receiveShadow = true;
    root.add(m);
  }

  const rg = flatRoofs.geometry();
  if (rg) {
    const m = new THREE.Mesh(rg, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, envMapIntensity: 0.24 }));
    m.receiveShadow = true;
    root.add(m);
  }

  const pg = pitchedRoofs.geometry();
  if (pg) {
    const roofPBR = kawaraRoofPBR('#3c4654');
    const rm = new THREE.MeshStandardMaterial({
      map: roofPBR.map,
      normalMap: roofPBR.normalMap,
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughnessMap: roofPBR.roughnessMap,
      vertexColors: true,
      roughness: 1.0,
      metalness: 0.08,
      envMapIntensity: 0.55,
      side: THREE.DoubleSide,
    });
    const m = new THREE.Mesh(pg, rm);
    m.castShadow = true;
    m.receiveShadow = true;
    root.add(m);
  }

  // Facade/rooftop details (AC units, balconies, awnings, masts...) are by far the densest
  // city geometry, so merge them in Z bands instead of one city-wide mesh: off-screen bands
  // are frustum-culled, and on phones bands beyond the detail range are skipped entirely
  // (the walls, roofs, signs and street furniture remain fully drawn).
  const detailBands = [];
  if (details.length) {
    const dm = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.74,
      metalness: 0.10,
      envMapIntensity: 0.36,
    });
    const BAND_Z = 160;
    const buckets = new Map();
    for (const it of details) {
      const z = it.matrix.elements[14];
      const key = Math.floor(z / BAND_Z);
      let list = buckets.get(key);
      if (!list) buckets.set(key, (list = []));
      list.push(it);
    }
    for (const list of buckets.values()) {
      const geo = mergeColoured(list);
      geo.computeBoundingSphere();
      const m = new THREE.Mesh(geo, dm);
      m.castShadow = true;
      m.receiveShadow = true;
      root.add(m);
      detailBands.push({ mesh: m, cx: geo.boundingSphere.center.x, cz: geo.boundingSphere.center.z });
    }
  }
  const detailCull2 = mobile ? 540 * 540 : Infinity;

  function update(cameraOrPos) {
    if (!cameraOrPos || !detailBands.length) return;
    const cp = cameraOrPos.position || cameraOrPos;
    const cx = cp.x || 0, cz = cp.z || 0;
    for (let i = 0; i < detailBands.length; i++) {
      const b = detailBands[i];
      if (detailCull2 === Infinity) { b.mesh.visible = true; continue; }
      const dx = b.cx - cx, dz = b.cz - cz;
      b.mesh.visible = dx * dx + dz * dz <= detailCull2;
    }
  }

  // ------------------------------------------------------------------ batch signs into one atlas mesh
  function buildBoards() {
    if (!boardItems.length) return;
    const unique = new Map();
    for (const b of boardItems) {
      if (!unique.has(b.tex)) {
        const img = b.tex.image;
        unique.set(b.tex, { tex: b.tex, w: img.width, h: img.height });
      }
    }
    const list = [...unique.values()].sort((a, b) => b.h - a.h || b.w - a.w);
    const pad = 6;
    const pack = (size) => {
      let x = pad, y = pad, rowH = 0;
      const rects = new Map();
      for (const it of list) {
        if (it.w + pad * 2 > size) return null;
        if (x + it.w + pad > size) { x = pad; y += rowH + pad; rowH = 0; }
        if (y + it.h + pad > size) return null;
        rects.set(it, { x, y, w: it.w, h: it.h });
        x += it.w + pad;
        if (it.h > rowH) rowH = it.h;
      }
      return rects;
    };
    // Phones pack signs into a smaller atlas (less canvas / GPU memory); larger sizes stay
    // available as fallbacks if the sign set outgrows it.
    let size = mobile ? 1024 : 2048, rects = pack(size);
    if (!rects) { size *= 2; rects = pack(size); }
    if (!rects) { size *= 2; rects = pack(size); }
    if (!rects) { size *= 2; rects = pack(size); }
    const cv = document.createElement('canvas');
    cv.width = size; cv.height = size;
    const g = cv.getContext('2d');
    g.fillStyle = '#05070a'; g.fillRect(0, 0, size, size);
    for (const it of list) { const r = rects.get(it); g.drawImage(it.tex.image, r.x, r.y); }
    const atlas = new THREE.CanvasTexture(cv);
    atlas.colorSpace = THREE.SRGBColorSpace;
    atlas.anisotropy = mobile ? 2 : 8;
    atlas.wrapS = atlas.wrapT = THREE.ClampToEdgeWrapping;
    atlas.needsUpdate = true;

    const groups = new Map();
    for (const b of boardItems) {
      const key = String(b.night);
      if (!groups.has(key)) groups.set(key, { night: b.night, pos: [], uv: [], idx: [], n: 0 });
      const gr = groups.get(key);
      const r = rects.get(unique.get(b.tex));
      const u0 = (r.x + 0.5) / size, u1 = (r.x + r.w - 0.5) / size;
      const v1 = 1 - (r.y + 0.5) / size, v0 = 1 - (r.y + r.h - 0.5) / size;
      const base = gr.n;
      for (const c of b.corners) gr.pos.push(c[0], c[1], c[2]);
      gr.uv.push(u0, v0, u1, v0, u1, v1, u0, v1);
      gr.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
      gr.n += 4;
    }
    for (const gr of groups.values()) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(gr.pos, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(gr.uv, 2));
      geo.setIndex(gr.idx);
      geo.computeVertexNormals();
      const mat = new THREE.MeshBasicMaterial({
        map: atlas, side: THREE.DoubleSide, color: new THREE.Color(0.93, 0.93, 0.93), fog: true,
      });
      const m = new THREE.Mesh(geo, mat);
      m.userData.noAO = true;
      root.add(m);
      nightMats.push({ mat, day: 0.93, night: gr.night });
    }
  }

  // ------------------------------------------------------------------ light halos as one additive Points cloud
  function buildGlows() {
    if (!glowItems.length) return null;
    const n = glowItems.length;
    const pos = new Float32Array(n * 3), col = new Float32Array(n * 3), sz = new Float32Array(n), st = new Float32Array(n);
    glowItems.forEach((q, i) => {
      pos[i * 3] = q.x; pos[i * 3 + 1] = q.y; pos[i * 3 + 2] = q.z;
      col[i * 3] = q.r; col[i * 3 + 1] = q.g; col[i * 3 + 2] = q.b;
      sz[i] = q.size; st[i] = q.strength;
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('gcolor', new THREE.BufferAttribute(col, 3));
    geo.setAttribute('size', new THREE.BufferAttribute(sz, 1));
    geo.setAttribute('strength', new THREE.BufferAttribute(st, 1));
    const mat = new THREE.ShaderMaterial({
      uniforms: { map: { value: glowTex }, uHeight: { value: 900 }, uNight: { value: 0 } },
      vertexShader: `
        attribute float size;
        attribute float strength;
        attribute vec3 gcolor;
        uniform float uHeight;
        uniform float uNight;
        varying vec3 vColor;
        varying float vA;
        void main() {
          vColor = gcolor;
          vA = strength * uNight;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          float px = size * projectionMatrix[1][1] * uHeight * 0.5 / max(0.5, -mv.z);
          gl_PointSize = clamp(px, 1.0, 640.0);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `
        uniform sampler2D map;
        varying vec3 vColor;
        varying float vA;
        void main() {
          float a = texture2D(map, gl_PointCoord).a;
          gl_FragColor = vec4(vColor * a * vA, a * vA);
        }`,
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
    });
    const pts = new THREE.Points(geo, mat);
    pts.userData.noAO = true;
    pts.renderOrder = 2;
    pts.frustumCulled = false;
    pts.onBeforeRender = (renderer) => {
      mat.uniforms.uHeight.value = renderer.getDrawingBufferSize(sizeTmp).y;
    };
    root.add(pts);
    return mat;
  }
  const sizeTmp = new THREE.Vector2();
  buildBoards();
  glowMat = buildGlows();

  /** 0..1 night factor: ramps emissive windows, neon boards, billboards and light halos. */
  let cityNight = -1;
  function setNight(k) {
    const v = k < 0 ? 0 : k > 1 ? 1 : k;
    // skip the material loop when the factor has not moved visibly (most day frames)
    if (Math.abs(v - cityNight) < 0.0008) return;
    cityNight = v;
    for (const n of nightMats) {
      const val = n.day + (n.night - n.day) * v;
      if (n.mat.isMeshBasicMaterial) n.mat.color.setScalar(val);
      else n.mat.emissiveIntensity = val;
    }
    if (glowMat) glowMat.uniforms.uNight.value = v;
    root.userData.night = v;
  }
  setNight(0);

  return { group: root, trees, setNight, update };
}
