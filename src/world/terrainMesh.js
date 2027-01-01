import * as THREE from 'three';
import { WORLD, terrainHeight, zoneWeights, aridity, gorge, fbm, smoothstep, lerp, clamp, LAKE_CX, LAKE_R, LAKE_DEPTH } from '../game/terrain.js';
import { nearestRoad } from '../game/route.js';
import { groundDetailPBR, waterPBR } from './textures.js';
import { applyAnimeShading } from './animeToon.js';

const NEAR_CELL = 7;
const FAR_CELL = 48;
const EDGE_FADE = 70; // near mesh sinks this far in over its last metres so the far mesh can meet it
const EDGE_DROP = 4;

// Vibrant Genshin-inspired anime countryside palette (no muddy browns or pure blacks)
const C = (h) => new THREE.Color(h);
const PAL = {
  lawn: C('#67ad48'),
  meadow: C('#84c253'),
  dryGrass: C('#b8c45e'),
  forestFloor: C('#3f7841'),
  alpine: C('#6da36c'),
  rock: C('#748394'),
  rockDark: C('#536378'),
  scree: C('#99a5b2'),
  snow: C('#f4f9ff'),
  steppe: C('#bfc26a'),
  sand: C('#e0cb96'),
  dune: C('#edd9aa'),
  riverbed: C('#8c969c'),
  verge: C('#a8a084'),
};

const tmp = new THREE.Color();
const out = new THREE.Color();

/** Natural ground colour at a point; ny = surface normal's y component. */
function groundColor(x, z, h, ny, target) {
  const w = zoneWeights(z);
  const patch = fbm(x * 0.012 + 40, z * 0.012 - 7, 3); // large colour patches
  const fine = fbm(x * 0.09, z * 0.09, 2);

  // green land: lawn in the city, meadow in the country, darker forest floor under trees
  target.copy(PAL.lawn).lerp(PAL.meadow, smoothstep(0.35, 0.65, patch));
  const forestness = clamp(w.country * 0.8 + w.mountain * 0.9, 0, 1) * smoothstep(0.35, 0.6, fbm(x * 0.006, z * 0.006 + 90, 3));
  target.lerp(PAL.forestFloor, forestness * 0.75);
  target.lerp(PAL.dryGrass, smoothstep(0.55, 0.85, patch) * (0.25 + w.country * 0.25));

  // mountains: alpine meadow with height, bare rock and scree above the tree line
  const alt = h;
  if (w.mountain > 0.01) {
    tmp.copy(PAL.alpine);
    target.lerp(tmp, smoothstep(140, 230, alt) * w.mountain);
  }
  const rockLine = lerp(1e9, 215, Math.max(w.mountain, 0.0)) ;
  const steep = smoothstep(0.9, 0.62, ny); // steeper than ~25 degrees -> rock
  const high = smoothstep(rockLine, rockLine + 90, alt) * w.mountain;
  let rockAmt = clamp(steep * (0.35 + 0.65 * Math.max(w.mountain, w.country * 0.4)) + high * 0.9, 0, 1);
  tmp.copy(PAL.rock).lerp(PAL.rockDark, fine * 0.8).lerp(PAL.scree, smoothstep(0.5, 0.2, ny) * 0.0 + smoothstep(0.7, 0.85, ny) * 0.35);
  target.lerp(tmp, rockAmt);
  // snow caps: on the high, not-too-steep ground
  const snowLine = 300 + (fine - 0.5) * 40;
  const snowAmt = smoothstep(snowLine, snowLine + 35, alt) * smoothstep(0.45, 0.72, ny + (fine - 0.5) * 0.12) * w.mountain;
  target.lerp(PAL.snow, snowAmt);

  // plains: steppe grading into sand and dunes
  const ar = aridity(z);
  if (ar > 0 || w.plains > 0) {
    tmp.copy(PAL.steppe).lerp(PAL.sand, smoothstep(0.1, 0.8, ar)).lerp(PAL.dune, smoothstep(0.45, 0.75, patch) * ar);
    target.lerp(tmp, clamp(w.plains * 1.1, 0, 1));
    target.lerp(PAL.rock, steep * w.plains * 0.5);
  }

  // dry gravel river bed in the gorge
  const g = gorge(x, z);
  if (g > 12) target.lerp(PAL.riverbed, smoothstep(12, 30, g) * 0.8);

  // dirt/gravel verge hugging the asphalt
  const hit = nearestRoad(x, z, 14, true);
  if (hit) target.lerp(PAL.verge, (1 - smoothstep(5.8, 12, hit.d)) * 0.9);

  // gentle brightness variation so no area looks flat
  const k = 0.9 + fine * 0.2;
  target.r *= k;
  target.g *= k;
  target.b *= k;
  return target;
}

function build(x0, x1, z0, z1, cell, { sink = null, detail } = {}) {
  const cols = Math.ceil((x1 - x0) / cell);
  const rows = Math.ceil((z1 - z0) / cell);
  const geo = new THREE.PlaneGeometry(cols * cell, rows * cell, cols, rows);
  geo.rotateX(-Math.PI / 2);
  geo.translate(x0 + (cols * cell) / 2, 0, z0 + (rows * cell) / 2);
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  const n = pos.count;
  for (let i = 0; i < n; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    let h = terrainHeight(x, z, true);
    if (sink) h = sink(x, z, h);
    pos.setY(i, h);
    uv.setXY(i, x / detail, z / detail);
  }
  geo.computeVertexNormals();
  const nrm = geo.attributes.normal;
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    groundColor(pos.getX(i), pos.getZ(i), pos.getY(i), nrm.getY(i), out);
    col[i * 3] = out.r;
    col[i * 3 + 1] = out.g;
    col[i * 3 + 2] = out.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.computeBoundingSphere();
  return geo;
}

/** Near (detailed) and far (to the horizon) landscape. */
export function createTerrain(opts = {}) {
  // Phones use a slightly coarser near mesh and horizon mesh: the road corridor is still
  // sampled flat across its full width (vertex colours/materials carry the crisp look),
  // while total terrain triangles drop by ~45% and the GPU vertex load follows.
  const mobile = !!opts.mobile;
  const NEAR_W = mobile ? 9 : NEAR_CELL;
  const FAR_W = mobile ? 64 : FAR_CELL;
  const group = new THREE.Group();
  const detailPBR = groundDetailPBR();
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    map: detailPBR.map,
    normalMap: detailPBR.normalMap,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughnessMap: detailPBR.roughnessMap,
    roughness: 1.0,
    metalness: 0,
    envMapIntensity: 0.35,
  });
  applyAnimeShading(mat, {
    shadowLift: 0.10,
    rimStrength: 0.02,
    stepStrength: 0.14,
    aerialStrength: 0.36,
    aerialColor: '#cae4f4',
    cacheKey: 'anime-terrain-near',
  });

  // near mesh: the playable rectangle, with its rim sinking out of sight
  const nx0 = WORLD.xMin - 20, nx1 = WORLD.xMax + 20, nz0 = WORLD.zEnd - 20, nz1 = WORLD.zStart + 20;
  const edgeDist = (x, z) => Math.min(x - nx0, nx1 - x, z - nz0, nz1 - z);
  const near = new THREE.Mesh(
    build(nx0, nx1, nz0, nz1, NEAR_W, {
      detail: 12,
      sink: (x, z, h) => h - EDGE_DROP * (1 - smoothstep(0, EDGE_FADE, edgeDist(x, z))),
    }),
    mat
  );
  near.receiveShadow = true;
  near.castShadow = false;
  near.name = 'terrain-near';
  group.add(near);

  // far mesh: huge and coarse; lies a little under the near mesh where they overlap.
  // Inside the near mesh's playable rectangle it is redundant, and 48 m triangles are
  // far too coarse to follow the road cuts and bends: left near the surface they would
  // bridge across the road corridor and bury the carriageway under hillside. Sink it
  // hundreds of metres down once we are safely inside the near mesh edge (the first
  // metres still meet the near mesh's faded rim, and it rises back to true terrain
  // outside the rectangle), so it can only ever be seen on the distant horizon.
  const F = 3400;
  const FAR_HIDE_DEPTH = 300;
  const farGeoSink = (x, z, h) => {
    const dx = Math.max(nx0 - x, 0, x - nx1);
    const dz = Math.max(nz0 - z, 0, z - nz1);
    const out = Math.hypot(dx, dz);
    const inside = Math.min(x - nx0, nx1 - x, z - nz0, nz1 - z);
    const hide = FAR_HIDE_DEPTH * smoothstep(30, 100, inside);
    return h - EDGE_DROP - 0.4 - hide + (EDGE_DROP + 0.4) * smoothstep(0, 140, out);
  };
  const farMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    map: detailPBR.map,
    roughnessMap: detailPBR.roughnessMap,
    roughness: 1.0,
    metalness: 0,
    envMapIntensity: 0.28,
  });
  applyAnimeShading(farMat, {
    shadowLift: 0.12,
    rimStrength: 0.02,
    stepStrength: 0.14,
    aerialStrength: 0.52,
    aerialColor: '#cfe6f6',
    cacheKey: 'anime-terrain-far',
  });
  const far = new THREE.Mesh(
    build(-F, F, nz0 - F, nz1 + F * 0.3, FAR_W, { detail: 48, sink: farGeoSink }),
    farMat
  );
  far.receiveShadow = false;
  far.name = 'terrain-far';
  group.add(far);

  // ---- crystal anime turquoise lake surface with animated ripple normals ----
  let updateWater = () => {};
  {
    const lakeGeo = new THREE.CircleGeometry(LAKE_R, 48);
    lakeGeo.rotateX(-Math.PI / 2);
    const waves = waterPBR();
    const waveN = waves.normalMap;
    waveN.repeat.set(5, 5);
    const waveN2 = waveN.clone();
    waveN2.repeat.set(2.6, 2.6);
    waveN2.needsUpdate = true;
    // Opaque-ish standard material: a transmissive (MeshPhysicalMaterial with transmission > 0)
    // surface makes Three.js re-render the whole scene into a transmission buffer every frame.
    const waterMat = new THREE.MeshStandardMaterial({
      color: '#2fb1d4', metalness: 0.08, roughness: 0.42, roughnessMap: waves.roughnessMap,
      normalMap: waveN, normalScale: new THREE.Vector2(0.7, 0.7),
      transparent: true, opacity: 0.9, envMapIntensity: 1.1,
      depthWrite: false,
    });
    const water = new THREE.Mesh(lakeGeo, waterMat);
    water.position.set(LAKE_CX, terrainHeight(LAKE_CX, -1300) + 0.4, -1300);
    water.receiveShadow = false;
    water.renderOrder = 1;
    water.name = 'lake';
    water.userData.noAO = true; // transparent water surface: keep out of the AO G-buffer
    group.add(water);
    // gentle wind-driven drift of the two ripple layers in slightly different directions
    updateWater = (dt) => {
      waveN.offset.x += dt * 0.010;
      waveN.offset.y += dt * 0.006;
      waveN2.offset.x -= dt * 0.006;
      waveN2.offset.y += dt * 0.011;
    };
  }

  return { group, update: (dt) => { if (dt > 0) updateWater(Math.min(dt, 0.1)); } };
}
