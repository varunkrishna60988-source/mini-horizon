import * as THREE from 'three';
import {
  ROUTE_X, ROUTE_Z, ROUTE_H, ROUTE_CURV, ROUTE_COUNT, DS, BRIDGE_RUNS,
  pointAtS, isBridgeZone,
} from '../game/route.js';
import { ROAD_Y, STATIONS, terrainHeight, roadYAt, WORLD } from '../game/terrain.js';
import {
  VIEWPOINT, isCity, isMountainRoad, nearStation, CITY_END_Z, CROSS_STREETS, nearCrossing,
} from '../game/layout.js';
import { asphaltPBR, concretePBR, radialGlowTexture, lampPoolTexture, capAnisotropy } from './textures.js';
import { applyAnimeShading } from './animeToon.js';
import { mergeColoured, makeInstanced, signMesh, mulberry32 } from './utils.js';

const ASPHALT_DY = 0.035;
const PAVE_H = 0.12;

// ------------------------------------------------------------------ geometry helpers
function strip(i0, i1, cols, uvFn, flat = false) {
  const pos = [], uvs = [], idx = [];
  const n = cols.length;
  let rows = 0;
  for (let i = Math.max(0, i0); i <= Math.min(ROUTE_COUNT - 1, i1); i++) {
    const h = ROUTE_H[i], rx = Math.cos(h), rz = -Math.sin(h);
    for (const c of cols) {
      pos.push(ROUTE_X[i] + rx * c.lat, ROAD_Y[i] + c.dy, ROUTE_Z[i] + rz * c.lat);
      const [u, v] = uvFn(c.lat, i * DS);
      uvs.push(u, v);
    }
    if (rows > 0) {
      const a = (rows - 1) * n, b = rows * n;
      for (let k = 0; k < n - 1; k++) idx.push(a + k, a + k + 1, b + k, a + k + 1, b + k + 1, b + k);
    }
    rows++;
  }
  let g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(idx);
  if (flat) g = g.toNonIndexed();
  g.computeVertexNormals();
  return g;
}

const asphaltUV = (lat, s) => [(lat + 5) / 10, s / 8];

function boxPart(w, h, d, color, x, y, z, ry = 0, rx = 0) {
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, 0, 'YXZ')),
    new THREE.Vector3(1, 1, 1)
  );
  return { geo: new THREE.BoxGeometry(w, h, d), color, matrix: m };
}

function frameAt(i, lateral = 0) {
  const h = ROUTE_H[i];
  return { x: ROUTE_X[i] + Math.cos(h) * lateral, z: ROUTE_Z[i] - Math.sin(h) * lateral, y: ROAD_Y[i], h };
}
function segPitch(i) {
  const j = Math.min(ROUTE_COUNT - 1, i + 1);
  return Math.atan2(ROAD_Y[j] - ROAD_Y[i], DS);
}
function segMid(i, lateral = 0) {
  const j = Math.min(ROUTE_COUNT - 1, i + 1);
  const a = frameAt(i, lateral), b = frameAt(j, lateral);
  let dh = ROUTE_H[j] - ROUTE_H[i];
  dh = Math.atan2(Math.sin(dh), Math.cos(dh));
  return { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2, y: (a.y + b.y) / 2, h: ROUTE_H[i] + dh / 2 };
}

// ------------------------------------------------------------------ small textures
function chevronTexture() {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 192;
  const g = c.getContext('2d');
  g.fillStyle = '#f2c230'; g.fillRect(0, 0, 256, 192);
  g.strokeStyle = '#1c1c1c'; g.lineWidth = 10; g.strokeRect(5, 5, 246, 182);
  g.lineWidth = 26; g.lineCap = 'butt'; g.lineJoin = 'miter';
  g.beginPath(); g.moveTo(70, 30); g.lineTo(150, 96); g.lineTo(70, 162); g.stroke();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; capAnisotropy(t, 8);
  return t;
}
function speedTexture(n) {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.beginPath(); g.arc(128, 128, 120, 0, 7); g.fill();
  g.strokeStyle = '#c4272d'; g.lineWidth = 22; g.beginPath(); g.arc(128, 128, 108, 0, 7); g.stroke();
  g.fillStyle = '#1b1b1b'; g.font = '700 120px "Helvetica Neue",Arial,sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(String(n), 128, 136);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; capAnisotropy(t, 8);
  return t;
}
function warningTexture(kind) {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d');
  const tri = (inset, color) => { g.fillStyle = color; g.beginPath(); g.moveTo(128, inset); g.lineTo(256 - inset, 236 - inset * 0.4); g.lineTo(inset, 236 - inset * 0.4); g.closePath(); g.fill(); };
  tri(8, '#c4272d'); tri(34, '#ffffff');
  g.strokeStyle = '#1b1b1b'; g.lineWidth = 16; g.lineCap = 'round'; g.lineJoin = 'round';
  g.beginPath();
  if (kind === 'bend') {
    // sweeping S-bend arrow
    g.moveTo(104, 206); g.lineTo(104, 150); g.quadraticCurveTo(104, 116, 132, 112);
    g.quadraticCurveTo(160, 108, 156, 82);
    g.moveTo(138, 96); g.lineTo(156, 76); g.lineTo(174, 98);
  } else if (kind === 'hairpin') { g.moveTo(104, 205); g.lineTo(104, 110); g.quadraticCurveTo(104, 78, 128, 78); g.quadraticCurveTo(152, 78, 152, 110); g.lineTo(152, 150); }
  else { g.moveTo(128, 88); g.lineTo(128, 150); g.moveTo(128, 182); g.lineTo(128, 186); } // exclamation mark
  g.stroke();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; capAnisotropy(t, 8);
  return t;
}

/** Zebra crossing paint: longitudinal bars across the carriageway on a transparent backing. */
function zebraTexture() {
  const W = 1024, H = 256;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d');
  const rnd = mulberry32(9191);
  const n = 12, span = W / n;
  for (let k = 0; k < n; k++) {
    const x = k * span + span * 0.24, w = span * 0.52;
    const y0 = 6 + rnd() * 4, y1 = H - 6 - rnd() * 4;
    g.fillStyle = `rgba(240,238,230,${0.86 + rnd() * 0.1})`;
    g.fillRect(x, y0, w, y1 - y0);
    // worn tyre-polished patches
    for (let q = 0; q < 8; q++) {
      g.fillStyle = `rgba(120,122,126,${0.10 + rnd() * 0.12})`;
      g.fillRect(x + rnd() * w * 0.8, y0 + rnd() * (y1 - y0), 3 + rnd() * 9, 4 + rnd() * 16);
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; capAnisotropy(t, 16); t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

/** Painted straight-ahead lane arrow. */
function laneArrowTexture() {
  const W = 256, H = 512;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d');
  g.clearRect(0, 0, W, H);
  g.fillStyle = 'rgba(240,238,230,0.9)';
  g.beginPath();
  g.moveTo(W * 0.5, 22);
  g.lineTo(W * 0.88, H * 0.42);
  g.lineTo(W * 0.64, H * 0.42);
  g.lineTo(W * 0.64, H * 0.96);
  g.lineTo(W * 0.36, H * 0.96);
  g.lineTo(W * 0.36, H * 0.42);
  g.lineTo(W * 0.12, H * 0.42);
  g.closePath();
  g.fill();
  const rnd = mulberry32(515);
  for (let k = 0; k < 50; k++) {
    g.fillStyle = `rgba(100,102,106,${0.12 + rnd() * 0.18})`;
    g.fillRect(rnd() * W, rnd() * H, 2 + rnd() * 7, 3 + rnd() * 10);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; capAnisotropy(t, 16);
  return t;
}

/** Create the whole road network. Registers colliders for rails, parapets, posts. */
export function createRoad(colliders) {
  const root = new THREE.Group();
  root.name = 'road';
  const last = ROUTE_COUNT - 1;
  // streetlight materials / handles driven by setNight and setWetness
  let lampHeadMat = null; // frosted lens -> HDR emitter after dark
  let lampPoolMat = null; // additive ground light pool (road + pavement)
  let lampHaloMat = null; // soft additive glow sprites around each luminaire
  let lampHalo = null;
  let lampCount = 0;
  let wetness = 0;
  let lampNight = 0;
  // Distance-limited streetlights: only lamps within lampRange of the camera are submitted
  // (all 62 stay placed in the world; far ones are simply outside the instance draw window).
  let lampCull = null;
  let lampRange = 320;
  let lampKey = '';

  // ---------------------------------------------------------------- asphalt
  const mkAsphalt = (style) => {
    const pbr = asphaltPBR(style);
    return new THREE.MeshStandardMaterial({
      map: pbr.map,
      normalMap: pbr.normalMap,
      normalScale: new THREE.Vector2(0.46, 0.46),
      roughnessMap: pbr.roughnessMap,
      roughness: 1.0,
      metalness: 0.0,
      envMapIntensity: 0.34, // subtle sky sheen without tinting grey asphalt navy-blue
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
  };
  const matWhite = mkAsphalt('white');
  const matYellow = mkAsphalt('yellow');
  // materials that turn glossy when it rains
  const wetMats = [matWhite, matYellow];
  const dryRough = wetMats.map((m) => m.roughness);
  const dryColor = wetMats.map((m) => m.color.clone());
  const dryEnv = wetMats.map((m) => m.envMapIntensity);
  const dryNS = wetMats.map((m) => (m.normalScale ? m.normalScale.x : 0));
  const cols = [-5, 5].map((lat) => ({ lat, dy: ASPHALT_DY }));
  const zStyle = (i) => (ROUTE_Z[i] <= -1780 && ROUTE_Z[i] >= -3330 ? 'y' : 'w');
  let runStart = 0;
  for (let i = 1; i <= last + 1; i++) {
    if (i === last + 1 || zStyle(i) !== zStyle(runStart)) {
      const m = new THREE.Mesh(strip(runStart, Math.min(last, i), cols, asphaltUV), zStyle(runStart) === 'y' ? matYellow : matWhite);
      m.receiveShadow = true;
      root.add(m);
      runStart = i;
    }
  }

  // ---------------------------------------------------------------- crosswalk paint, stop lines, arrows & manholes
  const roadAtS = (s, lat = 0) => {
    const f = Math.max(0, Math.min(last - 0.0001, s / DS));
    const i = Math.floor(f), t = f - i, j = Math.min(last, i + 1);
    const p = pointAtS(s, lat);
    return { x: p.x, y: ROAD_Y[i] + (ROAD_Y[j] - ROAD_Y[i]) * t, z: p.z, h: p.heading };
  };
  {
    const zebraMat = new THREE.MeshStandardMaterial({
      map: zebraTexture(), transparent: true, roughness: 0.58, metalness: 0.0, envMapIntensity: 0.4,
      polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6, depthWrite: false, side: THREE.DoubleSide,
    });
    const arrowMat = new THREE.MeshStandardMaterial({
      map: laneArrowTexture(), transparent: true, roughness: 0.58, metalness: 0.0, envMapIntensity: 0.4,
      polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6, depthWrite: false, side: THREE.DoubleSide,
    });
    const lineMat = new THREE.MeshStandardMaterial({
      color: '#eae7dd', roughness: 0.6, metalness: 0.0, envMapIntensity: 0.4,
      polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6, depthWrite: false,
    });
    const zebraGeo = new THREE.PlaneGeometry(9.5, 4.3); zebraGeo.rotateX(-Math.PI / 2);
    const arrowGeo = new THREE.PlaneGeometry(1.5, 3.4); arrowGeo.rotateX(-Math.PI / 2);
    const lineGeo = new THREE.PlaneGeometry(1, 1); lineGeo.rotateX(-Math.PI / 2);
    // merge many transformed copies of one paint geometry into a single mesh
    const mergePaint = (geo, placements) => {
      const pos = [], nor = [], uv = [], idx = [];
      let base = 0;
      const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), sc = new THREE.Vector3();
      for (const pl of placements) {
        const g = geo.clone();
        q.setFromEuler(e.set(0, pl.ry || 0, 0));
        sc.set(pl.sx ?? 1, 1, pl.sz ?? 1);
        m.compose(v.set(pl.x, pl.y, pl.z), q, sc);
        g.applyMatrix4(m);
        const p = g.attributes.position.array, n = g.attributes.normal.array, u = g.attributes.uv.array;
        for (let i = 0; i < p.length; i++) { pos.push(p[i]); nor.push(n[i]); }
        for (let i = 0; i < u.length; i++) uv.push(u[i]);
        const gi = g.index.array;
        for (let i = 0; i < gi.length; i++) idx.push(base + gi[i]);
        base += g.attributes.position.count;
        g.dispose();
      }
      const out = new THREE.BufferGeometry();
      out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
      out.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      out.setIndex(idx);
      return out;
    };
    const zebraPl = [], linePl = [], arrowPl = [];
    for (const c of CROSS_STREETS) {
      const p = roadAtS(c.s, 0);
      zebraPl.push({ x: p.x, y: p.y + ASPHALT_DY + 0.014, z: p.z, ry: p.h });
      // stop lines on the approach lanes (left-hand traffic: forward lane is lateral -, oncoming lane +)
      for (const [ds, lat] of [[-4.3, -2.42], [4.3, 2.42]]) {
        const q = roadAtS(c.s + ds, lat);
        linePl.push({ x: q.x, y: q.y + ASPHALT_DY + 0.013, z: q.z, ry: q.h, sx: 4.25, sz: 0.46 });
      }
      // straight-ahead lane arrows on both approaches
      for (const [ds, lat, rot] of [[-16, -1.85, 0], [-36, -1.85, 0], [16, 1.85, Math.PI], [36, 1.85, Math.PI]]) {
        const q = roadAtS(c.s + ds, lat);
        arrowPl.push({ x: q.x, y: q.y + ASPHALT_DY + 0.012, z: q.z, ry: q.h + rot });
      }
    }
    for (const [geo, mat, pl] of [[zebraGeo, zebraMat, zebraPl], [lineGeo, lineMat, linePl], [arrowGeo, arrowMat, arrowPl]]) {
      if (!pl.length) continue;
      const m = new THREE.Mesh(mergePaint(geo, pl), mat);
      m.userData.noAO = true;
      root.add(m);
    }
    // cast-iron manhole covers scattered along the lanes
    const rndM = mulberry32(6262);
    const mhItems = [];
    for (let k = 0; k < 90; k++) {
      const i = 8 + Math.floor(rndM() * (ROUTE_COUNT - 16));
      if (isBridgeZone(i)) continue;
      const p = frameAt(i, (rndM() < 0.5 ? -1 : 1) * (0.5 + rndM() * 2.8));
      mhItems.push({ x: p.x, y: p.y + ASPHALT_DY + 0.011, z: p.z, ry: rndM() * 6.28 });
    }
    const mhGeo = new THREE.CircleGeometry(0.42, 18); mhGeo.rotateX(-Math.PI / 2);
    const mhMat = new THREE.MeshStandardMaterial({ color: '#3d4145', roughness: 0.48, metalness: 0.62, envMapIntensity: 0.65 });
    const mh = makeInstanced(mhGeo, mhMat, mhItems, { shadow: false, receive: true });
    mh.userData.noAO = true;
    root.add(mh);
  }

  // plain asphalt for pull-offs and aprons (no lane paint)
  const padMat = new THREE.MeshStandardMaterial({ color: '#6b6f75', roughness: 0.92, envMapIntensity: 0.25, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  wetMats.push(padMat);
  dryRough.push(padMat.roughness);
  dryColor.push(padMat.color.clone());
  const concrete = concretePBR();
  const paveMat = new THREE.MeshStandardMaterial({
    map: concrete.map,
    normalMap: concrete.normalMap,
    normalScale: new THREE.Vector2(0.6, 0.6),
    roughnessMap: concrete.roughnessMap,
    roughness: 1.0,
    envMapIntensity: 0.4,
    color: '#e5dfd3',
  });

  // ---------------------------------------------------------------- pavements, curbs, tactile strips & storm drains (city)
  // The main street has no junctions any more, so both pavements run unbroken through
  // town. The only break is the forecourt entrance of the city petrol station (right).
  {
    const cityLast = ROUTE_Z.findIndex((z) => z <= CITY_END_Z);
    const geos = [];
    const curbParts = [];
    const tenjiItems = [];
    const drainItems = [];

    for (const side of [1, -1]) {
      let a = 4;
      for (let i = 4; i <= cityLast; i++) {
        const gap = nearStation(i, 30) && side > 0;
        if (gap || i === cityLast) {
          if (i - 1 > a) {
            const cs = side > 0
              ? [{ lat: 5.05, dy: 0.0 }, { lat: 5.05, dy: PAVE_H }, { lat: 9.6, dy: PAVE_H }]
              : [{ lat: -9.6, dy: PAVE_H }, { lat: -5.05, dy: PAVE_H }, { lat: -5.05, dy: 0.0 }];
            geos.push(strip(a, i - 1, cs, (lat, s) => [lat / 4, s / 4], true));
            for (let j = a; j < i - 1; j++) {
              const mid = segMid(j, side * 5.08);
              const pitch = segPitch(j);
              // Alternating sandstone curb block stones (trimmed DS - 0.02 so zero z-fighting between blocks)
              curbParts.push(boxPart(0.24, PAVE_H + 0.04, DS - 0.02, j % 2 ? '#d2ccc0' : '#c5bfb2', mid.x, mid.y + PAVE_H * 0.5 + 0.008, mid.z, mid.h, pitch));
              // Japanese yellow tactile paving strip (non-overlapping DS - 0.01)
              const tPos = segMid(j, side * 5.85);
              tenjiItems.push({ x: tPos.x, y: tPos.y + PAVE_H + 0.016, z: tPos.z, ry: tPos.h, rx: pitch, sz: DS - 0.01 });
              // Cast-iron storm drainage grates every ~18m along the road gutter
              if (j % 5 === 0) {
                const dPos = frameAt(j, side * 4.78);
                drainItems.push({ x: dPos.x, y: dPos.y + ASPHALT_DY + 0.014, z: dPos.z, ry: dPos.h });
              }
            }
          }
          a = i + 1;
        }
      }
    }
    for (const g of geos) {
      const m = new THREE.Mesh(g, paveMat);
      m.receiveShadow = true;
      root.add(m);
    }
    if (curbParts.length) {
      const cm = new THREE.Mesh(mergeColoured(curbParts), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, envMapIntensity: 0.25 }));
      cm.receiveShadow = true;
      cm.castShadow = true;
      root.add(cm);
    }
    if (tenjiItems.length) {
      const tg = new THREE.BoxGeometry(0.32, 0.016, 1);
      const tm = new THREE.MeshStandardMaterial({ color: '#dec05a', roughness: 0.82, envMapIntensity: 0.2 });
      const ti = makeInstanced(tg, tm, tenjiItems, { shadow: false, receive: true });
      root.add(ti);
    }
    if (drainItems.length) {
      const dg = mergeColoured([
        { geo: new THREE.BoxGeometry(0.42, 0.016, 0.72), color: '#454a50', matrix: new THREE.Matrix4() },
        { geo: new THREE.BoxGeometry(0.04, 0.022, 0.62), color: '#2b2e33', matrix: new THREE.Matrix4().makeTranslation(-0.11, 0, 0) },
        { geo: new THREE.BoxGeometry(0.04, 0.022, 0.62), color: '#2b2e33', matrix: new THREE.Matrix4().makeTranslation(0.0, 0, 0) },
        { geo: new THREE.BoxGeometry(0.04, 0.022, 0.62), color: '#2b2e33', matrix: new THREE.Matrix4().makeTranslation(0.11, 0, 0) },
      ]);
      const di = makeInstanced(dg, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.5, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }), drainItems, { shadow: false, receive: true });
      root.add(di);
    }
  }

  // ---------------------------------------------------------------- guard rails
  // One unbroken guard rail line runs along both edges of the carriageway everywhere
  // outside town: through the countryside, the mountain pass, the plains and the two
  // sweeping turns. It hands over to the bridge parapets at each deck and opens only
  // for the scenic pull-off and the forecourt entrances on the right.
  {
    const metal = new THREE.MeshStandardMaterial({ color: '#bcc2c7', metalness: 0.72, roughness: 0.34, envMapIntensity: 0.95 });
    const postGeo = new THREE.BoxGeometry(0.12, 1, 0.12); postGeo.translate(0, 0.5, 0);
    const railGeo = new THREE.BoxGeometry(0.06, 0.3, 1); railGeo.translate(0, 0.62, 0);
    const posts = [], rails = [];
    const vp = VIEWPOINT;
    for (let i = 2; i < last - 1; i++) {
      if (isCity(i)) continue; // town kerbs and pavements are the boundary there
      if (isBridgeZone(i)) continue; // bridge parapets take over on the spans
      for (const side of [1, -1]) {
        if (side === vp.side && i >= vp.i0 - 6 && i <= vp.i1 + 6) continue; // open pull-off
        if (side > 0 && nearStation(i, 42)) continue; // forecourt entrance (right-hand side only)
        const lat = side * 5.7;
        const p = frameAt(i, lat);
        const mid = segMid(i, lat);
        posts.push({ x: p.x, y: p.y, z: p.z, ry: p.h });
        rails.push({ x: mid.x, y: mid.y, z: mid.z, ry: mid.h, rx: segPitch(i), sz: DS + 0.06 });
        colliders.addBox(mid.x, mid.z, 0.16, DS / 2 + 0.05, mid.h);
      }
    }
    if (posts.length) {
      root.add(makeInstanced(postGeo, metal, posts, { shadow: true }));
      root.add(makeInstanced(railGeo, metal, rails, { shadow: true }));
    }
  }

  // ---------------------------------------------------------------- bridges
  // The ring crosses the gorge twice: once on the outbound leg, once on the return leg.
  if (BRIDGE_RUNS.length) {
    const parts = [];
    const deckC = '#aeaba3', girderC = '#8f8d87', barrierC = '#c3c0b8', steelC = '#7d848a';
    for (const run of BRIDGE_RUNS) {
      const i0 = run.i0, i1 = run.i1;
      for (let i = i0 - 1; i <= i1; i++) {
        const m = segMid(i), pitch = segPitch(i);
        parts.push(boxPart(11.7, 0.9, DS + 0.06, deckC, m.x, m.y - 0.47, m.z, m.h, pitch));
        for (const side of [1, -1]) {
          const g = segMid(i, side * 3.1);
          parts.push(boxPart(0.9, 1.0, DS + 0.06, girderC, g.x, g.y - 1.35, g.z, g.h, pitch));
          const b = segMid(i, side * 5.45);
          parts.push(boxPart(0.5, 0.95, DS + 0.06, barrierC, b.x, b.y + 0.43, b.z, b.h, pitch));
          parts.push(boxPart(0.08, 0.08, DS + 0.06, steelC, b.x, b.y + 1.28, b.z, b.h, pitch));
          const post = frameAt(i, side * 5.45);
          parts.push(boxPart(0.1, 0.8, 0.1, steelC, post.x, post.y + 0.9, post.z, post.h));
          colliders.addBox(b.x, b.z, 0.3, DS / 2 + 0.05, b.h);
        }
        if ((i - i0) % 4 === 0) { // cross diaphragms between the girders
          const c = frameAt(i);
          parts.push(boxPart(6.2, 0.35, 0.4, girderC, c.x, c.y - 1.55, c.z, c.h));
        }
      }
      // piers and abutments down to the valley floor
      const span = i1 - i0;
      for (const f of [0.28, 0.5, 0.72]) {
        const i = Math.round(i0 + span * f);
        const c = frameAt(i);
        const topY = c.y - 1.9;
        parts.push(boxPart(9.2, 1.0, 2.6, deckC, c.x, topY - 0.5, c.z, c.h));
        for (const side of [-1, 1]) {
          const cx = c.x + Math.cos(c.h) * side * 3.0, cz = c.z - Math.sin(c.h) * side * 3.0;
          const ground = terrainHeight(cx, cz) - 1.5;
          const hgt = topY - 1.0 - ground;
          if (hgt > 1.2) {
            const geo = new THREE.CylinderGeometry(0.85, 1.15, hgt, 14);
            geo.translate(0, hgt / 2, 0);
            parts.push({ geo, color: deckC, matrix: new THREE.Matrix4().makeTranslation(cx, ground, cz) });
            const foot = boxPart(3.4, 1.2, 3.4, girderC, cx, ground + 0.4, cz, c.h);
            parts.push(foot);
          }
        }
      }
      for (const i of [i0 - 1, i1]) {
        const c = frameAt(i);
        const ground = terrainHeight(c.x, c.z) - 1;
        const hgt = c.y - 1.5 - ground;
        if (hgt > 0.5) parts.push(boxPart(11.2, hgt, 3.0, girderC, c.x, ground + hgt / 2, c.z, c.h));
      }
    }
    const mesh = new THREE.Mesh(
      mergeColoured(parts),
      applyAnimeShading(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0.02 }), {
        shadowLift: 0.16,
        rimStrength: 0.08,
        stepStrength: 0.36,
        cacheKey: 'anime-bridge',
      })
    );
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    root.add(mesh);
  }

  // ---------------------------------------------------------------- scenic viewpoint
  {
    const v = VIEWPOINT;
    const pad = new THREE.Mesh(strip(v.i0 - 2, v.i1 + 2, [{ lat: 4.9, dy: 0.04 }, { lat: 15.4, dy: 0.04 }], (lat, s) => [lat, s]), padMat);
    pad.receiveShadow = true;
    root.add(pad);
    const stone = '#9a948a';
    const parts = [];
    for (let i = v.i0 - 1; i <= v.i1 + 1; i++) {
      const m = segMid(i, 15.9);
      parts.push(boxPart(0.7, 0.95, DS + 0.04, stone, m.x, m.y + 0.45, m.z, m.h, segPitch(i)));
      colliders.addBox(m.x, m.z, 0.4, DS / 2 + 0.05, m.h);
    }
    const c = frameAt(v.centre);
    for (const off of [-8, 8]) { // two benches facing the view
      const p = pointAtS(v.centre * DS + off, 14.2);
      const y = roadYAt(Math.floor((v.centre * DS + off) / DS), 0);
      parts.push(boxPart(2.0, 0.08, 0.5, '#8a6a46', p.x, y + 0.5, p.z, p.heading));
      const back = pointAtS(v.centre * DS + off, 14.55);
      parts.push(boxPart(2.0, 0.45, 0.06, '#8a6a46', back.x, y + 0.82, back.z, back.heading));
      for (const dx of [-0.8, 0.8]) {
        const leg = pointAtS(v.centre * DS + off + dx, 14.2);
        parts.push(boxPart(0.08, 0.5, 0.45, '#3b3f44', leg.x, y + 0.25, leg.z, leg.heading));
      }
      colliders.addBox(p.x, p.z, 0.5, 1.1, p.heading);
    }
    const mesh = new THREE.Mesh(mergeColoured(parts), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }));
    mesh.castShadow = true; mesh.receiveShadow = true;
    root.add(mesh);
    void c;
  }

  // ---------------------------------------------------------------- street lights (swan-neck LED lamps) + props
  // Realistic 3D streetlights line BOTH pavements of the whole city road, staggered so the
  // carriageway stays continuously lit: fluted cast-iron plinth with an access hatch, tapered
  // steel shaft with collar rings, curved swan-neck arm with an ornamental scroll brace, and
  // a finned cobra-head LED luminaire. Every part is instanced (body, lens, ground pool, wet
  // mirror, halo sprites, light shafts = 6 draw calls for the whole street). The lamps switch
  // ON automatically at dusk and OFF at dawn: setNight() fades the frosted lens into an HDR
  // emitter, raises the warm pool of light on road and pavement, the soft halo, the faint
  // volumetric shaft (stronger in rain) and the reflection on wet tarmac - all continuous.
  {
    const LAMP_LAT = 5.75; // pole lateral offset: just inside the kerb on the pavement
    const ARM = 3.03;      // luminaire centre, out over the kerb-side lane
    const LENS_Y = 7.585;  // lens height above the pavement

    // ---- geometry: plinth, shaft, access hatch, swan-neck arm, scroll brace, cobra-head
    const P = (geo, color, x, y, z) => ({ geo, color, matrix: new THREE.Matrix4().makeTranslation(x, y, z) });
    const armCurve = new THREE.CubicBezierCurve3(
      new THREE.Vector3(0, 6.70, 0), new THREE.Vector3(0.0, 7.86, 0),
      new THREE.Vector3(1.30, 7.84, 0), new THREE.Vector3(2.56, 7.675, 0)
    );
    const braceCurve = new THREE.CubicBezierCurve3(
      new THREE.Vector3(0.085, 5.45, 0), new THREE.Vector3(0.92, 5.55, 0),
      new THREE.Vector3(1.02, 6.95, 0), new THREE.Vector3(0.84, 7.69, 0)
    );
    const lampParts = [
      // fluted plinth, tapered pedestal and collar rings
      P(new THREE.CylinderGeometry(0.30, 0.34, 0.09, 12), '#242a2f', 0, 0.045, 0),
      P(new THREE.CylinderGeometry(0.20, 0.29, 0.17, 12), '#343d44', 0, 0.175, 0),
      P(new THREE.CylinderGeometry(0.155, 0.20, 0.64, 12), '#3e4750', 0, 0.58, 0),
      P(new THREE.CylinderGeometry(0.172, 0.172, 0.065, 12), '#2a3137', 0, 0.925, 0),
      // two-stage tapered steel shaft
      P(new THREE.CylinderGeometry(0.082, 0.112, 2.60, 12), '#48525b', 0, 2.225, 0),
      P(new THREE.CylinderGeometry(0.093, 0.093, 0.06, 12), '#2a3137', 0, 3.53, 0),
      P(new THREE.CylinderGeometry(0.062, 0.082, 3.28, 12), '#525d67', 0, 5.20, 0),
      P(new THREE.CylinderGeometry(0.088, 0.066, 0.14, 10), '#2f373e', 0, 6.87, 0),
      // access hatch with brass lock on the road-facing side of the pedestal
      P(new THREE.BoxGeometry(0.022, 0.36, 0.11), '#272d33', 0.181, 0.55, 0),
      P(new THREE.BoxGeometry(0.014, 0.05, 0.05), '#9a8548', 0.193, 0.63, 0),
      // arm root knob, shaft bosses and the scroll brace
      P(new THREE.SphereGeometry(0.078, 10, 8), '#39424a', 0, 6.76, 0),
      P(new THREE.SphereGeometry(0.062, 8, 6), '#39424a', 0.09, 5.45, 0),
      P(new THREE.SphereGeometry(0.05, 8, 6), '#39424a', 0.845, 7.69, 0),
      { geo: new THREE.TubeGeometry(armCurve, 18, 0.047, 7, false), color: '#505b65' },
      { geo: new THREE.TubeGeometry(braceCurve, 14, 0.026, 6, false), color: '#4a545d' },
      // cobra-head luminaire: neck, housing, top cover, front bezel, trim frame, photocell
      P(new THREE.BoxGeometry(0.32, 0.105, 0.20), '#39424a', 2.54, 7.673, 0),
      P(new THREE.BoxGeometry(1.02, 0.135, 0.38), '#48525b', 3.03, 7.675, 0),
      P(new THREE.BoxGeometry(0.78, 0.05, 0.30), '#5b666f', 3.07, 7.757, 0),
      P(new THREE.BoxGeometry(0.055, 0.105, 0.385), '#39424a', 3.545, 7.672, 0),
      P(new THREE.BoxGeometry(0.82, 0.03, 0.33), '#2a3137', 3.03, 7.606, 0),
      P(new THREE.CylinderGeometry(0.04, 0.048, 0.07, 8), '#d8d1bc', 2.77, 7.812, 0.085),
    ];
    for (let k = -2; k <= 2; k++) {
      lampParts.push(P(new THREE.BoxGeometry(0.48, 0.05, 0.016), '#3a434b', 3.11, 7.80, k * 0.055)); // cooling fins
    }
    const lampGeo = mergeColoured(lampParts);
    // frosted lens tray clipped under the housing (instanced separately, recoloured at night)
    const lampLensGeo = new THREE.BoxGeometry(0.76, 0.038, 0.27);
    lampLensGeo.translate(ARM, LENS_Y, 0);

    // ---- placement: both kerbs, 32 m apart per kerb, 16 m stagger between the two sides
    const bodyItems = [], lensItems = [], poolItems = [], haloPos = [];
    const cityLastIdx = ROUTE_Z.findIndex((z) => z <= CITY_END_Z);
    // the street-tree indices from city.js, so no lamp ever lands in a tree pit
    const treeIndices = (side) => {
      const a = [];
      for (let i = 8; i < cityLastIdx; i += 6) {
        if (side > 0 && STATIONS.some((st) => Math.abs(i * DS - st.s) < 46)) continue;
        if ((Math.floor(i / 6) + (side > 0 ? 0 : 1)) % 2) continue;
        a.push(i);
      }
      return a;
    };
    for (const side of [1, -1]) {
      const trees = treeIndices(side);
      for (let i = side > 0 ? 8 : 10; i < cityLastIdx; i += 8) {
        const s = i * DS;
        if (side > 0 && STATIONS.some((st) => Math.abs(s - st.s) < 46)) continue; // forecourt opening stays clear
        if (CROSS_STREETS.some((c) => Math.abs(s - c.s) < 6.5)) continue; // crossings have their own signal masts
        if (CROSS_STREETS.some((c) => Math.abs(s - (c.s + (side > 0 ? 5 : -5))) < 5.5)) continue; // signal pole on this kerb
        if (trees.some((ti) => Math.abs(i - ti) < 2)) continue;
        const p = frameAt(i, side * LAMP_LAT);
        const ry = p.h + (side > 0 ? Math.PI : 0); // arm (+x) reaches out over the road
        const baseY = terrainHeightFast(p);
        const item = { x: p.x, y: baseY, z: p.z, ry };
        bodyItems.push(item);
        lensItems.push(item);
        colliders.addCircle(p.x, p.z, 0.34);
        // everything the luminaire throws sits directly under the arm end
        const hx = p.x + Math.cos(ry) * ARM;
        const hz = p.z - Math.sin(ry) * ARM;
        poolItems.push({ x: hx, y: baseY + 0.025, z: hz, ry: p.h, sx: 12.8, sy: 1, sz: 15.6 });
        haloPos.push(hx, baseY + LENS_Y - 0.06, hz);
      }
    }
    lampCount = bodyItems.length;
    root.userData.streetLights = lampCount;

    if (lampCount) {
      const lampBodyMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.40, metalness: 0.58, envMapIntensity: 0.9 });
      const bodyMesh = makeInstanced(lampGeo, lampBodyMat, bodyItems, { shadow: true, receive: false });
      bodyMesh.name = 'streetlights';
      root.add(bodyMesh);

      // lens tray: frosted grey in daylight, HDR emitter after dark (bloom picks it up)
      lampHeadMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.62, 0.61, 0.56) });
      const lensMesh = makeInstanced(lampLensGeo, lampHeadMat, lensItems, { shadow: false });
      lensMesh.userData.noAO = true;
      root.add(lensMesh);

      // warm pool of light on the road and pavement (additive, elongated along the street)
      lampPoolMat = new THREE.MeshBasicMaterial({
        map: lampPoolTexture(), transparent: true, blending: THREE.AdditiveBlending,
        depthWrite: false, color: new THREE.Color(0, 0, 0), fog: true, toneMapped: true,
      });
      const pg = new THREE.PlaneGeometry(1, 1); pg.rotateX(-Math.PI / 2);
      const pm = makeInstanced(pg, lampPoolMat, poolItems, { shadow: false });
      pm.renderOrder = 1;
      pm.userData.noAO = true;
      root.add(pm);

      // soft halo around each luminaire: one camera-facing Points draw call
      const hg = new THREE.BufferGeometry();
      hg.setAttribute('position', new THREE.Float32BufferAttribute(haloPos, 3));
      lampHaloMat = new THREE.PointsMaterial({
        map: radialGlowTexture(2.4), size: 4.2, sizeAttenuation: true, transparent: true,
        blending: THREE.AdditiveBlending, depthWrite: false, fog: true, toneMapped: true,
        color: new THREE.Color(1.0, 0.80, 0.52), opacity: 0,
      });
      lampHalo = new THREE.Points(hg, lampHaloMat);
      lampHalo.frustumCulled = false;
      lampHalo.renderOrder = 3;
      lampHalo.visible = false;
      lampHalo.userData.noAO = true;
      root.add(lampHalo);

      // (Volumetric lamp cones and wet mirror smears were removed: their overdraw on large
      // transparent geometry was one of the most expensive parts of night/rain rendering.)

      // Pre-bake the per-lamp matrices/positions once so the active window can be compacted
      // into the start of each instance buffer with plain array copies.
      const bake = (items) => items.map((it) => new THREE.Matrix4().compose(
        new THREE.Vector3(it.x, it.y || 0, it.z),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(it.rx || 0, it.ry || 0, it.rz || 0, 'YXZ')),
        new THREE.Vector3(it.sx ?? it.s ?? 1, it.sy ?? it.s ?? 1, it.sz ?? it.s ?? 1)
      ));
      lampCull = {
        xz: bodyItems.map((it) => ({ x: it.x, z: it.z })),
        parts: [
          [bodyMesh, bake(bodyItems)],
          [lensMesh, bake(lensItems)],
          [pm, bake(poolItems)],
        ],
        halo: { pos: haloPos.slice() },
      };
    }

    // Japanese wooden-slat town benches, planters and vending machines along the sidewalks
    const benchGeo = mergeColoured([
      { geo: new THREE.BoxGeometry(0.48, 0.06, 1.55), color: '#a87d52', matrix: new THREE.Matrix4().makeTranslation(0, 0.46, 0) },
      { geo: new THREE.BoxGeometry(0.48, 0.05, 1.55), color: '#9c7248', matrix: new THREE.Matrix4().makeTranslation(-0.16, 0.72, 0) },
      { geo: new THREE.BoxGeometry(0.06, 0.42, 1.55), color: '#a87d52', matrix: new THREE.Matrix4().compose(new THREE.Vector3(-0.22, 0.76, 0), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, 0.2)), new THREE.Vector3(1, 1, 1)) },
      { geo: new THREE.BoxGeometry(0.42, 0.45, 0.07), color: '#3b4248', matrix: new THREE.Matrix4().makeTranslation(0, 0.225, -0.64) },
      { geo: new THREE.BoxGeometry(0.42, 0.45, 0.07), color: '#3b4248', matrix: new THREE.Matrix4().makeTranslation(0, 0.225, 0.64) },
    ]);
    const vendingGeo = mergeColoured([
      { geo: new THREE.BoxGeometry(0.72, 1.88, 1.05), color: '#eae4d8', matrix: new THREE.Matrix4().makeTranslation(0, 0.94, 0) },
      { geo: new THREE.BoxGeometry(0.74, 0.34, 1.07), color: '#d45a4a', matrix: new THREE.Matrix4().makeTranslation(0, 1.72, 0) },
      { geo: new THREE.BoxGeometry(0.04, 0.76, 0.88), color: '#f5f2e6', matrix: new THREE.Matrix4().makeTranslation(-0.36, 1.15, 0) },
      { geo: new THREE.BoxGeometry(0.05, 0.14, 0.86), color: '#32383e', matrix: new THREE.Matrix4().makeTranslation(-0.36, 0.46, 0) },
    ]);
    const planterGeo = mergeColoured([
      { geo: new THREE.BoxGeometry(0.72, 0.42, 1.65), color: '#b5a795', matrix: new THREE.Matrix4().makeTranslation(0, 0.21, 0) },
      { geo: new THREE.BoxGeometry(0.62, 0.06, 1.54), color: '#5c4938', matrix: new THREE.Matrix4().makeTranslation(0, 0.42, 0) },
      { geo: new THREE.IcosahedronGeometry(0.32, 1), color: '#569448', matrix: new THREE.Matrix4().makeTranslation(0, 0.60, -0.45) },
      { geo: new THREE.IcosahedronGeometry(0.38, 1), color: '#6ca852', matrix: new THREE.Matrix4().makeTranslation(0, 0.65, 0.0) },
      { geo: new THREE.IcosahedronGeometry(0.30, 1), color: '#4d8a42', matrix: new THREE.Matrix4().makeTranslation(0, 0.58, 0.48) },
      { geo: new THREE.IcosahedronGeometry(0.11, 0), color: '#f29ab0', matrix: new THREE.Matrix4().makeTranslation(-0.14, 0.80, -0.32) },
      { geo: new THREE.IcosahedronGeometry(0.10, 0), color: '#f7d86c', matrix: new THREE.Matrix4().makeTranslation(0.12, 0.84, 0.14) },
    ]);
    const benches = [], vendings = [], planters = [];
    for (let i = 6; i < cityLastIdx; i += 8) {
      for (const side of [1, -1]) {
        if (side > 0 && nearStation(i, 42)) continue; // keep the forecourt entrance clear
        const p = frameAt(i, side * 8.1);
        const ry = p.h + (side > 0 ? 0 : Math.PI);
        if ((i + (side > 0 ? 0 : 4)) % 16 === 6) {
          benches.push({ x: p.x, y: p.y + PAVE_H, z: p.z, ry });
        } else if (i % 24 === 14 && side > 0) {
          vendings.push({ x: p.x, y: p.y + PAVE_H, z: p.z, ry });
        }
        const pl = frameAt(i + 3, side * 6.95);
        if (!(side > 0 && nearStation(i + 3, 42))) {
          planters.push({ x: pl.x, y: pl.y + PAVE_H, z: pl.z, ry: pl.h });
        }
      }
    }
    // Street dustbins with a dark lid and a recycling band, dotted along both pavements.
    const binGeo = mergeColoured([
      { geo: new THREE.CylinderGeometry(0.25, 0.22, 0.82, 10), color: '#3d4c47', matrix: new THREE.Matrix4().makeTranslation(0, 0.41, 0) },
      { geo: new THREE.CylinderGeometry(0.275, 0.275, 0.09, 10), color: '#23292c', matrix: new THREE.Matrix4().makeTranslation(0, 0.86, 0) },
      { geo: new THREE.CylinderGeometry(0.19, 0.26, 0.07, 10), color: '#55696a', matrix: new THREE.Matrix4().makeTranslation(0, 0.94, 0) },
      { geo: new THREE.BoxGeometry(0.3, 0.1, 0.06), color: '#1a1f22', matrix: new THREE.Matrix4().makeTranslation(0, 0.66, 0.225) },
      { geo: new THREE.BoxGeometry(0.36, 0.05, 0.36), color: '#2a3033', matrix: new THREE.Matrix4().makeTranslation(0, 0.025, 0) },
    ]);
    const bins = [];
    const rndB = mulberry32(3131);
    for (let i = 10; i < cityLastIdx; i += 12) {
      for (const side of [1, -1]) {
        if (side > 0 && nearStation(i, 42)) continue;
        if (nearCrossing(i * DS, 6.5)) continue;
        if ((Math.floor(i / 12) + (side > 0 ? 0 : 1)) % 2) continue;
        const p = frameAt(i, side * 8.95);
        bins.push({ x: p.x, y: p.y + PAVE_H, z: p.z, ry: p.h + (rndB() - 0.5) * 0.5 });
        colliders.addCircle(p.x, p.z, 0.3);
      }
    }
    const propMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78, metalness: 0.08, envMapIntensity: 0.3 });
    if (benches.length) root.add(makeInstanced(benchGeo, propMat, benches, { shadow: true, receive: true }));
    if (vendings.length) root.add(makeInstanced(vendingGeo, propMat, vendings, { shadow: true, receive: true }));
    if (planters.length) root.add(makeInstanced(planterGeo, propMat, planters, { shadow: true, receive: true }));
    if (bins.length) root.add(makeInstanced(binGeo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.3, envMapIntensity: 0.4 }), bins, { shadow: true, receive: true }));
  }

  // ---------------------------------------------------------------- signs
  {
    const poleMat = new THREE.MeshStandardMaterial({ color: '#5b6167', roughness: 0.6, metalness: 0.4 });
    const backMat = new THREE.MeshStandardMaterial({ color: '#7b8187', roughness: 0.7, metalness: 0.3 });
    const addSign = (i, lateral, mesh, w, h, height = 2.6, turn = 0) => {
      const p = frameAt(i, lateral);
      const g = new THREE.Group();
      g.position.set(p.x, p.y, p.z);
      g.rotation.y = p.h + turn;
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, height + h / 2, 8), poleMat);
      pole.position.y = (height + h / 2) / 2;
      pole.castShadow = true;
      g.add(pole);
      mesh.position.set(0, height, 0.06);
      g.add(mesh);
      const back = new THREE.Mesh(new THREE.BoxGeometry(w + 0.04, h + 0.04, 0.04), backMat);
      back.position.set(0, height, 0.02);
      g.add(back);
      root.add(g);
      colliders.addCircle(p.x, p.z, 0.25);
    };
    const flat = (map, w, h) => new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ map, roughness: 0.5, metalness: 0.08, envMapIntensity: 0.5 }));
    const speed = { 40: speedTexture(40), 30: speedTexture(30), 60: speedTexture(60) };
    const bendTex = warningTexture('bend');
    const bridgeWarn = warningTexture('warn');
    const zAt = (z) => ROUTE_Z.findIndex((q) => q <= z);

    addSign(zAt(20), 7.0, flat(speed[40], 0.9, 0.9), 0.9, 0.9);
    addSign(zAt(-1740), 7.0, flat(speed[30], 0.9, 0.9), 0.9, 0.9);
    addSign(zAt(-3250), 7.0, flat(speed[60], 0.9, 0.9), 0.9, 0.9);
    for (const run of BRIDGE_RUNS) {
      const i = Math.max(8, run.i0 - 9); // just before each deck (also the return-leg crossing)
      addSign(i, 7.0, flat(bridgeWarn, 1.0, 1.0), 1.0, 1.0);
    }
    // bend warnings ~130 m before each of the tighter sweeping bends of the pass
    let lastBendSign = -999;
    for (let i = 10; i < last - 40; i++) {
      if (!isMountainRoad(i)) continue;
      const c = Math.abs(ROUTE_CURV[i + 33]);
      const peak = c >= Math.abs(ROUTE_CURV[i + 32]) && c >= Math.abs(ROUTE_CURV[i + 34]);
      if (c > 1 / 205 && peak && i - lastBendSign > 60) {
        lastBendSign = i;
        addSign(i, 7.0, flat(bendTex, 1.0, 1.0), 1.0, 1.0);
      }
    }
    // direction / fuel boards
    for (const st of STATIONS) {
      for (const dist of [700, 200]) {
        const i = Math.round((st.s - dist) / DS);
        if (i < 4) continue;
        const m = signMesh([{ text: 'FUEL', size: 108 }, { text: `${dist} m`, size: 70 }], 2.6, 1.5, { bg: '#1f5fa8', fg: '#ffffff', accent: '#ffffff' });
        addSign(i, 7.2, m, 2.6, 1.5, 2.2);
      }
    }
    addSign(zAt(CITY_END_Z), 7.2, signMesh([{ text: 'HILLS & PASS', size: 66 }, { text: 'Drive carefully', size: 46 }], 3.6, 1.5, { bg: '#1f7a4c', fg: '#ffffff', accent: '#ffffff' }), 3.6, 1.5, 2.2);
    // the viewpoint sign stands on the left before the bend (the station forecourt occupies the right)
    addSign(VIEWPOINT.centre - 14, -6.9, signMesh([{ text: 'VIEWPOINT', size: 78 }, { text: 'pull-off ahead', size: 42 }], 2.8, 1.4, { bg: '#7a4a1e', fg: '#ffffff', accent: '#ffffff' }), 2.8, 1.4, 2.2);

    // chevron boards on the outside of the sweeping mountain bends (instanced)
    const chevTex = chevronTexture();
    const chevItems = [], chevPoleItems = [];
    for (let i = 6; i < last - 6; i += 3) {
      if (!isMountainRoad(i) || Math.abs(ROUTE_CURV[i]) < 1 / 240 || nearStation(i, 40)) continue;
      const side = ROUTE_CURV[i] > 0 ? 1 : -1; // outside of the bend
      if (side === VIEWPOINT.side && i >= VIEWPOINT.i0 - 6 && i <= VIEWPOINT.i1 + 6) continue;
      const p = frameAt(i, side * 6.6);
      const toward = side > 0 ? 0.25 : -0.25; // angled slightly towards the oncoming driver
      chevItems.push({ x: p.x, y: p.y + 1.7, z: p.z, ry: p.h + toward + (side > 0 ? 0 : 0) });
      chevPoleItems.push({ x: p.x, y: p.y, z: p.z, ry: p.h });
    }
    if (chevItems.length) {
      const plane = new THREE.PlaneGeometry(1.2, 0.9);
      root.add(makeInstanced(plane, new THREE.MeshStandardMaterial({ map: chevTex, roughness: 0.5, side: THREE.DoubleSide }), chevItems, { shadow: false }));
      const poleGeo = new THREE.CylinderGeometry(0.04, 0.04, 2.1, 6); poleGeo.translate(0, 1.05, 0);
      root.add(makeInstanced(poleGeo, poleMat, chevPoleItems, { shadow: false }));
    }
  }

  // The road is a closed ring: there is no end-of-route turnaround, barrier or start wall.

  // ---- world boundary: a stone wall sitting exactly on the invisible edge, ----
  // ---- following the land so the player always sees what stops them.      ----
  {
    const bparts = [];
    const stone = '#7e7a70';
    const SEG = 24;
    const wall = (ax, az, bx, bz, angle) => {
      const len = Math.hypot(bx - ax, bz - az);
      const yA = terrainHeight(ax, az);
      const yB = terrainHeight(bx, bz);
      const y = (yA + yB) / 2 + 0.5;
      const h = Math.abs(yA - yB) + 3.6;
      const mx = (ax + bx) / 2, mz = (az + bz) / 2;
      bparts.push(boxPart(1.4, h, len + 1.4, stone, mx, y, mz, angle));
      colliders.addBox(mx, mz, 0.7, len / 2 + 0.7, angle);
    };
    const run = (x0, z0, x1, z1, angle) => {
      const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, z1 - z0) / SEG));
      for (let i = 0; i < n; i++) {
        const t0 = i / n, t1 = (i + 1) / n;
        wall(x0 + (x1 - x0) * t0, z0 + (z1 - z0) * t0, x0 + (x1 - x0) * t1, z0 + (z1 - z0) * t1, angle);
      }
    };
    run(WORLD.xMin, WORLD.zEnd, WORLD.xMin, WORLD.zStart, 0);
    run(WORLD.xMax, WORLD.zEnd, WORLD.xMax, WORLD.zStart, 0);
    run(WORLD.xMin, WORLD.zEnd, WORLD.xMax, WORLD.zEnd, Math.PI / 2);
    run(WORLD.xMin, WORLD.zStart, WORLD.xMax, WORLD.zStart, Math.PI / 2);
    const bm = new THREE.Mesh(
      mergeColoured(bparts),
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.93 })
    );
    bm.castShadow = true;
    bm.receiveShadow = true;
    root.add(bm);
  }

  // Wet-neon light smears and clearcoat puddle meshes were removed: large additive overlays
  // and a MeshPhysicalMaterial puddle layer were disproportionately costly while recording.
  // Rain still darkens and glosses the asphalt material itself (see setWetness).

  /** 0..1: rain-soaked asphalt goes dark, glossy and reflective. */
  function setWetness(w) {
    const k = w < 0 ? 0 : w > 1 ? 1 : w;
    if (Math.abs(k - wetness) < 0.0008) return; // unchanged: skip material and visibility writes
    wetness = k;
    for (let i = 0; i < wetMats.length; i++) {
      const m = wetMats[i];
      m.roughness = dryRough[i] * (1 - 0.72 * k);
      m.metalness = 0.16 * k;
      // moderate darkening: reads as wet asphalt while paint lines stay clearly legible
      m.color.copy(dryColor[i]).multiplyScalar(1 - 0.27 * k);
      m.envMapIntensity = dryEnv[i] * (1 + 4.4 * k);
      if (m.normalScale) {
        // the water film fills the aggregate pores: flatten the bumps so the sheen is a
        // smooth sky reflection instead of a rippled, pool-like sparkle
        const ns = dryNS[i] * (1 - 0.8 * k);
        m.normalScale.set(ns, ns);
      }
    }
  }

  /**
   * 0..1 night factor: the streetlights switch ON automatically as it gets dark and OFF
   * again at dawn. The factor comes from the day/night cycle as a smooth ramp, so the
   * lens (frosted grey -> HDR emitter), halo, warm ground pool, soft light shaft and wet
   * mirror all fade in/out continuously - there is never a hard snap.
   */
  function setNight(k) {
    const v = k < 0 ? 0 : k > 1 ? 1 : k;
    if (Math.abs(v - lampNight) < 0.0008) return; // unchanged: skip every light material write
    lampNight = v;
    if (lampHeadMat) lampHeadMat.color.setRGB(0.62 + 2.55 * v, 0.61 + 1.95 * v, 0.56 + 1.15 * v);
    if (lampPoolMat) lampPoolMat.color.setRGB(0.52 * v, 0.385 * v, 0.235 * v);
    if (lampHaloMat && lampHalo) {
      const hv = v * v * (3 - 2 * v); // soft switch-on curve
      lampHaloMat.opacity = 0.85 * hv;
      lampHalo.visible = hv > 0.01;
    }
    root.userData.night = v;
  }
  /** Keep only streetlights within `lampRange` active; called once per frame with the camera. */
  function cull(camera) {
    if (!lampCull || !camera) return;
    const p = camera.position;
    const key = `${Math.round(p.x / 4)},${Math.round(p.z / 4)},${lampRange}`;
    if (key === lampKey) return;
    lampKey = key;
    const ids = [];
    const r2 = lampRange * lampRange;
    for (let i = 0; i < lampCull.xz.length; i++) {
      const dx = lampCull.xz[i].x - p.x, dz = lampCull.xz[i].z - p.z;
      if (dx * dx + dz * dz <= r2) ids.push(i);
    }
    for (const [mesh, mats] of lampCull.parts) {
      const arr = mesh.instanceMatrix.array;
      for (let j = 0; j < ids.length; j++) mats[ids[j]].toArray(arr, j * 16);
      mesh.count = ids.length;
      mesh.instanceMatrix.needsUpdate = true;
    }
    if (lampHalo) {
      const pos = lampHalo.geometry.attributes.position;
      const hp = lampCull.halo.pos;
      for (let j = 0; j < ids.length; j++) {
        const o = ids[j] * 3;
        pos.array[j * 3] = hp[o];
        pos.array[j * 3 + 1] = hp[o + 1];
        pos.array[j * 3 + 2] = hp[o + 2];
      }
      pos.needsUpdate = true;
      lampHalo.geometry.setDrawRange(0, ids.length);
    }
  }

  function setQuality(profile) {
    if (!profile) return;
    lampRange = profile.lampRange || 320;
    lampKey = '';
  }

  setWetness(0);
  setNight(0);

  return { root, setWetness, setNight, cull, setQuality };
}

function terrainHeightFast(p) {
  return p.y + PAVE_H; // lamps stand on the pavement, which is level with the road profile
}
