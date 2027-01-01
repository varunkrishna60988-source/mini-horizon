import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { plateTexture, heightFieldToNormalTexture, capAnisotropy } from '../world/textures.js';
import { mergeColoured, mergeStaticMeshes } from '../world/utils.js';
import { DIM, params, topY, flankX, endZ, buildBody, buildGlass } from './carShape.js';
import { nearestRoad, pointAtS, wrapS } from './route.js';
import { roadYAtS, groundHeight } from './terrain.js';
import {
  headlightBeamOpacity, headlampEmissive, projectorLedColor, taillightLevels,
} from './headlights.js';
import { applyAnimeShading, createToonOutlineMesh, ANIME_PALETTE } from '../world/animeToon.js';

// ============================================================================
// The player's car: a lofted, closed body shell (roof included) with metallic clear-coat paint,
// glazing laid on the surface, projector headlamps, LED tail lamps, grilles, plates, mirrors, door
// handles, alloy wheels with brake discs and a right-hand-drive cabin. Everything is procedural
// (no files), but a licensed GLB dropped at assets/car.glb replaces it automatically.
// ============================================================================

const PIVOT_Y = 0.45; // body rolls and pitches about this height

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return [c, c.getContext('2d')];
}
function tex(c, repeat = false) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  capAnisotropy(t, 8);
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

function grilleTexture(kind) {
  const [c, g] = canvas(256, 64);
  g.fillStyle = '#101113'; g.fillRect(0, 0, 256, 64);
  if (kind === 'mesh') {
    g.strokeStyle = '#2d3034'; g.lineWidth = 2;
    for (let x = -64; x < 320; x += 10) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x + 64, 64); g.stroke(); g.beginPath(); g.moveTo(x + 64, 0); g.lineTo(x, 64); g.stroke(); }
  } else {
    g.fillStyle = '#26292d';
    for (let y = 8; y < 64; y += 14) g.fillRect(6, y, 244, 6); // horizontal slats
  }
  g.strokeStyle = '#cfd4d8'; g.lineWidth = 5; g.strokeRect(2.5, 2.5, 251, 59);
  return tex(c);
}

function dialsTexture() {
  const [c, g] = canvas(256, 96);
  g.fillStyle = '#0b0c0e'; g.fillRect(0, 0, 256, 96);
  const dial = (cx, label, max, needle) => {
    g.strokeStyle = '#d7dadd'; g.lineWidth = 2;
    g.beginPath(); g.arc(cx, 50, 36, 0.75 * Math.PI, 2.25 * Math.PI); g.stroke();
    g.fillStyle = '#d7dadd'; g.font = '10px Arial'; g.textAlign = 'center';
    for (let k = 0; k <= max; k++) {
      const a = 0.75 * Math.PI + (k / max) * 1.5 * Math.PI;
      g.beginPath(); g.moveTo(cx + Math.cos(a) * 31, 50 + Math.sin(a) * 31); g.lineTo(cx + Math.cos(a) * 36, 50 + Math.sin(a) * 36); g.stroke();
      if (k % 2 === 0) g.fillText(String(label(k)), cx + Math.cos(a) * 23, 54 + Math.sin(a) * 23);
    }
    g.strokeStyle = '#ff6b3d'; g.lineWidth = 2.5;
    const a = 0.75 * Math.PI + needle * 1.5 * Math.PI;
    g.beginPath(); g.moveTo(cx, 50); g.lineTo(cx + Math.cos(a) * 30, 50 + Math.sin(a) * 30); g.stroke();
  };
  dial(64, (k) => k, 8, 0.12);
  dial(192, (k) => k * 20, 12, 0.0);
  g.fillStyle = '#8fd0ff'; g.font = '9px Arial'; g.textAlign = 'center';
  g.fillText('km/h', 192, 84); g.fillText('x1000 rpm', 64, 84);
  return tex(c);
}

// Centre-dash infotainment screen: a compact night-mode nav map with a trip readout.
function centreScreenTexture() {
  const [c, g] = canvas(512, 256);
  const grd = g.createLinearGradient(0, 0, 0, 256);
  grd.addColorStop(0, '#0e1a26'); grd.addColorStop(1, '#081018');
  g.fillStyle = grd; g.fillRect(0, 0, 512, 256);
  // faint map grid
  g.strokeStyle = 'rgba(90,140,180,0.16)'; g.lineWidth = 1;
  for (let x = 0; x <= 512; x += 32) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, 256); g.stroke(); }
  for (let y = 0; y <= 256; y += 32) { g.beginPath(); g.moveTo(0, y); g.lineTo(512, y); g.stroke(); }
  // stylised blue route with a red position marker
  g.strokeStyle = '#ffcf5a'; g.lineWidth = 9; g.lineJoin = 'round'; g.lineCap = 'round';
  g.beginPath(); g.moveTo(40, 212); g.bezierCurveTo(150, 200, 150, 92, 262, 96); g.bezierCurveTo(342, 100, 362, 182, 472, 58); g.stroke();
  g.fillStyle = '#ffffff'; g.beginPath(); g.arc(262, 96, 12, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#e5484d'; g.beginPath(); g.arc(262, 96, 6.5, 0, Math.PI * 2); g.fill();
  // left trip panel
  g.fillStyle = 'rgba(7,13,19,0.92)'; g.fillRect(0, 0, 150, 256);
  g.fillStyle = '#eef4fa'; g.font = '600 46px Arial'; g.textAlign = 'left'; g.fillText('10:42', 20, 72);
  g.fillStyle = '#8fb6d6'; g.font = '20px Arial'; g.fillText('24°C  CLEAR', 20, 104);
  g.fillStyle = '#ffcf5a'; g.fillRect(20, 196, 84, 8);
  g.fillStyle = '#33506a'; g.fillRect(104, 196, 28, 8);
  g.fillStyle = '#8fb6d6'; g.font = '17px Arial'; g.fillText('RANGE 310 km', 20, 234);
  return tex(c);
}

function treadPBR() {
  const S = 256;
  const [c, g] = canvas(S, S);
  g.fillStyle = '#242426'; g.fillRect(0, 0, S, S);
  // v runs bead -> sidewall -> tread -> sidewall -> bead
  g.fillStyle = '#141416';
  for (const v of [0.34, 0.44, 0.56, 0.66]) g.fillRect(0, v * S - 4, S, 8); // circumferential grooves
  g.fillStyle = '#19191b';
  for (let x = 0; x < S; x += 8) { g.fillRect(x, 0.3 * S, 2, 0.4 * S); } // sipes
  g.fillStyle = '#303034';
  g.font = '700 10px Arial'; g.textAlign = 'center';
  g.fillText('MICHELIN PILOT  305/30 ZR21', S / 2, 0.2 * S);
  g.fillText('EXTRA LOAD  RADIAL', S / 2, 0.8 * S);
  const map = tex(c, true);

  // Matching tangent-space normal map for tread grooves & sipes
  const h = new Float32Array(S * S);
  for (let y = 0; y < S; y++) {
    const v = y / S;
    let groove = 0;
    for (const gv of [0.34, 0.44, 0.56, 0.66]) {
      if (Math.abs(v - gv) < 0.018) groove = 1;
    }
    for (let x = 0; x < S; x++) {
      const sipe = (v > 0.3 && v < 0.7 && (x % 8) < 2) ? 0.55 : 0;
      h[y * S + x] = Math.max(0, 0.8 - groove * 0.7 - sipe * 0.35);
    }
  }
  const normalMap = heightFieldToNormalTexture(h, S, 2.2, { repeat: true, aniso: 8 });
  return { map, normalMap };
}

function shadowTexture() {
  const [c, g] = canvas(128, 64);
  const grd = g.createRadialGradient(64, 32, 6, 64, 32, 60);
  // Deep cool-tinted contact shadow to anchor the car firmly to sunlit asphalt
  grd.addColorStop(0, 'rgba(6, 12, 22, 0.78)');
  grd.addColorStop(0.55, 'rgba(8, 16, 28, 0.36)');
  grd.addColorStop(1, 'rgba(8, 16, 28, 0)');
  g.fillStyle = grd; g.fillRect(0, 0, 128, 64);
  return tex(c);
}

/**
 * Low-beam road wash: a warm-white alpha profile for the additive ribbon on the tarmac.
 * v = 0 is the nose of the car, v = 1 the far end of the beam; u runs across the road.
 * Two overlapping projector lobes near the car broaden into one soft fan with a long tail.
 */
function headlightBeamTexture() {
  const W = 64, H = 128;
  const [c, g] = canvas(W, H);
  const img = g.createImageData(W, H);
  const d = img.data;
  const sstep = (a, b, x) => {
    const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  for (let y = 0; y < H; y++) {
    const v = 1 - (y + 0.5) / H; // canvas bottom (v = 0) sits at the front of the car
    const rise = sstep(0, 0.05, v);
    const fall = 1 - sstep(0.03, 1, v);
    const along = rise * Math.pow(fall, 1.55);
    for (let x = 0; x < W; x++) {
      const u = ((x + 0.5) / W) * 2 - 1;
      const half = 0.30 * (1 - 0.5 * v); // the two beams converge slightly with distance
      const l1 = Math.exp(-Math.pow((u - half) / 0.25, 2));
      const l2 = Math.exp(-Math.pow((u + half) / 0.25, 2));
      const edge = Math.max(0, 1 - u * u);
      const across = Math.min(1, (l1 + l2) * 0.55 + Math.pow(edge, 1.4) * 0.5) * Math.pow(edge, 0.45);
      const a = Math.max(0, Math.min(1, along * across));
      const o = (y * W + x) * 4;
      d[o] = 255; d[o + 1] = 248; d[o + 2] = 232; d[o + 3] = Math.round(a * 255);
    }
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.minFilter = THREE.LinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  t.needsUpdate = true;
  return t;
}

function toGeometry(m, normals = true) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(m.positions, 3));
  if (m.colors) g.setAttribute('color', new THREE.Float32BufferAttribute(m.colors, 3));
  g.setIndex(m.indices);
  if (normals) g.computeVertexNormals();
  return g;
}

export function createCarModel() {
  const root = new THREE.Group();
  root.name = 'car';
  const body = new THREE.Group(); // pitches / rolls
  body.position.y = PIVOT_Y;
  root.add(body);
  const inner = new THREE.Group();
  inner.position.y = -PIVOT_Y;
  body.add(inner);

  // ------------------------------------------------------------------ materials
  // Cohesive stylized metallic oceanic blue with clean clearcoat & gentle sky reflection
  // Performance note: no MeshPhysicalMaterial (clearcoat) and no image-based lighting.
  // With no environment map, high metalness renders almost black, so the metallic look is
  // carried by a brighter base colour + low roughness + lower metalness instead.
  const PAINT = '#2f76c8';
  const paintMat = new THREE.MeshStandardMaterial({
    color: PAINT, metalness: 0.22, roughness: 0.28, envMapIntensity: 1.0, vertexColors: true,
  });
  applyAnimeShading(paintMat, {
    shadowLift: 0.12,
    rimStrength: 0.08,
    stepStrength: 0.14,
    cacheKey: 'anime-car-paint-vc',
  });
  const paintPlain = new THREE.MeshStandardMaterial({
    color: PAINT, metalness: 0.22, roughness: 0.28, envMapIntensity: 1.0,
  });
  applyAnimeShading(paintPlain, {
    shadowLift: 0.12,
    rimStrength: 0.08,
    stepStrength: 0.14,
    cacheKey: 'anime-car-paint',
  });
  const chrome = new THREE.MeshStandardMaterial({ color: '#eef3f8', metalness: 0.55, roughness: 0.16, envMapIntensity: 1.2 });
  const carbonMat = new THREE.MeshStandardMaterial({ color: '#1e2532', roughness: 0.38, metalness: 0.18, envMapIntensity: 0.9 });
  const plastic = new THREE.MeshStandardMaterial({ color: '#1e242e', roughness: 0.56, metalness: 0.06 });
  const rubber = new THREE.MeshStandardMaterial({ color: '#22262e', roughness: 0.92 });
  const glassMat = new THREE.MeshStandardMaterial({
    color: '#1c3448', metalness: 0.20, roughness: 0.08, transparent: true, opacity: 0.62, envMapIntensity: 1.2,
    side: THREE.DoubleSide, depthWrite: false,
  });
  // A touch of self-illumination keeps the cabin legible on overcast and night drives
  // without washing out the daylight contrast.
  const interiorMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78, metalness: 0.04, emissive: '#15171b', emissiveIntensity: 0.85 });
  const shellMat = new THREE.MeshStandardMaterial({ color: '#50555f', roughness: 0.94, side: THREE.BackSide, emissive: '#1d2026', emissiveIntensity: 0.9 });
  // Emissive colour is constant so the lens fades purely through emissiveIntensity (no snap).
  const lensHead = new THREE.MeshStandardMaterial({ color: '#e4edf2', emissive: '#f2f7ff', emissiveIntensity: 0, metalness: 0, roughness: 0.12, transparent: true, opacity: 0.34, envMapIntensity: 1.0 });
  // Balanced ruby-red LED taillights: dim running lights by day, brighter at night and on braking
  const lensTail = new THREE.MeshStandardMaterial({ color: '#6b0f16', emissive: '#d62828', emissiveIntensity: 0.55, metalness: 0, roughness: 0.18, transparent: true, opacity: 0.96 });
  const tailBarMat = new THREE.MeshStandardMaterial({ color: '#5c0c12', emissive: '#e02424', emissiveIntensity: 0.92, roughness: 0.12, metalness: 0.1 });
  const ledWhite = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.95, 0.97, 1.0) });
  const amber = new THREE.MeshStandardMaterial({ color: '#d98a1c', emissive: '#e07a00', emissiveIntensity: 0.5, roughness: 0.28 });
  const reverseMat = new THREE.MeshStandardMaterial({ color: '#ddd', emissive: '#ffffff', emissiveIntensity: 0, roughness: 0.3 });
  const reflector = new THREE.MeshStandardMaterial({ color: '#1e2126', metalness: 1, roughness: 0.16 });

  const add = (geo, mat, parent = inner, cast = true) => {
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = cast;
    parent.add(m);
    return m;
  };

  // ------------------------------------------------------------------ body shell + glass + interior shell
  const shape = buildBody();
  const bodyGeo = toGeometry({ positions: shape.positions, colors: shape.colors, indices: shape.indices });
  const bodyMesh = add(bodyGeo, paintMat);
  bodyMesh.receiveShadow = true;
  bodyMesh.name = 'bodyShell';
  // Disabled inverted-hull outline: prevents jagged BackSide polygon seams near windows & curves
  const bodyOutline = { visible: false };
  const shellGeo = new THREE.BufferGeometry();
  shellGeo.setAttribute('position', bodyGeo.attributes.position);
  shellGeo.setAttribute('normal', bodyGeo.attributes.normal);
  shellGeo.setIndex(shape.shellIndices);
  add(shellGeo, shellMat, inner, false).name = 'interiorShell';

  const gl = buildGlass();
  const glassGeos = [gl.windshield, gl.rear, ...gl.sideR, ...gl.sideL].map((m) => toGeometry(m));
  const glass = add(mergeGeometries(glassGeos.map((g) => { const n = g.index ? g.toNonIndexed() : g; return n; })), glassMat, inner, false);
  glass.renderOrder = 2;
  glass.name = 'glazing';

  // ------------------------------------------------------------------ lamps, grilles, plates
  const frontZ = DIM.zFront - 0.002, rearZ = DIM.zRear + 0.002;

  const hemi = (sx, sy, sz, towards) => {
    const g = new THREE.SphereGeometry(1, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2);
    g.rotateX(towards < 0 ? -Math.PI / 2 : Math.PI / 2);
    g.scale(sx, sy, sz);
    return g;
  };

  // Iconic Porsche 911 oval "frog-eye" projector headlamps tucked flush into the front fenders
  const headlamps = [];
  for (const s of [-1, 1]) {
    const x = 0.56, y = 0.65;
    const z0 = endZ(x, y, -1);
    const grp = new THREE.Group();
    grp.position.set(s * x, y, z0 + 0.014);
    grp.rotation.order = 'YXZ';
    grp.rotation.y = -s * 0.26;
    grp.rotation.x = -0.18;
    inner.add(grp);
    add(hemi(0.135, 0.105, 0.042, -1), lensHead, grp, false).renderOrder = 3;
    add(hemi(0.118, 0.092, 0.032, -1), reflector, grp, false).position.z = 0.004;
    const proj = add(new THREE.CylinderGeometry(0.036, 0.036, 0.012, 18).rotateX(Math.PI / 2), ledWhite, grp, false);
    proj.position.set(0, 0.004, -0.022);
    const ring = add(new THREE.TorusGeometry(0.043, 0.005, 8, 22), chrome, grp, false);
    ring.position.set(0, 0.004, -0.024);
    // Signature Porsche 4-point LED daytime running lights
    for (const [dx, dy] of [[-0.056, 0.038], [0.056, 0.038], [-0.056, -0.036], [0.056, -0.036]]) {
      const pip = add(new THREE.BoxGeometry(0.018, 0.011, 0.01), ledWhite, grp, false);
      pip.position.set(dx, dy, -0.026);
    }
    const ind = add(new THREE.BoxGeometry(0.06, 0.012, 0.01), amber, grp, false);
    ind.position.set(s * 0.015, -0.072, -0.024);
    headlamps.push(grp);
  }

  // No real SpotLights: every extra light adds per-pixel work to every lit material in view,
  // all night long, and none are needed. The headlights light the road with a single additive
  // ribbon (~24 triangles, one draw call only when lit) whose vertices hug the tarmac and are
  // re-sampled along the route ahead every frame, so the beam bends with the road instead of
  // firing straight into the scenery. Emissive lenses and projector LEDs complete the look.
  const BEAM_DIST = [1.0, 2.2, 3.8, 5.8, 8.2, 11.0, 14.2, 17.8, 21.8, 26.2, 30.8, 35.6, 40.5];
  const BEAM_ROWS = BEAM_DIST.length;
  const BEAM_END = BEAM_DIST[BEAM_ROWS - 1];
  const headBeamMat = new THREE.MeshBasicMaterial({
    map: headlightBeamTexture(), color: '#fff0d0', transparent: true, opacity: 0,
    blending: THREE.AdditiveBlending, depthWrite: false, fog: true, toneMapped: false,
    polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6,
  });
  const beamGeo = new THREE.BufferGeometry();
  const beamPos = new Float32Array(BEAM_ROWS * 2 * 3);
  const beamUv = new Float32Array(BEAM_ROWS * 2 * 2);
  const beamIndex = [];
  for (let k = 0; k < BEAM_ROWS; k++) {
    const v = BEAM_DIST[k] / BEAM_END;
    beamUv[k * 4] = 0; beamUv[k * 4 + 1] = v;
    beamUv[k * 4 + 2] = 1; beamUv[k * 4 + 3] = v;
    if (k < BEAM_ROWS - 1) {
      const a = k * 2, b = a + 1, c = a + 2, d = a + 3;
      beamIndex.push(a, b, c, b, d, c); // wound to face up (+Y)
    }
  }
  beamGeo.setAttribute('position', new THREE.BufferAttribute(beamPos, 3));
  beamGeo.setAttribute('uv', new THREE.BufferAttribute(beamUv, 2));
  beamGeo.setIndex(beamIndex);
  const headBeam = new THREE.Mesh(beamGeo, headBeamMat);
  headBeam.name = 'headlight-beam';
  headBeam.frustumCulled = false;
  headBeam.renderOrder = 2;
  headBeam.visible = false;
  root.add(headBeam);

  // Iconic Porsche 911 full-width glowing LED rear light bar hugging the exact rear bumper curve
  const tailGroups = [];
  const TAIL_Y = 0.70;
  for (const s of [-1, 1]) {
    const x = 0.52;
    const z0 = endZ(x, TAIL_Y, +1);
    const zOut = endZ(x + 0.08, TAIL_Y, +1);
    const yaw = Math.atan2(z0 - zOut, 0.08);
    const grp = new THREE.Group();
    grp.position.set(s * x, TAIL_Y, z0 - 0.008);
    grp.rotation.y = s * Math.min(0.45, Math.max(0.08, yaw));
    inner.add(grp);
    add(hemi(0.16, 0.036, 0.03, +1), lensTail, grp, false).renderOrder = 3;
    const bar = add(new THREE.BoxGeometry(0.17, 0.016, 0.012), tailBarMat, grp, false);
    bar.position.set(0, 0.0, 0.022);
    const rev = add(new THREE.BoxGeometry(0.048, 0.016, 0.01), reverseMat, grp, false);
    rev.position.set(-s * 0.075, -0.022, 0.02);
    tailGroups.push(grp);
  }
  // Curved segmented LED ribbon spanning seamlessly between left and right tail lamps
  const BAR_SEGS = 12;
  const BAR_HALF_W = 0.48;
  for (let i = 0; i < BAR_SEGS; i++) {
    const x0 = -BAR_HALF_W + (i / BAR_SEGS) * (BAR_HALF_W * 2);
    const x1 = -BAR_HALF_W + ((i + 1) / BAR_SEGS) * (BAR_HALF_W * 2);
    const xm = (x0 + x1) * 0.5;
    const z0 = endZ(Math.abs(x0), TAIL_Y, +1);
    const z1 = endZ(Math.abs(x1), TAIL_Y, +1);
    const zm = (z0 + z1) * 0.5;
    const segLen = Math.hypot(x1 - x0, z1 - z0) + 0.006;
    const yaw = Math.atan2(z1 - z0, x1 - x0);
    const hSeg = add(new THREE.BoxGeometry(segLen, 0.036, 0.018), plastic, inner, false);
    hSeg.position.set(xm, TAIL_Y, zm - 0.002);
    hSeg.rotation.y = -yaw;
    const lSeg = add(new THREE.BoxGeometry(segLen, 0.016, 0.012), tailBarMat, inner, false);
    lSeg.position.set(xm, TAIL_Y, zm + 0.008);
    lSeg.rotation.y = -yaw;
  }

  // Rear wing mounted solidly on twin pylons seated directly into the rear decklid
  const wingZ = 1.98;
  const deckY = topY(params(wingZ), 0.36);
  const wingY = deckY + 0.085;
  for (const s of [-1, 1]) {
    const pylonH = wingY - (deckY - 0.05);
    const pylon = add(new THREE.BoxGeometry(0.032, pylonH, 0.12), carbonMat, inner, true);
    pylon.position.set(s * 0.36, deckY - 0.05 + pylonH * 0.5, wingZ - 0.02);
  }
  const wingDeck = add(new THREE.BoxGeometry(1.22, 0.024, 0.22), paintPlain, inner, true);
  wingDeck.position.set(0, wingY, wingZ);
  wingDeck.rotation.x = 0.12;
  const wingLip = add(new THREE.BoxGeometry(1.24, 0.016, 0.065), carbonMat, inner, true);
  wingLip.position.set(0, wingY + 0.016, wingZ + 0.095);
  wingLip.rotation.x = 0.24;
  for (const s of [-1, 1]) {
    const endplate = add(new THREE.BoxGeometry(0.016, 0.068, 0.26), carbonMat, inner, true);
    endplate.position.set(s * 0.615, wingY + 0.006, wingZ + 0.01);
    endplate.rotation.x = 0.1;
  }

  // Rear engine decklid air intake louvers seated directly on the sloping fastback surface
  for (let k = -3; k <= 3; k++) {
    const lx = k * 0.072;
    const lz = 1.56;
    const ly = topY(params(lz), lx) + 0.004;
    const slat = add(new THREE.BoxGeometry(0.014, 0.01, 0.30), plastic, inner, false);
    slat.position.set(lx, ly, lz);
    slat.rotation.x = 0.24;
  }

  const plane = (w, h, map, mat = null) => new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat || new THREE.MeshStandardMaterial({ map, roughness: 0.45, metalness: 0.05 }));
  // number plates (fictional registration) — one shared material so both merge into one draw
  const plateTex = plateTexture('MH 01 P911');
  const plateMat = new THREE.MeshStandardMaterial({ map: plateTex, roughness: 0.45, metalness: 0.05 });
  const fp = new THREE.Mesh(new THREE.PlaneGeometry(0.46, 0.105), plateMat);
  fp.position.set(0, 0.39, frontZ - 0.004); fp.rotation.y = Math.PI; inner.add(fp);
  const rp = new THREE.Mesh(new THREE.PlaneGeometry(0.48, 0.11), plateMat);
  rp.position.set(0, 0.49, rearZ + 0.004); inner.add(rp);

  // Front crest badge seated flush on the sloped hood
  const badgeZ = -2.02;
  const badgeY = topY(params(badgeZ), 0) + 0.006;
  const badge = add(new THREE.CylinderGeometry(0.026, 0.026, 0.008, 20).rotateX(Math.PI / 2), chrome, inner, false);
  badge.position.set(0, badgeY, badgeZ);
  badge.rotation.x = -1.25;
  const badgeIn = add(new THREE.CylinderGeometry(0.017, 0.017, 0.01, 16).rotateX(Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#d4a33b', metalness: 0.75, roughness: 0.25 }), inner, false);
  badgeIn.position.set(0, badgeY + 0.002, badgeZ);
  badgeIn.rotation.x = -1.25;

  // Front splitter & intakes sized tightly inside the curved nose
  const splitter = add(new THREE.BoxGeometry(1.26, 0.024, 0.20), carbonMat, inner, true);
  splitter.position.set(0, 0.195, frontZ + 0.12);
  const centerIntake = plane(0.56, 0.13, null, new THREE.MeshStandardMaterial({ map: grilleTexture('mesh'), roughness: 0.48, metalness: 0.35 }));
  centerIntake.position.set(0, 0.28, frontZ + 0.002); centerIntake.rotation.y = Math.PI; inner.add(centerIntake);
  const slatMat = new THREE.MeshStandardMaterial({ map: grilleTexture('slats'), roughness: 0.48, metalness: 0.35 });
  for (const s of [-1, 1]) {
    const ix = 0.44, iy = 0.32;
    const iz = endZ(ix, iy, -1);
    const inl = plane(0.28, 0.13, null, slatMat);
    inl.position.set(s * ix, iy, iz - 0.002); inl.rotation.y = Math.PI - s * 0.22; inner.add(inl);
    const lipLed = add(new THREE.BoxGeometry(0.20, 0.011, 0.01), ledWhite, inner, false);
    lipLed.position.set(s * ix, iy + 0.08, endZ(ix, iy + 0.08, -1) - 0.004);
    lipLed.rotation.y = -s * 0.22;
  }

  // Sculpted rear diffuser & dual oval sports exhaust tucked cleanly inside the rear bumper
  const diffuser = add(new THREE.BoxGeometry(1.04, 0.15, 0.12), carbonMat, inner, false);
  diffuser.position.set(0, 0.30, rearZ - 0.075);
  for (const fx of [-0.42, -0.14, 0.14, 0.42]) {
    const fin = add(new THREE.BoxGeometry(0.014, 0.13, 0.13), plastic, inner, false);
    fin.position.set(fx, 0.295, rearZ - 0.068);
  }
  for (const s of [-1, 1]) {
    const tipGeo = new THREE.CylinderGeometry(0.038, 0.04, 0.14, 20);
    tipGeo.rotateX(Math.PI / 2);
    tipGeo.scale(1.3, 0.85, 1);
    const tip = add(tipGeo, chrome, inner, false);
    tip.position.set(s * 0.26, 0.30, rearZ - 0.03);
    const holeGeo = new THREE.CircleGeometry(0.033, 18);
    holeGeo.scale(1.26, 0.82, 1);
    const hole = add(holeGeo, plastic, inner, false);
    hole.position.set(s * 0.26, 0.30, rearZ + 0.041);
  }

  // ------------------------------------------------------------------ small exterior details
  const detail = [];
  const bx = (w, h, d, color, x, y, z, ry = 0, rx = 0) => detail.push({
    geo: new THREE.BoxGeometry(w, h, d), color,
    matrix: new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, 0, 'YXZ')), new THREE.Vector3(1, 1, 1)),
  });
  for (const s of [-1, 1]) {
    // Flush coupe door handle (one per side!)
    const hfx = flankX(params(0.08), 0.78);
    bx(0.016, 0.026, 0.16, '#cfd6dc', s * ((hfx || 0.86) + 0.006), 0.78, 0.08);
    // Door shut lines
    for (const z of [-0.72, 0.42]) {
      const fx = flankX(params(z), 0.62);
      bx(0.005, 0.54, 0.006, '#08090a', s * ((fx || 0.86) + 0.002), 0.62, z);
    }
    // Gloss black coupe window belt trim
    const fx = flankX(params(0.1), 0.89);
    bx(0.012, 0.02, 1.92, '#0b0c0e', s * ((fx || 0.85) + 0.003), 0.89, 0.1);
    // Low carbon side skirt lip
    bx(0.055, 0.025, 1.68, '#141518', s * 0.90, 0.165, 0.0);
  }
  const detailMesh = new THREE.Mesh(mergeColoured(detail), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.35, metalness: 0.55, envMapIntensity: 1.25 }));
  detailMesh.castShadow = true;
  detailMesh.receiveShadow = true;
  inner.add(detailMesh);

  // wiper blades
  for (const x of [-0.26, 0.18]) {
    const w = add(new THREE.BoxGeometry(0.46, 0.008, 0.015), plastic, inner, false);
    const z = -0.93;
    w.position.set(x, topY(params(z), x) + 0.012, z);
    w.rotation.y = -0.05;
  }

  // Sculpted Porsche 911 wing mirrors bolted directly into the door shoulder
  const mirrors = [];
  const mirrorFaceMat = new THREE.MeshStandardMaterial({ color: '#7c8a93', metalness: 1, roughness: 0.04 });
  const mirrorFaceGeo = new THREE.PlaneGeometry(0.11, 0.064);
  for (const s of [-1, 1]) {
    const doorX = flankX(params(-0.68), 0.89) || 0.85;
    const grp = new THREE.Group();
    grp.position.set(s * (doorX + 0.09), 0.90, -0.68);
    inner.add(grp);
    const housing = new THREE.SphereGeometry(1, 16, 10);
    housing.scale(0.075, 0.048, 0.088);
    add(housing, paintPlain, grp);
    const arm = add(new THREE.BoxGeometry(0.12, 0.024, 0.072), plastic, grp, false);
    arm.position.set(-s * 0.06, -0.015, 0.015);
    const face = new THREE.Mesh(mirrorFaceGeo, mirrorFaceMat);
    face.position.set(0, 0, 0.0);
    grp.add(face);
    mirrors.push(grp);
  }

  // ------------------------------------------------------------------ interior
  // The cockpit is laid out around a realistic driver eye point (0.35, 1.155, -0.06):
  // the low wraparound dashboard sits under the bonnet line, the instrument pod is set
  // well forward behind a compact 310 mm steering wheel on a low column, and the
  // glazing is made clear from the driver's seat. The road stays in plain view above
  // the rim, with the dials framed through the top of the wheel.
  const ip = [];
  const ib = (w, h, d, color, x, y, z, rx = 0, ry = 0) => ip.push({
    geo: new THREE.BoxGeometry(w, h, d), color,
    matrix: new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, 0, 'YXZ')), new THREE.Vector3(1, 1, 1)),
  });
  ib(1.5, 0.04, 2.3, '#303338', 0, 0.36, 0.1); // floor
  ib(1.42, 0.2, 0.44, '#3a3e46', 0, 0.83, -0.68); // dash body
  ib(1.36, 0.045, 0.5, '#565b65', 0, 0.95, -0.68, -0.09); // soft-touch top roll
  ib(1.34, 0.02, 0.022, '#b6bac0', 0, 0.903, -0.452); // brushed-aluminium trim band
  ib(0.4, 0.115, 0.05, '#15171a', 0.36, 0.997, -0.735); // instrument pod backing
  ib(0.42, 0.022, 0.22, '#25282e', 0.36, 1.052, -0.68, -0.14); // instrument hood
  for (const dx of [-0.2, 0.2]) ib(0.022, 0.075, 0.14, '#15171a', 0.36 + dx, 1.0, -0.715, -0.1); // pod cheeks
  ib(0.27, 0.135, 0.02, '#0b0c0e', 0.06, 1.02, -0.548, -0.24); // centre screen bezel
  ib(0.22, 0.2, 0.66, '#34373d', 0, 0.5, 0.05); // console
  ib(0.07, 0.1, 0.07, '#15161a', 0, 0.66, 0.0); // gear selector
  const seatC = '#6e5c4b', seatD = '#4b3f34';
  for (const x of [-0.37, 0.37]) {
    ib(0.46, 0.11, 0.46, seatC, x, 0.46, 0.26);
    ib(0.46, 0.46, 0.1, seatC, x, 0.72, 0.5, 0.2);
    ib(0.2, 0.13, 0.07, seatD, x, 0.99, 0.56, 0.2);
    ib(0.07, 0.16, 0.42, seatD, x + (x > 0 ? 0.26 : -0.26), 0.48, 0.26);
  }
  ib(1.18, 0.1, 0.42, seatC, 0, 0.44, 0.98);
  ib(1.18, 0.38, 0.1, seatC, 0, 0.64, 1.18, 0.22);
  for (const x of [-0.36, 0, 0.36]) ib(0.18, 0.11, 0.07, seatD, x, 0.86, 1.24, 0.22);
  ib(0.17, 0.04, 0.028, '#1e2024', 0.02, 1.225, -0.27); // slim rear-view mirror under the header
  ib(0.02, 0.055, 0.02, '#1a1c1f', 0.02, 1.258, -0.252); // mirror stem
  inner.add((() => { const m = new THREE.Mesh(mergeColoured(ip), interiorMat); return m; })());
  const dials = new THREE.Mesh(new THREE.PlaneGeometry(0.36, 0.125), new THREE.MeshBasicMaterial({ map: dialsTexture(), color: '#e6e6e6' }));
  dials.position.set(0.36, 1.002, -0.7);
  dials.rotation.x = -0.16;
  inner.add(dials);
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.24, 0.112), new THREE.MeshBasicMaterial({ map: centreScreenTexture(), toneMapped: false }));
  screen.position.set(0.06, 1.02, -0.534);
  screen.rotation.x = -0.24;
  inner.add(screen);
  // steering wheel (right-hand drive): compact rim on a low, forward-set column
  const wheelPivot = new THREE.Group();
  wheelPivot.position.set(0.36, 0.895, -0.4);
  wheelPivot.rotation.x = -0.42;
  inner.add(wheelPivot);
  const wheelSpin = new THREE.Group();
  wheelPivot.add(wheelSpin);
  add(new THREE.TorusGeometry(0.155, 0.019, 12, 32), plastic, wheelSpin, false);
  add(new THREE.CylinderGeometry(0.042, 0.042, 0.036, 16).rotateX(Math.PI / 2), plastic, wheelSpin, false);
  for (const a of [0, Math.PI * 0.78, Math.PI * 1.22]) {
    const sp = add(new THREE.BoxGeometry(0.132, 0.02, 0.012), plastic, wheelSpin, false);
    sp.position.set(Math.cos(a) * 0.082, Math.sin(a) * 0.082, 0);
    sp.rotation.z = a;
  }
  // steering column shroud running from the hub back into the dashboard
  const colShroud = add(new THREE.CylinderGeometry(0.03, 0.044, 0.17, 12).rotateX(Math.PI / 2), plastic, wheelPivot, false);
  colShroud.position.set(0, 0, -0.1);
  // The spinning wheel parts share one material: collapse them into a single draw call.
  mergeStaticMeshes(wheelSpin);
  const eye = new THREE.Object3D();
  eye.position.set(0.35, 1.155, -0.06);
  inner.add(eye);

  // ------------------------------------------------------------------ wheels (low-profile 20"/21" Carrera S style)
  const R = DIM.wheelR;
  const W = 0.245;
  const tyrePts = [];
  const prof = [
    [0.242, -W / 2], [0.268, -W / 2 - 0.002], [0.295, -W / 2 + 0.004], [0.318, -W / 2 + 0.012], [0.332, -W / 2 + 0.030], [R - 0.002, -0.068],
    [R, -0.02], [R, 0.02], [R - 0.002, 0.068], [0.332, W / 2 - 0.030], [0.318, W / 2 - 0.012], [0.295, W / 2 - 0.004], [0.268, W / 2 + 0.002], [0.242, W / 2],
  ];
  for (const [r, y] of prof) tyrePts.push(new THREE.Vector2(r, y));
  const tyreGeo = new THREE.LatheGeometry(tyrePts, 38);
  const tread = treadPBR();
  const tyreMat = new THREE.MeshStandardMaterial({
    color: '#1b1b1d',
    map: tread.map,
    normalMap: tread.normalMap,
    normalScale: new THREE.Vector2(0.95, 0.95),
    roughness: 0.88,
    envMapIntensity: 0.35,
    side: THREE.DoubleSide,
  });

  const rimParts = (outer) => {
    const parts = [];
    const silver = '#d2d6da', dark = '#1e2024', steel = '#72777d';
    const barrel = new THREE.LatheGeometry([
      new THREE.Vector2(0.246, W / 2 - 0.004), new THREE.Vector2(0.252, W / 2 - 0.012), new THREE.Vector2(0.236, W / 2 - 0.03),
      new THREE.Vector2(0.230, 0.0), new THREE.Vector2(0.236, -W / 2 + 0.03), new THREE.Vector2(0.244, -W / 2 + 0.01),
    ], 42);
    parts.push({ geo: barrel, color: silver });
    parts.push({ geo: new THREE.CylinderGeometry(0.235, 0.235, 0.012, 32).translate(0, 0.052, 0), color: dark });
    // Carrera S twin-5-spoke design
    for (let k = 0; k < 5; k++) for (const o of [-0.085, 0.085]) {
      const g = new THREE.BoxGeometry(0.20, 0.024, 0.026);
      g.translate(0.145, 0.068, 0);
      g.rotateY(-(k / 5) * Math.PI * 2 + o);
      parts.push({ geo: g, color: silver });
    }
    parts.push({ geo: new THREE.CylinderGeometry(0.052, 0.058, 0.04, 20).translate(0, 0.065, 0), color: silver });
    parts.push({ geo: new THREE.CylinderGeometry(0.032, 0.032, 0.012, 16).translate(0, 0.088, 0), color: '#d4a33b' }); // Porsche crest gold cap
    for (let k = 0; k < 5; k++) {
      const a = (k / 5) * Math.PI * 2 + 0.3;
      parts.push({ geo: new THREE.CylinderGeometry(0.009, 0.009, 0.014, 8).translate(Math.cos(a) * 0.041, 0.084, Math.sin(a) * 0.041), color: steel });
    }
    parts.push({ geo: new THREE.CylinderGeometry(0.19, 0.19, 0.022, 32).translate(0, -0.02, 0), color: '#5c6166' }); // large drilled rotor
    parts.push({ geo: new THREE.CylinderGeometry(0.072, 0.072, 0.07, 18).translate(0, -0.03, 0), color: steel });
    const g = mergeColoured(parts);
    if (!outer) g.scale(1, -1, 1);
    return g;
  };
  const rimMat = new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.45, roughness: 0.24, envMapIntensity: 1.2, side: THREE.DoubleSide });
  const rimR = rimParts(true); // outer face towards +Y in the wheel's own space
  // right wheels: +Y -> +X ; left wheels: +Y -> -X
  const wheels = [], frontPivots = [];
  const defs = [
    { x: -DIM.wheelX, z: -DIM.wheelZ, front: true }, { x: DIM.wheelX, z: -DIM.wheelZ, front: true },
    { x: -DIM.wheelX, z: DIM.wheelZ, front: false }, { x: DIM.wheelX, z: DIM.wheelZ, front: false },
  ];
  const caliperMat = new THREE.MeshStandardMaterial({ color: '#b6262c', roughness: 0.4, metalness: 0.3 });
  for (const d of defs) {
    const pivot = new THREE.Group();
    pivot.position.set(d.x, R, d.z);
    root.add(pivot);
    const spin = new THREE.Group();
    pivot.add(spin);
    const side = d.x > 0 ? 1 : -1;
    const holder = new THREE.Group();
    holder.rotation.z = -side * Math.PI / 2; // lathe axis (Y) -> wheel axle (X), outer face outwards
    spin.add(holder);
    const t = new THREE.Mesh(tyreGeo, tyreMat);
    t.castShadow = true;
    holder.add(t);
    holder.add(new THREE.Mesh(rimR, rimMat));
    // brake caliper (does not spin)
    const cal = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.1, 0.07), caliperMat);
    cal.position.set(side * -0.035, 0.12, d.front ? -0.06 : 0.06);
    pivot.add(cal);
    wheels.push(spin);
    if (d.front) frontPivots.push(pivot);
  }

  // soft contact shadow snugly under the car & tyres
  const blob = new THREE.Mesh(new THREE.PlaneGeometry(4.75, 2.08), new THREE.MeshBasicMaterial({ map: shadowTexture(), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }));
  blob.rotation.x = -Math.PI / 2;
  blob.position.y = 0.025;
  blob.renderOrder = 1;
  root.add(blob);

  // No exhaust / tyre particle effects: the rear of the car stays clean and the
  // only things drawn behind it are its own diffuser, exhaust tips and light bar.

  // ------------------------------------------------------------------ state + update
  let firstPerson = false;
  let spinAngle = 0;
  let usingGlb = false;

  function setFirstPerson(on) {
    firstPerson = on;
    blob.visible = !on;
    bodyOutline.visible = !on;
    // Look through a clear windscreen from the driver's seat (the tinted glazing stays
    // for the exterior view, where it sells the dark glasshouse).
    glassMat.opacity = on ? 0.14 : 0.68;
    glassMat.envMapIntensity = on ? 0.55 : 1.95;
  }

  /**
   * Re-sample the headlight road wash ahead of the car. On the road the ribbon is laid along
   * the route (so it curves with bends, wraps seamlessly at the loop seam and sits exactly on
   * the asphalt / bridge deck); off-road or facing across the road it fans straight ahead over
   * the ground instead. All coordinates are written directly in the car root's local space.
   */
  function updateHeadBeam(car) {
    const ch = Math.cos(car.heading), sh = Math.sin(car.heading);
    const fx = -sh, fz = -ch; // car forward
    const rx = ch, rz = -sh; // car right
    const hit = nearestRoad(car.x, car.z, 12, false);
    let onRoute = false, dir = 1, s0 = 0, baseLat = 0;
    if (hit && hit.d <= 5.2) {
      const dh = hit.heading;
      // align = dot(car forward, route tangent at the hit); negative means driving the other way
      const align = fx * -Math.sin(dh) + fz * -Math.cos(dh);
      if (Math.abs(align) >= 0.35) {
        onRoute = true;
        dir = align >= 0 ? 1 : -1;
        s0 = hit.s;
        baseLat = Math.max(-3.3, Math.min(3.3, hit.lateral));
      }
    }

    for (let k = 0; k < BEAM_ROWS; k++) {
      const d = BEAM_DIST[k];
      const halfW = onRoute
        ? Math.min(4.65, 1.0 + 3.7 * (1 - Math.exp(-d / 7.5)))
        : Math.min(4.2, 1.0 + 3.2 * (1 - Math.exp(-d / 7.5)));
      let ax, az, bx, bz, y;
      if (onRoute) {
        const latA = Math.max(-4.72, Math.min(4.72, baseLat - halfW));
        const latB = Math.max(-4.72, Math.min(4.72, baseLat + halfW));
        const s = wrapS(s0 + dir * d);
        const pa = pointAtS(s, latA), pb = pointAtS(s, latB);
        ax = pa.x; az = pa.z; bx = pb.x; bz = pb.z;
        y = roadYAtS(s) + 0.065;
      } else {
        const mx = car.x + fx * d, mz = car.z + fz * d;
        ax = mx - rx * halfW; az = mz - rz * halfW;
        bx = mx + rx * halfW; bz = mz + rz * halfW;
        y = groundHeight(mx, mz) + 0.075;
      }
      // world -> car-root local (root is translated to car.x/y/z and yawed by car.heading)
      const dax = ax - car.x, daz = az - car.z;
      const dbx = bx - car.x, dbz = bz - car.z;
      const o = k * 6;
      beamPos[o] = ch * dax - sh * daz;
      beamPos[o + 1] = y - car.y;
      beamPos[o + 2] = sh * dax + ch * daz;
      beamPos[o + 3] = ch * dbx - sh * dbz;
      beamPos[o + 4] = y - car.y;
      beamPos[o + 5] = sh * dbx + ch * dbz;
    }
    beamGeo.attributes.position.needsUpdate = true;
  }

  function update(car, dt, headlights = 0, night = 0) {
    root.position.set(car.x, car.y, car.z);
    root.rotation.y = car.heading;
    // body attitude: terrain pitch/roll + weight transfer under braking and cornering
    body.rotation.x = -car.pitch + (car.accelLong || 0) * 0.0035;
    body.rotation.z = -car.roll - (car.accelLat || 0) * 0.0035;

    if (!usingGlb) {
      spinAngle -= (car.forwardSpeed * dt) / R;
      if (spinAngle < -1e4) spinAngle %= Math.PI * 2;
      for (const w of wheels) w.rotation.x = spinAngle;
      for (const p of frontPivots) p.rotation.y = car.steer;
    }
    wheelSpin.rotation.z = car.steer * 4.5; // steering wheel turns more than the tyres

    const brake = car.braking || car.reversing;
    const tail = taillightLevels(night, brake);
    lensTail.emissiveIntensity = tail.lens;
    tailBarMat.emissiveIntensity = tail.bar;
    reverseMat.emissiveIntensity = car.reversing ? 1.6 : 0;
    // automatic headlights: 0 off, 1 full beams (driven by day/night + weather)
    const level = Math.max(0, Math.min(1, headlights));
    lensHead.emissiveIntensity = headlampEmissive(level);
    const led = projectorLedColor(level);
    ledWhite.color.setRGB(led[0], led[1], led[2]);
    // additive road wash following the road ahead (one draw call, no real lights / shadows)
    const wash = headlightBeamOpacity(level);
    const beamsOn = wash > 0.001;
    headBeam.visible = beamsOn;
    if (beamsOn) {
      headBeamMat.opacity = wash;
      updateHeadBeam(car);
    }
  }

  // Collapse the many small static parts (leds, fins, badges, trim, lamps, cockpit...) into
  // one mesh per material. The steering wheel is the only animated part under `inner`.
  root.updateMatrixWorld(true);
  mergeStaticMeshes(inner, (node) => node === wheelPivot);

  // ------------------------------------------------------------------ optional licensed GLB at assets/car.glb
  async function tryGlb() {
    try {
      const base = (import.meta.env && import.meta.env.BASE_URL) || './';
      const res = await fetch(`${base}assets/car.glb`);
      if (!res.ok) return;
      const buf = await res.arrayBuffer();
      if (String.fromCharCode(...new Uint8Array(buf, 0, 4)) !== 'glTF') return; // SPA fallback pages are not models
      const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
      const gltf = await new Promise((ok, fail) => new GLTFLoader().parse(buf, '', ok, fail));
      const model = gltf.scene;
      const box = new THREE.Box3().setFromObject(model);
      const size = box.getSize(new THREE.Vector3());
      const len = Math.max(size.x, size.z);
      const k = 4.5 / len;
      model.scale.setScalar(k);
      if (size.x > size.z) model.rotation.y = Math.PI / 2; // glTF cars face +Z; make the long axis run along Z
      model.rotation.y += Math.PI; // face -Z like the game car
      model.updateMatrixWorld(true);
      const b2 = new THREE.Box3().setFromObject(model);
      const c = b2.getCenter(new THREE.Vector3());
      model.position.set(-c.x, -b2.min.y - PIVOT_Y, -c.z);
      model.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
      for (const o of [...inner.children]) if (o !== eye && o !== wheelPivot) o.visible = false;
      eye.visible = true;
      for (const w of wheels) w.parent.visible = false;
      for (const o of root.children) if (o !== body && o !== blob) o.visible = false;
      body.add(model);
      usingGlb = true;
    } catch (e) {
      /* no model shipped: the procedural car stays */
    }
  }
  if (typeof fetch === 'function') tryGlb();

  return { root, update, setFirstPerson, eye, isFirstPerson: () => firstPerson, headlamps, tailGroups, mirrors };
}
