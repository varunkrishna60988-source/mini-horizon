import * as THREE from 'three';
import { FUEL_PRICE } from '../core/constants.js';
import { STATIONS, stationPadY } from '../game/terrain.js';
import { concretePBR, capAnisotropy } from './textures.js';
import { applyAnimeShading } from './animeToon.js';
import { mergeColoured, localToWorld, signMesh, mergeStaticMeshes } from './utils.js';

// ============================================================================
// Petrol stations. Local axes: +X is away from the road (road edge at x = -14),
// +Z is backwards, so traffic arrives from +Z and leaves towards -Z. The forecourt follows the
// road grade; the whole station sits in a group tilted to the pad plane.
// ============================================================================

const WHITE = '#ecebe5';
const ORANGE = '#e8a45b';
const DARK = '#2e3236';
const STEEL = '#9da3a8';
const ALU = '#3b4248';
const YELLOW = '#f2c230';
const BLACK = '#1b1d1f';

const PUMP_LZ = [-7.5, -2.5, 2.5, 7.5];
const ISLAND_X = 7.5;
const SHOP = { x: 30.5, hx: 4.5, hz: 8, h: 4.0 };

// ------------------------------------------------------------------ canvases
function cv(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return [c, c.getContext('2d')];
}
function tex(c) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  capAnisotropy(t, 8);
  return t;
}
const money = (v) => `\u20b9${v.toFixed(2)}`;

function drawDisplay(g, w, h, litres, amount, live) {
  g.fillStyle = '#050805'; g.fillRect(0, 0, w, h);
  g.fillStyle = '#16210f'; g.fillRect(6, 6, w - 12, h - 12);
  const seg = live ? '#ffb84a' : '#6d5424';
  g.textBaseline = 'middle';
  g.font = '600 17px Arial, sans-serif';
  g.fillStyle = '#8fa17a';
  g.textAlign = 'left';
  g.fillText('AMOUNT', 16, 24);
  g.fillText('LITRES', 16, 84);
  g.fillText('PRICE / L', 16, 134);
  g.textAlign = 'right';
  g.fillStyle = seg;
  g.font = '700 44px "Courier New", monospace';
  g.fillText(money(amount), w - 16, 46);
  g.fillText(litres.toFixed(2), w - 16, 106);
  g.fillStyle = live ? '#9be39b' : '#5f7a5f';
  g.font = '700 22px "Courier New", monospace';
  g.fillText(money(FUEL_PRICE), w - 16, 134);
}
function displayCanvas(litres, amount, live) {
  const [c, g] = cv(256, 150);
  drawDisplay(g, 256, 150, litres, amount, live);
  return c;
}

function nameTexture(name, w = 1024, h = 160) {
  const [c, g] = cv(w, h);
  g.fillStyle = '#f4f2ec'; g.fillRect(0, 0, w, h);
  g.fillStyle = ORANGE; g.fillRect(0, 0, h, h);
  g.fillStyle = '#fff';
  g.beginPath(); g.arc(h / 2, h / 2, h * 0.3, 0, 7); g.fill();
  g.fillStyle = ORANGE;
  g.beginPath(); g.arc(h / 2, h / 2, h * 0.17, 0, 7); g.fill();
  g.fillStyle = '#2a2f34';
  g.font = `700 ${Math.round(h * 0.52)}px "Helvetica Neue", Arial, sans-serif`;
  g.textAlign = 'left'; g.textBaseline = 'middle';
  g.fillText(name.toUpperCase(), h + 36, h * 0.52);
  g.fillStyle = ORANGE; g.fillRect(h, h - 12, w - h, 12);
  return tex(c);
}

function pylonTexture(name, kind) {
  const w = 512, h = kind === 'header' ? 320 : 512;
  const [c, g] = cv(w, h);
  if (kind === 'header') {
    g.fillStyle = '#f4f2ec'; g.fillRect(0, 0, w, h);
    g.fillStyle = ORANGE; g.fillRect(0, h - 28, w, 28);
    g.fillStyle = ORANGE; g.beginPath(); g.arc(w / 2, 112, 84, 0, 7); g.fill();
    g.fillStyle = '#fff'; g.beginPath(); g.arc(w / 2, 112, 56, 0, 7); g.fill();
    g.fillStyle = ORANGE; g.beginPath(); g.arc(w / 2, 112, 28, 0, 7); g.fill();
    g.fillStyle = '#2a2f34'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = '700 54px "Helvetica Neue", Arial, sans-serif';
    g.fillText(name.toUpperCase(), w / 2, 246);
  } else {
    g.fillStyle = '#18222c'; g.fillRect(0, 0, w, h);
    g.strokeStyle = '#e6e2d8'; g.lineWidth = 8; g.strokeRect(10, 10, w - 20, h - 20);
    g.fillStyle = '#e6e2d8'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = '700 70px Arial, sans-serif'; g.fillText('PETROL', w / 2, 90);
    g.fillStyle = '#080a08'; g.fillRect(40, 150, w - 80, 170);
    g.fillStyle = '#ffb84a';
    g.font = '700 118px "Courier New", monospace';
    g.fillText(money(FUEL_PRICE), w / 2, 238);
    g.fillStyle = '#c9d3dc'; g.font = '600 44px Arial, sans-serif';
    g.fillText('per litre', w / 2, 366);
    g.fillStyle = ORANGE; g.font = '700 42px Arial, sans-serif';
    g.fillText('OPEN 24 HOURS', w / 2, 440);
  }
  return tex(c);
}

function noSmokingTexture() {
  const [c, g] = cv(128, 192);
  g.fillStyle = '#f2f0e6'; g.fillRect(0, 0, 128, 192);
  g.strokeStyle = '#c4272d'; g.lineWidth = 9;
  g.beginPath(); g.arc(64, 62, 44, 0, 7); g.stroke();
  g.beginPath(); g.moveTo(34, 92); g.lineTo(94, 32); g.stroke();
  g.fillStyle = '#1b1b1b'; g.fillRect(36, 58, 44, 8);
  g.fillStyle = '#c4272d'; g.fillRect(82, 58, 8, 8);
  g.fillStyle = '#1b1b1b'; g.textAlign = 'center';
  g.font = '700 17px Arial, sans-serif';
  g.fillText('NO SMOKING', 64, 140);
  g.font = '600 14px Arial, sans-serif';
  g.fillText('STOP YOUR ENGINE', 64, 164);
  return tex(c);
}

function plainAsphalt() {
  const [c, g] = cv(128, 128);
  g.fillStyle = '#4a4c4f'; g.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 1800; i++) {
    const v = 52 + Math.random() * 40;
    g.fillStyle = `rgb(${v},${v},${v + 2})`;
    g.fillRect(Math.random() * 128, Math.random() * 128, 1 + Math.random() * 1.5, 1 + Math.random() * 1.5);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  capAnisotropy(t, 8);
  return t;
}

// ------------------------------------------------------------------ geometry helpers
function part(geo, color, x = 0, y = 0, z = 0, ry = 0, rx = 0, rz = 0) {
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')),
    new THREE.Vector3(1, 1, 1)
  );
  return { geo, color, matrix: m };
}
const box = (w, h, d, color, x, y, z, ry = 0, rx = 0, rz = 0) => part(new THREE.BoxGeometry(w, h, d), color, x, y, z, ry, rx, rz);
const cyl = (r0, r1, h, color, x, y, z, seg = 12) => part(new THREE.CylinderGeometry(r1, r0, h, seg), color, x, y, z);

function flatPoly(pts, y, mat, uvScale = 0.25) {
  const shape = new THREE.Shape(pts.map(([x, z]) => new THREE.Vector2(x, -z)));
  const g = new THREE.ShapeGeometry(shape);
  g.rotateX(-Math.PI / 2);
  const uv = g.attributes.uv, pos = g.attributes.position;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, pos.getX(i) * uvScale, pos.getZ(i) * uvScale);
  const m = new THREE.Mesh(g, mat);
  m.position.y = y;
  m.receiveShadow = true;
  return m;
}

function arrowGeo(len = 3.2) {
  const s = new THREE.Shape();
  s.moveTo(-0.22, 0); s.lineTo(0.22, 0); s.lineTo(0.22, len * 0.55); s.lineTo(0.6, len * 0.55);
  s.lineTo(0, len); s.lineTo(-0.6, len * 0.55); s.lineTo(-0.22, len * 0.55); s.closePath();
  const g = new THREE.ShapeGeometry(s);
  g.rotateX(-Math.PI / 2); // arrow points along -Z (direction of travel)
  return g;
}

// ------------------------------------------------------------------ the builder
export function createStations(colliders, opts = {}) {
  const root = new THREE.Group();
  root.name = 'stations';

  const concrete = concretePBR();
  const mats = {
    concrete: new THREE.MeshStandardMaterial({
      map: concrete.map, normalMap: concrete.normalMap, normalScale: new THREE.Vector2(0.5, 0.5),
      roughnessMap: concrete.roughnessMap, roughness: 1.0, metalness: 0, envMapIntensity: 0.36,
      polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
    }),
    asphalt: new THREE.MeshStandardMaterial({ map: plainAsphalt(), roughness: 0.93, metalness: 0, envMapIntensity: 0.22, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
    paint: applyAnimeShading(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.46, metalness: 0.1, envMapIntensity: 0.55 }), {
      shadowLift: 0.16,
      rimStrength: 0.1,
      stepStrength: 0.38,
      cacheKey: 'anime-station-paint',
    }),
    marking: new THREE.MeshStandardMaterial({ color: '#efede4', roughness: 0.78, envMapIntensity: 0.35, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6 }),
    markingY: new THREE.MeshStandardMaterial({ color: YELLOW, roughness: 0.78, envMapIntensity: 0.35, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6 }),
    // HDR emitter colours (above 1.0) so the canopy lamps pick up a soft bloom halo
    light: new THREE.MeshBasicMaterial({ color: new THREE.Color(1.9, 1.74, 1.38) }),
    led: new THREE.MeshBasicMaterial({ color: new THREE.Color(1.65, 1.3, 0.82) }),
    hose: new THREE.MeshStandardMaterial({ color: BLACK, roughness: 0.7 }),
    glass: new THREE.MeshStandardMaterial({
      color: '#a4c4d6', roughness: 0.12, metalness: 0.15, transparent: true, opacity: 0.22,
      envMapIntensity: 1.0, side: THREE.DoubleSide, depthWrite: false,
    }),
    interior: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 }),
  };
  const idleTex = tex(displayCanvas(0, 0, false));
  const arrow = arrowGeo();
  const live = new Map();
  // Shared materials/geometries across all three stations: identical materials merge inside
  // each station into a single draw call, and cut texture/material memory too.
  const pylonBackMat = new THREE.MeshStandardMaterial({ color: '#cfcdc6', roughness: 0.6 });
  const poleMat = new THREE.MeshStandardMaterial({ color: '#5b6167' });
  const noSmokingMat = new THREE.MeshBasicMaterial({ map: noSmokingTexture() });
  const shopSignMat = new THREE.MeshBasicMaterial({ map: shopSignTex(), color: '#f0f0f0' });
  const priceFaceMat = new THREE.MeshBasicMaterial({ map: pylonTexture('', 'price'), color: '#f2f2f2' });
  const headerFaceGeo = new THREE.PlaneGeometry(2.8, 1.75);
  const priceFaceGeo = new THREE.PlaneGeometry(2.4, 2.4);
  const headerBackGeo = new THREE.BoxGeometry(2.9, 1.85, 0.36);
  const priceBackGeo = new THREE.BoxGeometry(2.5, 2.5, 0.36);
  const poleGeo = new THREE.CylinderGeometry(0.04, 0.04, 2.4, 8);
  const stationGroups = [];
  const cullRange = opts.mobile ? 850 : 1500;
  const cullRange2 = cullRange * cullRange;

  for (const st of STATIONS) {
    const outer = new THREE.Group();
    outer.position.set(st.x, st.y, st.z);
    outer.rotation.y = st.heading;
    root.add(outer);
    stationGroups.push(outer);
    const displayMat = new THREE.MeshBasicMaterial({ map: idleTex, color: '#e8e8e8' });
    const slope = (stationPadY(st, 10) - stationPadY(st, -10)) / 20;
    const g = new THREE.Group();
    g.rotation.x = -Math.atan(slope);
    outer.add(g);

    const wp = (lx, lz) => localToWorld(st.x, st.z, st.heading, lx, lz);
    const solidBox = (lx, lz, hx, hz) => { const w = wp(lx, lz); colliders.addBox(w.x, w.z, hx, hz, st.heading); };
    const solidCircle = (lx, lz, r) => { const w = wp(lx, lz); colliders.addCircle(w.x, w.z, r); };

    // ---- ground: asphalt apron with entry / exit tapers, concrete forecourt
    g.add(flatPoly([[-14.2, 34], [1, 19], [1, -19], [-14.2, -34]], 0.03, mats.asphalt));
    g.add(flatPoly([[1, 30], [36, 30], [36, -30], [1, -30]], 0.04, mats.concrete));

    // ---- painted markings
    // stop lines and edge paint where the apron meets the road
    const edge = new THREE.Mesh(new THREE.PlaneGeometry(0.15, 36).rotateX(-Math.PI / 2), mats.marking);
    edge.position.set(-12.9, 0.045, 0);
    g.add(edge);
    for (const lz of [-1, 1]) {
      const a = arrow.clone();
      const m = new THREE.Mesh(a, mats.marking);
      m.position.set(lz > 0 ? -9 : -8, 0.05, lz > 0 ? 26 : -20);
      m.rotation.y = lz > 0 ? 0.55 : -0.55;
      g.add(m);
    }
    // parking bays in front of the shop: separators every 2.9 m + wheel stops
    for (let k = 0; k <= 6; k++) {
      const lz = (k - 3) * 2.9;
      const lineGeo = new THREE.PlaneGeometry(5.6, 0.12).rotateX(-Math.PI / 2);
      const m = new THREE.Mesh(lineGeo, mats.marking);
      m.position.set(20.6, 0.052, lz);
      g.add(m);
    }
    {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(0.12, 17.4).rotateX(-Math.PI / 2), mats.marking);
      m.position.set(17.8, 0.052, 0); g.add(m);
    }
    const stops = [];
    for (let k = 0; k < 6; k++) stops.push(box(0.2, 0.12, 1.4, '#8f9195', 23.4, 0.1, (k - 2.5) * 2.9));
    // yellow hatch / kerb paint around the island ends
    for (const side of [-1, 1]) {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 0.18).rotateX(-Math.PI / 2), mats.markingY);
      m.position.set(ISLAND_X, 0.052, side * 12.4); g.add(m);
    }

    // ---- canopy
    const cp = [];
    const CX = 7.5, CLEN = 29, CWID = 18, ROOF_Y = 5.75;
    cp.push(box(CWID, 0.3, CLEN, WHITE, CX, ROOF_Y, 0));
    cp.push(box(CWID + 0.2, 0.2, CLEN + 0.2, '#d4d1c8', CX, ROOF_Y - 0.28, 0));
    // fascia (tall white band around the edge) with orange stripe
    for (const s of [-1, 1]) {
      cp.push(box(CWID + 0.5, 0.95, 0.25, WHITE, CX, ROOF_Y - 0.15, s * (CLEN / 2 + 0.05)));
      cp.push(box(0.25, 0.95, CLEN + 0.5, WHITE, CX + s * (CWID / 2 + 0.05), ROOF_Y - 0.15, 0));
      cp.push(box(CWID + 0.55, 0.12, 0.3, ORANGE, CX, ROOF_Y - 0.72, s * (CLEN / 2 + 0.05)));
      cp.push(box(0.3, 0.12, CLEN + 0.55, ORANGE, CX + s * (CWID / 2 + 0.05), ROOF_Y - 0.72, 0));
    }
    cp.push(box(CWID - 0.2, 0.08, CLEN - 0.2, '#4a4d52', CX, ROOF_Y - 0.42, 0)); // dark soffit
    // columns with guard rings
    for (const lz of [-11, 11]) {
      cp.push(cyl(0.36, 0.34, ROOF_Y - 0.4, WHITE, ISLAND_X, (ROOF_Y - 0.4) / 2 + 0.2, lz, 20));
      cp.push(cyl(0.44, 0.44, 0.35, '#c9c6bd', ISLAND_X, 0.38, lz, 20));
      for (let r = 0; r < 4; r++) cp.push(cyl(0.4, 0.4, 0.2, r % 2 ? BLACK : YELLOW, ISLAND_X, 0.6 + r * 0.2, lz, 20));
      solidCircle(ISLAND_X, lz, 0.5);
    }
    // downlights and LED strip
    const lightGeo = [];
    for (const lx of [1.5, 7.5, 13.5]) for (let lz = -12; lz <= 12; lz += 4) {
      lightGeo.push(new THREE.CircleGeometry(0.26, 14).rotateX(Math.PI / 2).translate(lx, ROOF_Y - 0.455, lz));
    }
    const lights = new THREE.Mesh(mergeGeoms(lightGeo), mats.light);
    g.add(lights);
    const ledGeo = [];
    for (const s of [-1, 1]) {
      ledGeo.push(new THREE.BoxGeometry(CWID + 0.3, 0.05, 0.05).translate(CX, ROOF_Y - 0.8, s * (CLEN / 2 - 0.05)));
      ledGeo.push(new THREE.BoxGeometry(0.05, 0.05, CLEN).translate(CX + s * (CWID / 2 - 0.05), ROOF_Y - 0.8, 0));
    }
    g.add(new THREE.Mesh(mergeGeoms(ledGeo), mats.led));
    // station name on the fascia (both long sides and both ends) — one texture + material
    const nameMat = new THREE.MeshBasicMaterial({ map: nameTexture(st.name), color: '#f2f2f2' });
    const nameW = 9, nameH = nameW * 160 / 1024;
    const nameGeo = new THREE.PlaneGeometry(nameW, nameH);
    for (const s of [-1, 1]) {
      const sideSign = new THREE.Mesh(nameGeo, nameMat);
      sideSign.position.set(CX + s * (CWID / 2 + 0.2), ROOF_Y - 0.15, 0);
      sideSign.rotation.y = s > 0 ? Math.PI / 2 : -Math.PI / 2;
      g.add(sideSign);
      const endSign = new THREE.Mesh(nameGeo, nameMat);
      endSign.position.set(CX, ROOF_Y - 0.15, s * (CLEN / 2 + 0.2));
      endSign.rotation.y = s > 0 ? 0 : Math.PI;
      g.add(endSign);
    }
    // no smoking sign on a column
    const ns = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.63), noSmokingMat);
    ns.position.set(ISLAND_X - 0.38, 2.1, 11); ns.rotation.y = -Math.PI / 2; g.add(ns);

    // ---- pump island and dispensers
    cp.push(box(1.9, 0.2, 21.4, '#bdbab2', ISLAND_X, 0.1, 0));
    for (const s of [-1, 1]) {
      for (let k = 0; k < 4; k++) cp.push(box(0.475, 0.215, 0.55, k % 2 ? BLACK : YELLOW, ISLAND_X - 0.71 + k * 0.475, 0.108, s * 10.55));
      cp.push(cyl(0.1, 0.1, 0.9, YELLOW, ISLAND_X, 0.65, s * 12.0, 10));
      cp.push(cyl(0.105, 0.105, 0.14, BLACK, ISLAND_X, 0.75, s * 12.0, 10));
      solidCircle(ISLAND_X, s * 12.0, 0.2);
    }
    solidBox(ISLAND_X, 0, 1.0, 10.8);

    const hoses = [];
    const dispGeo = new THREE.PlaneGeometry(0.6, 0.35);
    for (const lz of PUMP_LZ) {
      const py = 0.2;
      cp.push(box(0.62, 0.12, 0.98, '#6f7378', ISLAND_X, py + 0.06, lz)); // plinth
      cp.push(box(0.5, 0.78, 0.82, DARK, ISLAND_X, py + 0.51, lz)); // lower cabinet
      cp.push(box(0.52, 0.9, 0.86, WHITE, ISLAND_X, py + 1.35, lz)); // upper housing
      cp.push(box(0.54, 0.1, 0.88, ORANGE, ISLAND_X, py + 0.97, lz)); // brand band
      cp.push(box(0.58, 0.08, 0.92, DARK, ISLAND_X, py + 1.84, lz)); // top cap
      cp.push(box(0.5, 0.04, 0.84, '#c9c6bd', ISLAND_X, py + 0.93, lz));
      for (const s of [-1, 1]) {
        const fx = ISLAND_X + s * 0.265;
        // display bezel and glass
        cp.push(box(0.03, 0.4, 0.66, '#14171a', fx, py + 1.45, lz));
        const disp = new THREE.Mesh(dispGeo, displayMat);
        disp.position.set(ISLAND_X + s * 0.285, py + 1.45, lz);
        disp.rotation.y = s > 0 ? Math.PI / 2 : -Math.PI / 2;
        g.add(disp);
        // card slot + keypad
        cp.push(box(0.025, 0.14, 0.18, '#40464c', fx, py + 1.12, lz - 0.2));
        cp.push(box(0.025, 0.05, 0.22, '#7ccf7c', fx, py + 1.2, lz + 0.18));
        // nozzle holster on the housing and the nozzle itself
        cp.push(box(0.14, 0.26, 0.16, DARK, ISLAND_X + s * 0.31, py + 1.16, lz + 0.33));
        cp.push(box(0.07, 0.15, 0.05, BLACK, ISLAND_X + s * 0.37, py + 1.22, lz + 0.33));
        cp.push(part(new THREE.CylinderGeometry(0.013, 0.013, 0.3, 8), STEEL, ISLAND_X + s * 0.36, py + 1.02, lz + 0.33, 0, 0, s * 0.9));
        cp.push(box(0.05, 0.08, 0.1, '#c0392b', ISLAND_X + s * 0.34, py + 1.3, lz + 0.33)); // lever guard
        // hose
        const pts = [
          [0.27, 1.25, -0.3], [0.42, 1.0, -0.42], [0.55, 0.76, -0.24], [0.5, 0.8, 0.12], [0.38, 1.04, 0.28], [0.34, 1.16, 0.33],
        ].map(([dx, dy, dz]) => new THREE.Vector3(ISLAND_X + s * dx, py + dy, lz + dz));
        hoses.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 22, 0.024, 6));
      }
    }
    g.add(new THREE.Mesh(mergeGeoms(hoses), mats.hose));

    // ---- convenience shop
    const sp = [];
    const sx = SHOP.x, hx = SHOP.hx, hz = SHOP.hz, H = SHOP.h;
    const FX = sx - hx; // front wall x
    sp.push(box(9.6, 0.3, 16.6, '#d9d6cd', sx, H + 0.15, 0)); // roof
    for (const s of [-1, 1]) {
      sp.push(box(9.6, 0.4, 0.2, WHITE, sx, H + 0.5, s * (hz + 0.2)));
      sp.push(box(0.2, 0.4, 16.6, WHITE, sx + s * 4.7, H + 0.5, 0));
    }
    sp.push(box(0.3, H, 16, '#d9d4c8', sx + hx - 0.15, H / 2, 0)); // back wall
    for (const s of [-1, 1]) sp.push(box(9, H, 0.3, '#d9d4c8', sx, H / 2, s * (hz - 0.15)));
    sp.push(box(0.3, 0.9, 16, '#8e8a82', FX + 0.15, 0.45, 0)); // plinth
    sp.push(box(0.45, 0.9, 16.4, WHITE, FX - 0.05, H - 0.45, 0)); // sign fascia
    sp.push(box(0.5, 0.1, 16.5, ORANGE, FX - 0.05, H - 0.95, 0));
    for (const s of [-1, 1]) sp.push(box(0.55, H, 0.5, '#d9d4c8', FX - 0.02, H / 2, s * (hz - 0.2))); // corner piers
    // storefront mullions
    const mull = [-6.7, -4.65, -2.6, -1.25, 1.25, 2.6, 4.65, 6.7];
    for (const lz of mull) sp.push(box(0.1, 2.35, 0.08, ALU, FX, 2.05, lz));
    for (const y of [0.92, 3.22]) { sp.push(box(0.1, 0.08, 6.1, ALU, FX, y, -3.95)); sp.push(box(0.1, 0.08, 6.1, ALU, FX, y, 3.95)); }
    sp.push(box(0.1, 0.08, 6.1, ALU, FX, 2.1, -3.95)); sp.push(box(0.1, 0.08, 6.1, ALU, FX, 2.1, 3.95));
    // door frames and handles
    for (const lz of [-1.25, 0, 1.25]) sp.push(box(0.12, 2.3, 0.08, ALU, FX, 2.05, lz));
    sp.push(box(0.12, 0.08, 2.5, ALU, FX, 3.22, 0));
    for (const lz of [-0.12, 0.12]) sp.push(box(0.05, 0.9, 0.04, STEEL, FX - 0.1, 2.0, lz));
    // awning
    sp.push(box(2.1, 0.14, 15.2, WHITE, FX - 1.0, 3.55, 0, 0, 0, 0.06));
    sp.push(box(0.14, 0.3, 15.2, ORANGE, FX - 2.02, 3.44, 0));
    for (const s of [-1, 1]) sp.push(cyl(0.05, 0.05, 3.5, STEEL, FX - 1.95, 1.75, s * 7.2, 8));
    // roof equipment
    for (const lz of [-4.5, -1.5]) {
      sp.push(box(1.5, 0.7, 1.3, '#a7aaad', sx + 1.5, H + 0.65, lz));
      sp.push(cyl(0.48, 0.48, 0.06, '#3a3d40', sx + 1.5, H + 1.02, lz, 14));
    }
    sp.push(cyl(0.12, 0.12, 1.3, '#8f9295', sx + 3.2, H + 0.95, 3, 10));
    const shopMesh = new THREE.Mesh(mergeColoured(sp), mats.paint);
    shopMesh.castShadow = true; shopMesh.receiveShadow = true;
    g.add(shopMesh);
    // glazing
    for (const [lz0, lz1] of [[-7.4, -1.3], [1.3, 7.4]]) {
      const gl = new THREE.Mesh(new THREE.PlaneGeometry(lz1 - lz0, 2.3), mats.glass);
      gl.rotation.y = -Math.PI / 2;
      gl.position.set(FX - 0.01, 2.07, (lz0 + lz1) / 2);
      gl.renderOrder = 2;
      g.add(gl);
    }
    const door = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 2.25), mats.glass);
    door.rotation.y = -Math.PI / 2; door.position.set(FX - 0.01, 1.2, 0); door.renderOrder = 2; g.add(door);
    // interior (visible through the glass)
    const ip = [];
    ip.push(box(8.6, 0.04, 15.4, '#a8a094', sx, 0.06, 0));
    ip.push(box(0.1, 3.0, 15.4, '#e8e3d6', sx + hx - 0.4, 1.5, 0));
    ip.push(box(8.6, 0.06, 15.4, '#f0ecdf', sx, 3.45, 0));
    const cols = ['#c0504a', '#e0b13a', '#4a8ab4', '#6a9a5a', '#d98a3c', '#b45b8a'];
    for (let r = 0; r < 4; r++) for (let k = 0; k < 14; k++) ip.push(box(0.4, 0.3, 0.9, cols[(k + r) % cols.length], sx + hx - 0.7, 0.5 + r * 0.55, -7 + k * 1.0)); // back-wall shelves
    for (const lz of [-4.8, -0.4, 4.0]) {
      ip.push(box(0.9, 1.5, 3.4, '#cfcabd', sx - 0.3, 0.8, lz));
      for (let k = 0; k < 6; k++) ip.push(box(0.8, 0.22, 0.45, cols[(k + 2) % cols.length], sx - 0.3, 1.0 + (k % 2) * 0.35, lz - 1.3 + k * 0.5));
    }
    ip.push(box(0.8, 1.05, 3.0, '#5a4a3a', FX + 1.2, 0.58, 5.6)); // checkout counter
    ip.push(box(0.5, 0.3, 0.5, '#2a2d30', FX + 1.2, 1.2, 5.8));
    ip.push(box(0.6, 2.0, 5.2, '#7fb4d6', sx + 1.2, 1.05, -hz + 0.7)); // chiller cabinets
    for (const lz of [-5.2, 0.0, 5.2]) ip.push(box(8.0, 0.05, 1.2, '#fff6dc', sx, 3.4, lz));
    const interior = new THREE.Mesh(mergeColoured(ip), mats.interior);
    g.add(interior);
    const shopSign = new THREE.Mesh(new THREE.PlaneGeometry(6.6, 0.8), shopSignMat);
    shopSign.rotation.y = -Math.PI / 2; shopSign.position.set(FX - 0.3, H - 0.45, 0); g.add(shopSign);
    solidBox(sx, 0, hx + 0.3, hz + 0.1);

    // ---- price pylon at the entrance
    {
      const px = -11.2, pz = 26;
      const pyl = [];
      pyl.push(box(0.45, 9.6, 0.45, '#d8d6cf', px, 4.8, pz));
      pyl.push(box(0.8, 0.5, 0.8, '#8f9195', px, 0.25, pz));
      const mesh = new THREE.Mesh(mergeColoured(pyl), mats.paint);
      mesh.castShadow = true; g.add(mesh);
      const hdrMat = new THREE.MeshBasicMaterial({ map: pylonTexture(st.name, 'header'), color: '#f2f2f2' });
      const mk = (y, m, faceGeo, backGeo) => {
        for (const s of [-1, 1]) {
          const p = new THREE.Mesh(faceGeo, m);
          p.position.set(px, y, pz + s * 0.2);
          p.rotation.y = s > 0 ? 0 : Math.PI;
          g.add(p);
        }
        const back = new THREE.Mesh(backGeo, pylonBackMat);
        back.position.set(px, y, pz); g.add(back);
      };
      mk(9.0, hdrMat, headerFaceGeo, headerBackGeo);
      mk(6.55, priceFaceMat, priceFaceGeo, priceBackGeo);
      solidCircle(px, pz, 0.6);
    }

    // ---- entry / exit boards
    for (const [lz, text] of [[31, 'ENTRY'], [-31, 'EXIT']]) {
      const sgn = signMesh([{ text, size: 100 }], 1.8, 0.7, { bg: '#1f7a4c', fg: '#ffffff', accent: '#ffffff' });
      sgn.position.set(-12.6, 2.4, lz);
      const pole = new THREE.Mesh(poleGeo, poleMat);
      pole.position.set(-12.6, 1.2, lz);
      g.add(sgn, pole);
      solidCircle(-12.6, lz, 0.2);
    }

    // ---- bins, air machine, planters (small props that sell the place)
    const pr = [];
    pr.push(cyl(0.3, 0.3, 0.9, '#3f6a52', 25.0, 0.45, -9.4, 12)); // bin
    pr.push(cyl(0.32, 0.32, 0.1, '#2a2d30', 25.0, 0.95, -9.4, 12));
    pr.push(box(0.6, 1.5, 0.5, '#3b7bb4', FX - 0.5, 0.75, -8.0)); // air & water machine
    pr.push(box(0.4, 0.15, 0.02, '#e8e8e8', FX - 0.5, 1.35, -7.74));
    pr.push(box(0.9, 0.9, 0.5, '#c0392b', FX - 0.4, 0.45, 8.9)); // extinguisher cabinet
    for (const k of [-1, 1]) pr.push(box(0.7, 0.5, 2.2, '#8c8678', 21 + k * 0, 0.25, k * 11.2)); // concrete planters
    for (const k of [-1, 1]) pr.push(part(new THREE.IcosahedronGeometry(0.55, 1), '#4c7a3f', 21, 0.7, k * 11.2));
    const props = new THREE.Mesh(mergeColoured(pr.concat(stops)), mats.paint);
    props.castShadow = true; props.receiveShadow = true; g.add(props);
    solidCircle(25.0, -9.4, 0.4);
    solidBox(FX - 0.5, -8.0, 0.35, 0.3);

    // ---- canopy shell mesh
    const canopy = new THREE.Mesh(mergeColoured(cp), mats.paint);
    canopy.castShadow = true; canopy.receiveShadow = true;
    g.add(canopy);

    // Collapse the station's many small static parts into one mesh per material: a station
    // was ~50 draw calls, now it is a handful. Live displays and glass stay separate.
    mergeStaticMeshes(g);

    // ---- live pump display (litres / amount while refuelling)
    const [lc, lg] = cv(256, 150);
    const liveTex = tex(lc);
    live.set(st.id, { st, displayMat, liveTex, lg, lc, active: false, last: '' });
  }

  function mergeGeoms(list) {
    const norm = list.map((x) => { const y = x.index ? x.toNonIndexed() : x; if (y.attributes.uv) y.deleteAttribute('uv'); return y; });
    return mergeBufferGeometries(norm);
  }

  const api = {
    group: root,
    /** Distance-cull whole forecourts that are far outside useful detail range. */
    update(cameraOrPos) {
      if (!cameraOrPos) return;
      const cp = cameraOrPos.position || cameraOrPos;
      const cx = cp.x || 0, cz = cp.z || 0;
      for (const outer of stationGroups) {
        const dx = outer.position.x - cx, dz = outer.position.z - cz;
        outer.visible = dx * dx + dz * dz <= cullRange2;
      }
    },
    /** state = { litres, amount, x, z } while pumping; null restores the idle price display. */
    setLive(id, state) {
      const L = live.get(id);
      if (!L) return;
      if (!state) {
        if (L.active) { L.displayMat.map = idleTex; L.displayMat.needsUpdate = true; L.active = false; L.last = ''; }
        return;
      }
      const w = state;
      if (!L.active) {
        L.active = true;
        L.displayMat.map = L.liveTex;
        L.displayMat.needsUpdate = true;
        L.last = '';
      }
      const key = `${w.litres.toFixed(2)}|${w.amount.toFixed(2)}`;
      if (key !== L.last) {
        L.last = key;
        drawDisplay(L.lg, 256, 150, w.litres, w.amount, true);
        L.liveTex.needsUpdate = true;
      }
    },
  };
  return api;
}

function shopSignTex() {
  const [c, g] = cv(1024, 128);
  g.fillStyle = '#f4f2ec'; g.fillRect(0, 0, 1024, 128);
  g.fillStyle = ORANGE; g.fillRect(0, 108, 1024, 20);
  g.fillStyle = '#2a2f34'; g.font = '700 78px "Helvetica Neue", Arial, sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('MINI MARKET  \u00b7  CAFE  \u00b7  24 H', 512, 56);
  return tex(c);
}

import { mergeGeometries as mergeBufferGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
