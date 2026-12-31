import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  WORLD, STATIONS, zoneWeights, aridity, terrainHeight, terrainSlope, smoothstep, fbm,
  roadClearance, LAKE_CX, LAKE_R,
} from '../game/terrain.js';
import { nearestRoad, ROAD_HALF_WIDTH } from '../game/route.js';
import { VIEWPOINT } from '../game/layout.js';
import { mulberry32, makeInstanced } from './utils.js';
import {
  barkPBR, rockPBR, leafClusterTexture, sakuraClusterTexture, needleBranchTexture, grassTuftTexture, frondTexture,
  flowerTexture,
} from './textures.js';
import { makeToonMaterial, applyAnimeShading } from './animeToon.js';

// ============================================================================
// Chunked, level-of-detail vegetation.
//  * The world is cut into CH x CH metre chunks that are generated lazily (a few ms each) as the
//    camera approaches, so start-up stays fast and memory only holds what has been visited.
//  * Every chunk keeps three instanced representations of its plants:
//      LOD0  textured trunks + alpha-tested leaf/needle cards (close up, casts shadows)
//      LOD1  low-poly vertex-coloured solids
//      LOD2  a handful of triangles per tree for the distance
//    and the LOD shown depends on the distance from the camera to the chunk, plus frustum culling.
// ============================================================================

const CH = 96;
const SPACING = 6;
// Quality-dependent streaming distances (see src/core/graphics.js). These defaults match the
// old High look and are replaced by setQuality() as soon as the game applies a preset.
let LOD0_DIST = 128; // lush textured trees & sakura canopies close up
let LOD1_DIST = 260;
let LOD2_DIST = 820;
let BUILD_DIST = LOD2_DIST + 40;
let UNLOAD_DIST = 1040; // hysteresis: chunks are dropped from memory well past their draw distance
let VEG_SHADOWS = true;

const UP = new THREE.Vector3(0, 1, 0);

// ------------------------------------------------------------------ tiny noise for geometry
function h3(i, j, k) {
  let n = Math.imul(i, 374761393) ^ Math.imul(j, 668265263) ^ Math.imul(k, 1274126177);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  n ^= n >>> 16;
  return (n >>> 0) / 4294967296;
}
function vnoise(x, y, z) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const fx = x - xi, fy = y - yi, fz = z - zi;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy), w = fz * fz * (3 - 2 * fz);
  const l = (a, b, t) => a + (b - a) * t;
  return l(
    l(l(h3(xi, yi, zi), h3(xi + 1, yi, zi), u), l(h3(xi, yi + 1, zi), h3(xi + 1, yi + 1, zi), u), v),
    l(l(h3(xi, yi, zi + 1), h3(xi + 1, yi, zi + 1), u), l(h3(xi, yi + 1, zi + 1), h3(xi + 1, yi + 1, zi + 1), u), v),
    w
  );
}

// ------------------------------------------------------------------ geometry helpers
const nonIndexed = (g) => (g.index ? g.toNonIndexed() : g);

function tube(a, b, r0, r1, seg = 6, uvScale = 0.45) {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  const g = new THREE.CylinderGeometry(r1, r0, len, seg, 1, true);
  const uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setY(i, uv.getY(i) * len * uvScale);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, dir.normalize()));
  g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
  return nonIndexed(g);
}

/** A flat card whose root sits at the origin and extends along +X, then pitched / yawed. */
function card(L, W, { x = 0, y = 0, z = 0, yaw = 0, pitch = 0, roll = 0, centred = false } = {}) {
  const g = new THREE.PlaneGeometry(L, W);
  if (!centred) g.translate(L / 2, 0, 0);
  g.rotateX(-Math.PI / 2 + roll);
  g.rotateZ(pitch);
  g.rotateY(yaw);
  g.translate(x, y, z);
  return nonIndexed(g);
}

/** Deterministic -1..1 jitter so each leaf cluster gets its own irregular card orientation. */
function clusterJitter(x, y, z, k) {
  const s = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719 + k * 4.1414) * 43758.5453;
  return (s - Math.floor(s)) * 2 - 1;
}

/**
 * Three crossed cards (two upright, one umbrella-like): a leaf cluster that reads from every angle.
 * Each card is slightly tilted and yawed away from the axes so cards are rarely seen dead edge-on
 * (an edge-on alpha-tested card collapses into a thin dark line across the canopy).
 */
function cluster(size, x, y, z, yaw) {
  const out = [];
  const j = (k) => clusterJitter(x, y, z, k);
  out.push(card(size, size, { x, y, z, yaw: yaw + j(1) * 0.5, roll: Math.PI / 2 + j(2) * 0.4, pitch: j(3) * 0.32, centred: true }));
  out.push(card(size, size, { x, y, z, yaw: yaw + Math.PI / 2 + j(4) * 0.5, roll: Math.PI / 2 + j(5) * 0.4, pitch: j(6) * 0.32, centred: true }));
  out.push(card(size, size, { x, y, z, yaw: yaw + 0.7 + j(7) * 0.55, pitch: j(8) * 0.6, roll: j(9) * 0.5, centred: true }));
  return out;
}

/** Point the normals of foliage outwards-and-up so double-sided cards light like a soft volume. */
function softNormals(g, cx, cy, cz, up = 0.85, out = 0.6) {
  const p = g.attributes.position, n = g.attributes.normal;
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.set(p.getX(i) - cx, p.getY(i) - cy, p.getZ(i) - cz).normalize().multiplyScalar(out);
    v.y += up;
    v.normalize();
    n.setXYZ(i, v.x, v.y, v.z);
  }
  return g;
}

function paint(g, fn) {
  const p = g.attributes.position;
  const arr = new Float32Array(p.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    c.set(fn(p.getX(i), p.getY(i), p.getZ(i)));
    arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g;
}
const solid = (g) => { const o = nonIndexed(g); if (o.attributes.uv) o.deleteAttribute('uv'); return o; };

/** A smooth lumpy blob (tree crown / bush). */
function blob(r, detail, { x = 0, y = 0, z = 0, sx = 1, sy = 1, sz = 1, seed = 0, jag = 0.22 } = {}) {
  let g = new THREE.IcosahedronGeometry(r, detail);
  g.deleteAttribute('uv');
  g.deleteAttribute('normal');
  g = mergeVertices(g, 1e-4);
  const p = g.attributes.position, v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const k = 1 + (vnoise(v.x / r * 1.4 + seed, v.y / r * 1.4, v.z / r * 1.4) - 0.5) * jag * 2;
    p.setXYZ(i, v.x * k * sx + x, v.y * k * sy + y, v.z * k * sz + z);
  }
  g.computeVertexNormals();
  return nonIndexed(g);
}

/** Craggy rock: displaced low-poly sphere with flat shading. */
function rockGeo(detail, seed, angular) {
  let g = angular ? new THREE.DodecahedronGeometry(1, detail) : new THREE.IcosahedronGeometry(1, detail);
  g.deleteAttribute('uv');
  g.deleteAttribute('normal');
  g = mergeVertices(g, 1e-4);
  const p = g.attributes.position, v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const k = 1 + (vnoise(v.x * 1.7 + seed, v.y * 1.7, v.z * 1.7) - 0.5) * (angular ? 0.7 : 0.55)
      + (vnoise(v.x * 4.1 + seed, v.y * 4.1, v.z * 4.1) - 0.5) * 0.22;
    p.setXYZ(i, v.x * k, v.y * k * 0.72 + 0.2, v.z * k);
  }
  g = nonIndexed(g);
  g.computeVertexNormals(); // non-indexed => flat facets
  // planar rock-face UVs so the rockPBR strata / normal maps have coordinates to sample
  {
    const posA = g.attributes.position;
    const uvA = new Float32Array(posA.count * 2);
    for (let i = 0; i < posA.count; i++) {
      const x = posA.getX(i), y = posA.getY(i), z = posA.getZ(i);
      uvA[i * 2] = x * 0.85 + z * 0.38;
      uvA[i * 2 + 1] = y * 0.9 + z * 0.22;
    }
    g.setAttribute('uv', new THREE.BufferAttribute(uvA, 2));
  }
  return paint(g, (x, y, z) => {
    const band = Math.sin(y * 7.5 + vnoise(x * 2, y * 2, z * 2) * 4) * 0.5 + 0.5;
    const n = vnoise(x * 3 + seed, y * 3, z * 3);
    const l = 0.46 + n * 0.14 + band * 0.07 + Math.max(0, y) * 0.1;
    return new THREE.Color().setRGB(l * 1.02, l * 0.98, l * 0.92);
  });
}

// ------------------------------------------------------------------ prototype library
function buildProtos() {
  const brown = '#4f3f31';
  const P = { lod0: {}, lod1: {}, lod2: {} };
  const rand = mulberry32(777);

  // ---- LOD0 conifers
  const conifer = (height, whorls, perWhorl, y0, Lmax, Lmin, droop0, droop1, wFrac, trunkR) => {
    const trunk = [], leaf = [];
    const pts = [new THREE.Vector3(0, 0, 0), new THREE.Vector3(0.12, height * 0.35, 0.05), new THREE.Vector3(0.05, height * 0.7, -0.06), new THREE.Vector3(0, height, 0)];
    for (let i = 0; i < 3; i++) trunk.push(tube(pts[i], pts[i + 1], trunkR * (1 - i * 0.32), trunkR * (1 - (i + 1) * 0.32) + 0.02, 7));
    for (let w = 0; w < whorls; w++) {
      const t = w / (whorls - 1);
      const y = y0 + (height - y0 - 0.4) * t;
      const L = Lmax + (Lmin - Lmax) * Math.pow(t, 0.85);
      const droop = droop0 + (droop1 - droop0) * t;
      for (let b = 0; b < perWhorl; b++) {
        const yaw = (b / perWhorl) * Math.PI * 2 + w * 2.399 + rand() * 0.25;
        const l = L * (0.85 + rand() * 0.3);
        const pitch = -droop + (rand() - 0.5) * 0.18;
        leaf.push(card(l, l * wFrac, { y, yaw, pitch }));
        leaf.push(card(l, l * wFrac, { y: y + 0.05, yaw, pitch, roll: Math.PI / 2.4 }));
      }
    }
    // leader
    leaf.push(card(1.5, 0.9, { y: height - 1.2, yaw: 0, pitch: 1.35 }));
    leaf.push(card(1.5, 0.9, { y: height - 1.2, yaw: 0, pitch: 1.35, roll: Math.PI / 2 }));
    return {
      trunk: mergeGeometries(trunk),
      leaf: softNormals(mergeGeometries(leaf), 0, height * 0.45, 0, 0.7, 0.8),
    };
  };
  P.lod0.pine = conifer(14.5, 12, 6, 3.4, 4.5, 0.9, 0.5, 0.15, 0.6, 0.3);
  P.lod0.fir = conifer(18, 16, 7, 2.2, 2.9, 0.5, 0.75, 0.25, 0.58, 0.28);

  // ---- LOD0 broadleaf trees
  const broadleaf = (trunkH, top, centreY, rx, ry, rz, n, csize, trunkR) => {
    const trunk = [], leaf = [];
    trunk.push(tube(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0.1, trunkH * 0.5, 0), trunkR, trunkR * 0.78, 8));
    trunk.push(tube(new THREE.Vector3(0.1, trunkH * 0.5, 0), new THREE.Vector3(0, trunkH, 0.05), trunkR * 0.78, trunkR * 0.6, 8));
    for (let i = 0; i < n; i++) {
      // fibonacci-ish spread inside an ellipsoid
      const u = (i + 0.5) / n, a = i * 2.399;
      const r = Math.sqrt(0.25 + 0.75 * u);
      const yy = (u * 2 - 1) * 0.92;
      const rr = Math.sqrt(1 - yy * yy) * r;
      const x = Math.cos(a) * rr * rx, z = Math.sin(a) * rr * rz, y = centreY + yy * ry;
      leaf.push(...cluster(csize * (0.85 + rand() * 0.35), x, y, z, rand() * 3));
      if (i < 5 || (i % 3 === 0 && top)) {
        const from = new THREE.Vector3(0, trunkH * (0.7 + rand() * 0.3), 0);
        const to = new THREE.Vector3(x * 0.55, Math.min(y, trunkH + ry * 0.7), z * 0.55);
        trunk.push(tube(from, to, trunkR * 0.32, trunkR * 0.12, 5));
      }
    }
    return {
      trunk: mergeGeometries(trunk),
      leaf: softNormals(mergeGeometries(leaf), 0, centreY, 0, 0.9, 0.55),
    };
  };
  P.lod0.oak = broadleaf(3.0, true, 6.8, 4.9, 3.6, 4.9, 26, 3.85, 0.44);
  P.lod0.sakura = broadleaf(2.9, true, 6.6, 5.2, 3.1, 5.2, 28, 3.9, 0.42);
  P.lod0.poplar = broadleaf(2.6, false, 8.6, 1.9, 5.5, 1.9, 20, 2.85, 0.32);

  // ---- LOD0 palm
  {
    const trunk = [], leaf = [];
    const H = 9.5, bend = 1.4, N = 8;
    const at = (k) => new THREE.Vector3(bend * Math.pow(k / N, 2), (H * k) / N, 0);
    for (let k = 0; k < N; k++) trunk.push(tube(at(k), at(k + 1), 0.3 - k * 0.012, 0.3 - (k + 1) * 0.012, 7, 0.9));
    const top = at(N);
    for (let i = 0; i < 4; i++) trunk.push(nonIndexed(new THREE.SphereGeometry(0.2, 6, 5).translate(top.x + Math.cos(i * 1.6) * 0.3, top.y - 0.4, top.z + Math.sin(i * 1.6) * 0.3)));
    const fronds = 13;
    for (let i = 0; i < fronds; i++) {
      const yaw = (i / fronds) * Math.PI * 2 + rand() * 0.3;
      const old = i % 3 === 0;
      const p1 = old ? 0.1 : 0.5 + rand() * 0.2;
      leaf.push(card(2.0, 1.25, { x: top.x, y: top.y, z: top.z, yaw, pitch: p1 }));
      // second half of the frond arches over and droops
      const ex = Math.cos(p1) * 2.0, ey = Math.sin(p1) * 2.0;
      const g2 = card(2.0, 1.15, { pitch: -(old ? 0.85 : 0.4 + rand() * 0.2) });
      g2.translate(ex, ey, 0);
      g2.rotateY(yaw);
      g2.translate(top.x, top.y, top.z);
      leaf.push(g2);
    }
    P.lod0.palm = {
      trunk: mergeGeometries(trunk),
      leaf: softNormals(mergeGeometries(leaf), top.x, top.y - 0.5, 0, 0.8, 0.6),
    };
  }

  // ---- LOD0 bush / grass / scrub / rocks
  {
    const leaf = [];
    for (let i = 0; i < 6; i++) {
      const a = i * 1.9;
      leaf.push(...cluster(1.5, Math.cos(a) * 0.5, 0.55 + (i % 3) * 0.2, Math.sin(a) * 0.5, a));
    }
    P.lod0.bush = { leaf: softNormals(mergeGeometries(leaf), 0, 0.3, 0, 1.0, 0.45) };

    const gr = [];
    for (let i = 0; i < 3; i++) gr.push(card(1.1, 0.85, { yaw: (i * Math.PI) / 3, roll: Math.PI / 2, centred: true, y: 0.42 }));
    P.lod0.grass = { leaf: softNormals(mergeGeometries(gr), 0, 0, 0, 1.2, 0.2) };

    const sc = [];
    for (let i = 0; i < 4; i++) {
      const a = i * 1.7;
      sc.push(paint(blob(0.55, 1, { x: Math.cos(a) * 0.45, y: 0.25 + (i % 2) * 0.1, z: Math.sin(a) * 0.45, sy: 0.6, seed: i * 3.1, jag: 0.35 }), (x, y) => new THREE.Color('#7b7248').lerp(new THREE.Color('#a39a62'), THREE.MathUtils.clamp(y * 1.6, 0, 1))));
    }
    P.lod0.scrub = { solid: mergeGeometries(sc.map(solid)) };
    P.lod0.rockA = { solid: rockGeo(2, 1.3, false) };
    P.lod0.rockB = { solid: rockGeo(1, 7.7, true) };
  }

  // ---- LOD1 / LOD2 solids (layered painterly silhouettes — NO bare primitive cones!)
  const needleCol = (x, y, z) => new THREE.Color('#2c5c43').lerp(new THREE.Color('#6ba65e'), THREE.MathUtils.clamp(y / 14, 0, 1) * 0.72 + vnoise(x * 1.4, y, z * 1.4) * 0.28);
  const sakuraCol = (x, y, z) => new THREE.Color('#d98ca4').lerp(new THREE.Color('#f7d4df'), THREE.MathUtils.clamp((y - 4.0) / 5.5, 0, 1) * 0.8 + vnoise(x * 1.2, y, z * 1.2) * 0.2);
  {
    const parts = [paint(solid(tube(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 4.2, 0), 0.32, 0.2, 6)), () => brown)];
    // Scalloped drooping foliage tiers for Japanese cedar/pine silhouettes
    for (let k = 0; k < 6; k++) {
      const t = k / 5;
      const y0 = 2.4 + k * 2.05;
      const rBot = 3.1 * (1 - t * 0.68) + 0.35;
      const rTop = rBot * 0.38;
      const h = 3.1 * (1 - t * 0.32);
      const g = new THREE.CylinderGeometry(rTop, rBot, h, 12, 1, false);
      const pos = g.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        const px = pos.getX(i), py = pos.getY(i), pz = pos.getZ(i);
        const rad = Math.hypot(px, pz);
        if (rad > 0.05 && py < 0) {
          const ang = Math.atan2(pz, px);
          const ruffle = 1.0 + Math.sin(ang * 6 + k * 1.7) * 0.16;
          pos.setX(i, px * ruffle);
          pos.setZ(i, pz * ruffle);
          pos.setY(i, py + Math.cos(ang * 6 + k) * 0.18);
        }
      }
      g.translate(0, y0 + h / 2, 0);
      g.computeVertexNormals();
      parts.push(paint(solid(g), needleCol));
    }
    P.lod1.conifer = mergeGeometries(parts);
    // LOD2: two sculpted ruffled tiers instead of a raw cone
    const c2Parts = [paint(solid(tube(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 3.2, 0), 0.3, 0.22, 5)), () => brown)];
    for (let k = 0; k < 3; k++) {
      const rB = 2.9 * (1 - k * 0.28);
      const g = new THREE.CylinderGeometry(rB * 0.35, rB, 4.6, 9, 1, false);
      g.translate(0, 3.8 + k * 2.9, 0);
      c2Parts.push(paint(solid(g), needleCol));
    }
    P.lod2.conifer = mergeGeometries(c2Parts);
  }
  {
    const leafCol = (x, y, z) => new THREE.Color('#3f7d42').lerp(new THREE.Color('#90c958'), THREE.MathUtils.clamp((y - 4.2) / 6.2, 0, 1) * 0.85 + vnoise(x * 1.3, y * 1.3, z * 1.3) * 0.22);
    const trunk = paint(solid(tube(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 3.8, 0), 0.42, 0.28, 7)), () => brown);
    P.lod1.broad = mergeGeometries([
      trunk,
      paint(blob(3.3, 2, { x: 0, y: 7.4, z: 0, sy: 0.82, seed: 1, jag: 0.16 }), leafCol),
      paint(blob(2.6, 1, { x: 2.2, y: 6.3, z: 0.9, sy: 0.78, seed: 5, jag: 0.16 }), leafCol),
      paint(blob(2.5, 1, { x: -2.0, y: 6.6, z: -1.3, sy: 0.78, seed: 9, jag: 0.16 }), leafCol),
      paint(blob(2.2, 1, { x: -0.4, y: 8.6, z: 1.4, sy: 0.74, seed: 13, jag: 0.14 }), leafCol),
    ]);
    P.lod2.broad = mergeGeometries([
      paint(solid(tube(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 3.6, 0), 0.4, 0.3, 5)), () => brown),
      paint(blob(4.2, 1, { y: 7.1, sy: 0.82, seed: 2, jag: 0.14 }), leafCol),
    ]);

    const sTrunk = paint(solid(tube(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 3.5, 0), 0.4, 0.26, 7)), () => '#5e4b45');
    P.lod1.sakura = mergeGeometries([
      sTrunk,
      paint(blob(3.5, 2, { x: 0, y: 7.0, z: 0, sy: 0.70, seed: 4, jag: 0.16 }), sakuraCol),
      paint(blob(2.7, 1, { x: 2.4, y: 6.1, z: 0.8, sy: 0.68, seed: 7, jag: 0.16 }), sakuraCol),
      paint(blob(2.6, 1, { x: -2.2, y: 6.3, z: -1.1, sy: 0.68, seed: 11, jag: 0.16 }), sakuraCol),
    ]);
    P.lod2.sakura = mergeGeometries([
      paint(solid(tube(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 3.4, 0), 0.38, 0.28, 5)), () => '#5e4b45'),
      paint(blob(4.3, 1, { y: 6.8, sy: 0.68, seed: 6, jag: 0.14 }), sakuraCol),
    ]);
  }
  {
    const frond = (elev, yaw, base) => {
      const g = new THREE.ConeGeometry(0.28, 3.8, 4);
      g.translate(0, 1.9, 0);
      g.rotateZ(-(Math.PI / 2 - elev));
      g.rotateY(yaw);
      g.translate(base.x, base.y, base.z);
      return paint(solid(g), () => '#58803a');
    };
    const top = new THREE.Vector3(1.4, 9.5, 0);
    const trunk = [];
    for (let k = 0; k < 4; k++) {
      const f = (kk) => new THREE.Vector3(1.4 * Math.pow(kk / 4, 2), (9.5 * kk) / 4, 0);
      trunk.push(paint(solid(tube(f(k), f(k + 1), 0.3 - k * 0.03, 0.3 - (k + 1) * 0.03, 5)), () => '#7a6246'));
    }
    const fr = [];
    for (let i = 0; i < 8; i++) fr.push(frond(0.5 - (i % 2) * 0.35, (i / 8) * Math.PI * 2, top));
    P.lod1.palm = mergeGeometries([...trunk, ...fr]);
    P.lod2.palm = mergeGeometries([...trunk.slice(0, 2), ...fr.filter((_, i) => i % 2 === 0)]);
  }
  P.lod1.bush = mergeGeometries([
    paint(blob(0.85, 1, { y: 0.55, sy: 0.75, seed: 3 }), (x, y) => new THREE.Color('#3e6334').lerp(new THREE.Color('#6d9040'), THREE.MathUtils.clamp(y, 0, 1))),
    paint(blob(0.6, 1, { x: 0.7, y: 0.4, z: 0.2, sy: 0.7, seed: 8 }), (x, y) => new THREE.Color('#3e6334').lerp(new THREE.Color('#6d9040'), THREE.MathUtils.clamp(y, 0, 1))),
  ]);
  P.lod1.rock = rockGeo(1, 1.3, false);
  P.lod2.rock = rockGeo(0, 4.1, true);

  // ---- forest floor dressing: LOD0 only, because it only reads up close ----
  {
    // fern: a ring of arching fronds
    const fr = [];
    for (let i = 0; i < 5; i++) {
      const yaw = (i / 5) * Math.PI * 2 + rand() * 0.4;
      fr.push(card(0.9, 0.5, { y: 0.3, yaw, pitch: -0.55 - rand() * 0.3 }));
      fr.push(card(0.9, 0.5, { y: 0.36, yaw: yaw + 0.35, pitch: -0.3 - rand() * 0.3, roll: Math.PI / 2 }));
    }
    P.lod0.fern = { leaf: softNormals(mergeGeometries(fr), 0, 0.2, 0, 1.15, 0.5) };

    // wild flowers: crossed cards, tinted per instance by the species tint
    const fl = [];
    for (let i = 0; i < 3; i++) {
      fl.push(card(0.55, 0.55, { y: 0.26, yaw: (i / 3) * Math.PI }));
    }
    P.lod0.flower = { leaf: softNormals(mergeGeometries(fl), 0, 0.1, 0, 1.0, 0.4) };

    // fallen log lying across the litter
    const lg = tube(new THREE.Vector3(-0.95, 0.17, 0), new THREE.Vector3(0.95, 0.17, 0.14), 0.18, 0.13, 8);
    P.lod0.log = {
      solid: paint(solid(lg), (x, y) => new THREE.Color('#6b5942')
        .lerp(new THREE.Color('#493b2b'), THREE.MathUtils.clamp(Math.abs(y - 0.17) * 3 + vnoise(x * 5, y * 5, 0) * 0.4, 0, 1))),
    };

    // mossy rock: grey stone with green creeping over the top
    P.lod0.rockMoss = {
      solid: paint(solid(rockGeo(1, 4.4, false)), (x, y, z) => new THREE.Color('#7d7a70')
        .lerp(new THREE.Color('#5d7a45'), THREE.MathUtils.clamp(y * 1.3 + vnoise(x * 3, y * 3, z * 3) * 0.5 - 0.2, 0, 1))),
    };
  }
  return P;
}

// ------------------------------------------------------------------ species table
// group: which LOD1/LOD2 prototype stands in for it; emu: scale applied at those levels.
const SPECIES = {
  pine:   { group: 'conifer', emu: [1, 1], tint: 'conifer' },
  fir:    { group: 'conifer', emu: [0.78, 1.25], tint: 'conifer' },
  oak:    { group: 'broad', emu: [1, 1], tint: 'leaf' },
  sakura: { group: 'sakura', emu: [1, 1], tint: 'sakura' },
  poplar: { group: 'broad', emu: [0.5, 1.4], tint: 'leaf' },
  palm:   { group: 'palm', emu: [1, 1], tint: 'palm' },
  bush:   { group: 'bush', emu: [1, 1], tint: 'leaf' },
  scrub:  { group: 'bush', emu: [1, 0.8], tint: 'dry' },
  grass:  { group: null },
  rockA:  { group: 'rock', emu: [1, 1], tint: 'rock' },
  rockB:  { group: 'rock', emu: [1, 1], tint: 'rock' },
  // forest floor: LOD0 only, they only read within a few metres
  fern:     { group: null, tint: 'leaf' },
  flower:   { group: null },
  log:      { group: null },
  rockMoss: { group: null, tint: 'rock' },
};

const _c = new THREE.Color();
function tintFor(kind, a, rand) {
  const r = rand();
  switch (kind) {
    case 'sakura':  return _c.setRGB(0.98 + r * 0.04, 0.94 + r * 0.06, 0.96 + r * 0.04).clone();
    case 'conifer': return _c.setRGB(0.88 + r * 0.14, 0.95 + r * 0.08, 0.90 + r * 0.12).clone();
    case 'palm':    return _c.setRGB(0.92 + r * 0.08, 1.0, 0.88 + r * 0.12).clone();
    case 'dry':     return _c.setRGB(1.0, 0.95 + r * 0.05, 0.82 + r * 0.18).clone();
    case 'rock':    return _c.setRGB(0.88 + r * 0.12, 0.90 + r * 0.10, 0.94 + r * 0.08).clone();
    default: {
      const roll = rand();
      if (roll < 0.09) {
        // Warm golden-amber autumn maple accent tree
        return _c.setRGB(1.04, 0.92 + r * 0.06, 0.58 + r * 0.10).clone();
      }
      const dry = Math.min(1, a * 1.1);
      return _c.setRGB(0.88 + r * 0.12 + dry * 0.10, 0.96 + r * 0.06 - dry * 0.04, 0.82 + r * 0.16 - dry * 0.22).clone();
    }
  }
}

// ------------------------------------------------------------------ materials
function buildMaterials() {
  const leaf = (map, extra = {}) => {
    // Matte alpha-tested foliage card. There is no MSAA on the canvas, so `alphaToCoverage`
    // is deliberately NOT used (it is a no-op at best and driver-dependent at worst). Roughness
    // is 1 and the anime rim light is off: the old 0.82 roughness and cool-white rim (which
    // peaked on cards seen edge-on) turned thin leaf slivers into bright, twinkling highlights.
    // The leaf textures themselves are painted without near-white leaves / hairline bright tips.
    const m = new THREE.MeshStandardMaterial({
      map, alphaTest: 0.36, side: THREE.DoubleSide, roughness: 1.0, metalness: 0, ...extra,
    });
    return applyAnimeShading(m, {
      shadowLift: 0.14,
      rimStrength: 0,
      stepStrength: 0.12,
      cacheKey: 'anime-foliage',
    });
  };
  const bark = barkPBR();
  const rock = rockPBR();
  return {
    // Furrowed bark with crisp normal relief and a light warm tint over the painted brown map.
    bark: new THREE.MeshStandardMaterial({
      map: bark.map,
      normalMap: bark.normalMap,
      normalScale: new THREE.Vector2(0.9, 0.9),
      roughnessMap: bark.roughnessMap,
      roughness: 1.0,
      metalness: 0,
      color: '#dcc9b4',
      envMapIntensity: 0.26,
    }),
    needle: leaf(needleBranchTexture()),
    broad: leaf(leafClusterTexture()),
    sakura: leaf(sakuraClusterTexture()),
    frond: leaf(frondTexture()),
    grass: leaf(grassTuftTexture(), { alphaTest: 0.36 }),
    flower: leaf(flowerTexture(), { alphaTest: 0.36 }),
    // Low-poly LOD1/LOD2 canopies: fully matte so faceted crowns never flash a specular glint.
    solid: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0, envMapIntensity: 0.28 }),
    // Layered sedimentary rock detail; vertex tint is lifted slightly to offset the neutral albedo map.
    rock: new THREE.MeshStandardMaterial({
      vertexColors: true,
      flatShading: true,
      map: rock.map,
      normalMap: rock.normalMap,
      normalScale: new THREE.Vector2(1.1, 1.1),
      roughnessMap: rock.roughnessMap,
      roughness: 1.0,
      metalness: 0,
      color: new THREE.Color(1.24, 1.2, 1.14),
      envMapIntensity: 0.3,
    }),
  };
}

const LEAF_MAT = { pine: 'needle', fir: 'needle', oak: 'broad', sakura: 'sakura', poplar: 'broad', palm: 'frond', bush: 'broad', grass: 'grass', fern: 'broad', flower: 'flower' };

// ------------------------------------------------------------------ the system
export function createVegetation(colliders, extras = []) {
  const root = new THREE.Group();
  root.name = 'vegetation';
  // Foliage is drawn with alpha-tested cards; the AO G-buffer's opaque normal override
  // would see those cards as solid quads, so the whole scenery layer stays out of it.
  root.userData.noAO = true;
  const protos = buildProtos();
  const mats = buildMaterials();
  const X0 = WORLD.xMin - 8, Z0 = WORLD.zEnd - 8;
  const NX = Math.ceil((WORLD.xMax + 8 - X0) / CH), NZ = Math.ceil((WORLD.zStart + 8 - Z0) / CH);
  const chunks = new Map();
  const built = [];
  const pending = new Set(); // chunks currently queued or being generated
  let current = null;
  let queue = [];
  let lastCell = '';
  const frustum = new THREE.Frustum();
  const projView = new THREE.Matrix4();
  const stats = { chunks: 0, trees: 0, plants: 0, rocks: 0, buildMs: 0 };

  const extraBuckets = new Map();
  for (const e of extras) {
    const k = `${Math.floor((e.x - X0) / CH)},${Math.floor((e.z - Z0) / CH)}`;
    (extraBuckets.get(k) || extraBuckets.set(k, []).get(k)).push(e);
  }
  const oasis = STATIONS[STATIONS.length - 1];
  const stPads = STATIONS.map((st) => ({ st, c: Math.cos(st.heading), s: Math.sin(st.heading) }));

  function blockedByStation(x, z) {
    for (const { st, c, s } of stPads) {
      const dx = x - st.x, dz = z - st.z;
      if (Math.abs(dx) > 70 || Math.abs(dz) > 70) continue;
      const lx = dx * c - dz * s, lz = dx * s + dz * c;
      if (lx > -18 && lx < 42 && Math.abs(lz) < 36) return true;
    }
    return false;
  }

  // Generated in slices (a generator) so one chunk never costs a whole frame: the streamer
  // advances it a few milliseconds at a time.
  function* buildChunkGen(ix, iz) {
    const key = `${ix},${iz}`;
    const rand = mulberry32(Math.imul(ix + 7, 73856093) ^ Math.imul(iz + 13, 19349663));
    const x0 = X0 + ix * CH, z0 = Z0 + iz * CH;
    const per0 = {}, per12 = {};
    let minY = 1e9, maxY = -1e9;

    const push = (sp, x, y, z, ry, s, sx = 1, sy = 1, sz = 1, extra = {}) => {
      const def = SPECIES[sp];
      const tint = def.tint ? tintFor(def.tint, extra.a || 0, rand) : null;
      const it0 = { x, y, z, ry, sx: s * sx, sy: s * sy, sz: s * sz, color: tint, rx: extra.rx, rz: extra.rz };
      (per0[sp] ||= []).push(it0);
      if (def.group && !(def.group === 'bush' && false)) {
        const e = def.emu;
        (per12[def.group] ||= []).push({ ...it0, sx: it0.sx * e[0], sy: it0.sy * e[1], sz: it0.sz * e[0] });
      }
      if (y < minY) minY = y;
      if (y + 18 * s > maxY) maxY = y + 18 * s;
    };

    for (let gx = 0; gx < CH; gx += SPACING) {
      for (let gz = 0; gz < CH; gz += SPACING) {
        const x = x0 + gx + rand() * SPACING, z = z0 + gz + rand() * SPACING;
        if (x < WORLD.xMin + 2 || x > WORLD.xMax - 2 || z > WORLD.zStart - 2 || z < WORLD.zEnd + 2) { rand(); rand(); rand(); continue; }
        const r1 = rand(), r2 = rand(), r3 = rand();
        const hit = nearestRoad(x, z, 260);
        const d = hit ? hit.d : 999, hi = hit ? hit.i : -1; // null = no road within 260 m
        // Keep the whole cleared road corridor completely free of vegetation: trees,
        // bushes, rocks, grass and flowers all start beyond the level shelf (the
        // viewpoint pull-off widens it, so ask terrain.js for the exact width).
        const clearance = hit ? roadClearance(hit) : 13;
        if (d < clearance + 1.5) continue;
        const zone = zoneWeights(z);
        if (zone.city > 0.5 && d < 110) continue; // buildings live here
        if (blockedByStation(x, z)) continue;
        if (hi >= VIEWPOINT.i0 - 5 && hi <= VIEWPOINT.i1 + 5 && d < 20) continue;
        const y = terrainHeight(x, z);
        const a = aridity(z);
        const slope = Math.hypot(terrainHeight(x + 2, z) - y, terrainHeight(x, z + 2) - y) / 2;
        const fm = smoothstep(0.4, 0.62, fbm(x * 0.0065 + 3.1, z * 0.0065 - 1.7, 3));
        const tl = 1 - smoothstep(165, 250, y);
        const slopeOk = 1 - smoothstep(0.7, 1.15, slope);

        const dOasis = oasis ? Math.hypot(x - oasis.x, z - oasis.z) : 1e9;
        const oasisW = 1 - smoothstep(90, 190, dOasis);

        // ---- trees
        let pTree = 0.5 * (0.12 + 0.88 * fm) * zone.country
          + 0.72 * (0.18 + 0.82 * fm) * tl * zone.mountain
          + (0.34 * (1 - a) * (0.15 + 0.85 * fm) + 0.55 * oasisW) * zone.plains
          + 0.08 * zone.city;
        pTree *= slopeOk;
        if (d < clearance + 8) pTree = 0; // canopies stay well clear of the carriageway
        let placed = false;
        if (r1 < pTree) {
          let sp;
          const pick = r2;
          if (oasisW > 0.15 && r3 < oasisW * 0.8) sp = 'palm';
          else if (zone.mountain > 0.5) sp = pick < 0.40 ? 'pine' : pick < 0.84 ? 'fir' : pick < 0.92 ? 'sakura' : 'oak';
          else if (zone.plains > 0.5 && a > 0.55) sp = pick < 0.8 ? 'oak' : 'poplar';
          else sp = pick < 0.38 ? 'oak' : pick < 0.52 ? 'sakura' : pick < 0.64 ? 'poplar' : pick < 0.90 ? 'pine' : 'fir';
          const s = 0.78 + rand() * 0.55;
          const sx = 0.92 + rand() * 0.2, sy = 0.9 + rand() * 0.2;
          // lean trees a little on steep ground so they don't look planted by a ruler
          push(sp, x, y - 0.15, z, rand() * 6.283, s, sx, sy, sx, { a });
          placed = true;
          if (d < 90) colliders.addCircle(x, z, 0.38 * s * (sp === 'palm' ? 0.8 : 1));
          stats.trees++;
        } else if (r1 < pTree + 0.2 * (1 - a * 0.7) * (0.3 + 0.7 * fm) * tl * (1 - zone.city) && d > clearance + 2) {
          const s = 0.6 + rand() * 0.9;
          push('bush', x, y - 0.05, z, rand() * 6.283, s, 1, 0.8 + rand() * 0.5, 1, { a });
          stats.plants++;
        } else if (a > 0.25 && r1 > 0.72) {
          const s = 0.6 + rand() * 0.9;
          push('scrub', x, y, z, rand() * 6.283, s, 1, 0.6 + rand() * 0.6, 1, { a });
          stats.plants++;
        }

        // ---- grass tufts under and between
        if (!placed && d < 80 && tl > 0.05) {
          const pGrass = 0.8 * (1 - a * 0.6) * (1 - zone.city * 0.5) * (0.5 + 0.5 * (1 - fm * 0.4));
          if (r3 < pGrass) {
            for (let k = 0; k < 2; k++) {
              const gx2 = x + (rand() - 0.5) * SPACING, gz2 = z + (rand() - 0.5) * SPACING;
              const near = nearestRoad(gx2, gz2, 40);
              if (near && near.d < roadClearance(near) + 1.0) continue;
              const gy = terrainHeight(gx2, gz2);
              push('grass', gx2, gy, gz2, rand() * 6.283, 0.7 + rand() * 0.8, 1, 0.8 + rand() * 0.6, 1, { a });
            }
          }
        }

        // ---- forest floor: ferns, wild flowers, fallen logs and mossy rocks ----
        // Only between the trees (not on a trunk), never in the lake, never in town.
        if (!placed && d > clearance + 2 && d < 65 && tl > 0.05 && zone.city < 0.25 && a < 0.55
            && Math.hypot(x - LAKE_CX, z + 1295) > LAKE_R + 16) {
          const litter = (0.3 + 0.7 * fm) * zone.country + 0.85 * (0.2 + 0.8 * fm) * zone.mountain;
          if (rand() < 0.5 * litter) {
            const k = rand();
            const ry = rand() * 6.283;
            if (k < 0.44) push('fern', x, y, z, ry, 0.75 + rand() * 0.7, 1, 0.8 + rand() * 0.6, 1, { a });
            else if (k < 0.72) push('flower', x, y, z, ry, 0.75 + rand() * 0.6, 1, 0.8 + rand() * 0.5, 1, { a });
            else if (k < 0.88) push('log', x, y - 0.05, z, ry, 0.7 + rand() * 0.7, 1, 0.85 + rand() * 0.4, 1, {});
            else push('rockMoss', x, y - 0.1, z, ry, 1, 0.35 + rand() * 0.5, 0.28 + rand() * 0.32, 0.35 + rand() * 0.4, { rx: (rand() - 0.5) * 0.3, rz: (rand() - 0.5) * 0.3 });
            stats.plants++;
          }
        }

        // ---- rocks and boulders
        const pRock = 0.012 + 0.5 * smoothstep(0.55, 1.05, slope) + (y > 235 ? 0.12 : 0) + 0.05 * a;
        if (rand() < pRock && d > clearance + 5 && !placed) {
          const big = slope > 0.75 || rand() < 0.07 || y > 240;
          const base = big ? 1.6 + rand() * 3.8 : 0.3 + rand() * 0.9;
          const sp = rand() < 0.5 ? 'rockA' : 'rockB';
          const sxz = base * (0.8 + rand() * 0.6), sy = base * (0.6 + rand() * 0.6);
          push(sp, x, y - base * 0.2, z, rand() * 6.283, 1, sxz, sy, sxz * (0.8 + rand() * 0.4), { rx: (rand() - 0.5) * 0.35, rz: (rand() - 0.5) * 0.35 });
          stats.rocks++;
          if (d < 90 && base > 0.9) colliders.addCircle(x, z, 0.78 * sxz);
        }
      }
      yield; // one slice per 16-sample row: the streamer can stop at any row without a hitch
    }

    for (const e of extraBuckets.get(key) || []) {
      // Hand-placed town trees and bushes are welcome on pavements/parks, but never on
      // the carriageway itself.
      const eh = nearestRoad(e.x, e.z, 30);
      if (eh && eh.d < ROAD_HALF_WIDTH + 0.8) continue;
      const ey = terrainHeight(e.x, e.z);
      const sx = 0.92 + rand() * 0.2;
      push(e.species, e.x, ey - 0.1, e.z, rand() * 6.283, e.s, sx, 0.9 + rand() * 0.2, sx, { a: 0 });
    }

    // ---- turn the item lists into instanced meshes
    const chunk = { key, ix, iz, lods: [new THREE.Group(), new THREE.Group(), new THREE.Group()], lod: -1, box: new THREE.Box3() };
    chunk.box.min.set(x0, minY < 1e8 ? minY : 0, z0);
    chunk.box.max.set(x0 + CH, maxY > -1e8 ? maxY : 1, z0 + CH);

    for (const sp of Object.keys(per0)) {
      const items = per0[sp], proto = protos.lod0[sp];
      const lm = LEAF_MAT[sp];
      const small = sp === 'log' || sp === 'rockMoss';
      if (proto.trunk) {
        const m = makeInstanced(proto.trunk, mats.bark, items, { shadow: VEG_SHADOWS });
        m.userData.wantShadow = true;
        chunk.lods[0].add(m);
      }
      if (proto.leaf) {
        const want = !small && sp !== 'grass' && sp !== 'bush';
        const m = makeInstanced(proto.leaf, mats[lm], items, { shadow: VEG_SHADOWS && want });
        m.userData.wantShadow = want;
        chunk.lods[0].add(m);
      }
      if (proto.solid) {
        const m = makeInstanced(proto.solid, sp.startsWith('rock') ? mats.rock : mats.solid, items, { shadow: VEG_SHADOWS && !small });
        m.userData.wantShadow = !small;
        chunk.lods[0].add(m);
      }
    }
    for (const g of Object.keys(per12)) {
      const items = per12[g];
      const m1 = makeInstanced(protos.lod1[g], g === 'rock' ? mats.rock : mats.solid, items, { shadow: false });
      chunk.lods[1].add(m1);
      if (protos.lod2[g]) {
        const m2 = new THREE.InstancedMesh(protos.lod2[g], g === 'rock' ? mats.rock : mats.solid, items.length);
        m2.instanceMatrix = m1.instanceMatrix;
        if (m1.instanceColor) m2.instanceColor = m1.instanceColor;
        m2.count = items.length;
        m2.frustumCulled = false;
        m2.castShadow = false;
        chunk.lods[2].add(m2);
      }
    }
    for (const l of chunk.lods) { l.visible = false; root.add(l); }
    chunks.set(key, chunk);
    built.push(chunk);
    stats.chunks++;
    pending.delete(key);
    return chunk;
  }

  /** Drop a far-away chunk from the scene and free its per-instance GPU buffers. */
  function unloadChunk(ch) {
    const seen = new Set();
    for (const l of ch.lods) {
      for (const m of l.children) {
        if (m.isInstancedMesh) {
          // LOD1 and LOD2 can share one instanceMatrix attribute; only dispose it once.
          const attr = m.instanceMatrix;
          if (attr && seen.has(attr)) {
            // still detach the mesh, just don't dispose the shared buffer twice
            if (m.parent) m.parent.remove(m);
            continue;
          }
          if (attr) seen.add(attr);
          m.dispose();
        }
        l.remove(m);
      }
      l.visible = false;
      root.remove(l);
    }
    chunks.delete(ch.key);
    ch.lods.length = 0;
    ch.lod = -1;
  }

  function applyShadowSetting() {
    for (const ch of built) {
      for (const l of ch.lods) {
        for (const m of l.children) {
          if (m.userData.wantShadow !== undefined) m.castShadow = VEG_SHADOWS && m.userData.wantShadow;
        }
      }
    }
  }

  /** Apply a graphics profile (src/core/graphics.js) to streaming distances, shadows and memory use. */
  function setQuality(profile) {
    if (!profile) return;
    LOD0_DIST = profile.vegLod0;
    LOD1_DIST = profile.vegLod1;
    LOD2_DIST = profile.vegLod2;
    BUILD_DIST = LOD2_DIST + 40;
    UNLOAD_DIST = Math.max(profile.vegUnload || BUILD_DIST + 180, BUILD_DIST + 160);
    VEG_SHADOWS = profile.vegShadows !== false;
    applyShadowSetting();
    lastCell = ''; // force a re-plan with the new radii
    queue = [];
  }

  function buildChunk(ix, iz) {
    const g = buildChunkGen(ix, iz);
    let r;
    do { r = g.next(); } while (!r.done);
    return r.value;
  }

  function planQueue(px, pz) {
    const cx = Math.floor((px - X0) / CH), cz = Math.floor((pz - Z0) / CH);
    const span = Math.ceil(BUILD_DIST / CH);
    const list = [];
    for (let ix = Math.max(0, cx - span); ix <= Math.min(NX - 1, cx + span); ix++) {
      for (let iz = Math.max(0, cz - span); iz <= Math.min(NZ - 1, cz + span); iz++) {
        if (chunks.has(`${ix},${iz}`) || pending.has(`${ix},${iz}`)) continue;
        const bx = X0 + ix * CH + CH / 2, bz = Z0 + iz * CH + CH / 2;
        const dd = Math.hypot(bx - px, bz - pz) - CH * 0.7;
        if (dd > BUILD_DIST) continue;
        list.push([dd, ix, iz]);
      }
    }
    list.sort((p, q) => q[0] - p[0]); // pop() takes the nearest
    queue = list;
  }

  return {
    root,
    stats,
    setQuality,
    /**
     * Build chunks whose centre is within `radius` of a point immediately (used before the
     * first frame / behind the fade). Keep the radius small: everything else streams in.
     */
    prime(px, pz, radius = 90) {
      const span = Math.ceil(radius / CH) + 1;
      const cx = Math.floor((px - X0) / CH), cz = Math.floor((pz - Z0) / CH);
      const r2 = radius * radius;
      for (let ix = Math.max(0, cx - span); ix <= Math.min(NX - 1, cx + span); ix++) {
        for (let iz = Math.max(0, cz - span); iz <= Math.min(NZ - 1, cz + span); iz++) {
          const bx = X0 + ix * CH + CH / 2, bz = Z0 + iz * CH + CH / 2;
          if ((bx - px) * (bx - px) + (bz - pz) * (bz - pz) > r2) continue;
          if (!chunks.has(`${ix},${iz}`) && !pending.has(`${ix},${iz}`)) buildChunk(ix, iz);
        }
      }
      lastCell = '';
    },
    /** Per frame: stream in nearby chunks (time boxed) and choose each chunk's LOD. */
    update(camera, budgetMs = 3) {
      const p = camera.position;
      const cell = `${Math.floor(p.x / 48)},${Math.floor(p.z / 48)}`;
      if (cell !== lastCell) { lastCell = cell; planQueue(p.x, p.z); }
      const t0 = performance.now();
      while (performance.now() - t0 < budgetMs) {
        if (!current) {
          while (queue.length) {
            const [, ix, iz] = queue.pop();
            const k = `${ix},${iz}`;
            if (chunks.has(k)) continue;
            pending.add(k);
            current = buildChunkGen(ix, iz);
            break;
          }
          if (!current) break;
        }
        if (current.next().done) current = null;
      }
      stats.buildMs += performance.now() - t0;
      camera.updateMatrixWorld();
      projView.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      frustum.setFromProjectionMatrix(projView);
      // sweep backwards so unloading a chunk can splice built safely
      for (let bi = built.length - 1; bi >= 0; bi--) {
        const ch = built[bi];
        const d = ch.box.distanceToPoint(p);
        if (d > UNLOAD_DIST) {
          unloadChunk(ch);
          built[bi] = built[built.length - 1];
          built.pop();
          stats.unloaded = (stats.unloaded || 0) + 1;
          continue;
        }
        let lod = d < LOD0_DIST ? 0 : d < LOD1_DIST ? 1 : d < LOD2_DIST ? 2 : -1;
        if (lod >= 0 && d > 25 && !frustum.intersectsBox(ch.box)) lod = -1;
        if (lod !== ch.lod) {
          for (let k = 0; k < 3; k++) ch.lods[k].visible = k === lod;
          ch.lod = lod;
        }
      }
    },
    /** Build every chunk (tests / benchmarking). */
    buildAll() {
      for (let ix = 0; ix < NX; ix++) for (let iz = 0; iz < NZ; iz++) if (!chunks.has(`${ix},${iz}`) && !pending.has(`${ix},${iz}`)) buildChunk(ix, iz);
    },
  };
}

