import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** Small deterministic PRNG so the world is identical on every run. */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function rand() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Merge several coloured parts into one geometry (colours baked as vertex colours).
 * parts: [{ geo: BufferGeometry, color: '#hex', matrix?: Matrix4 }]
 */
export function mergeColoured(parts) {
  const geos = parts.map(({ geo, color, matrix }) => {
    let g = geo.index ? geo.toNonIndexed() : geo.clone();
    if (matrix) g.applyMatrix4(matrix);
    g.deleteAttribute('uv');
    const c = new THREE.Color(color);
    const count = g.attributes.position.count;
    const arr = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) c.toArray(arr, i * 3);
    g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    return g;
  });
  return mergeGeometries(geos, false);
}

/**
 * Collapse the static meshes under `root` into one mesh per material (and attribute set).
 * Static scenery like petrol stations and the car body is authored as dozens of small
 * meshes for readability, but every mesh is a draw call; merging them cuts CPU overhead
 * dramatically while looking identical. `skip(node)` can exclude animated sub-trees.
 * Transparent materials and meshes with mismatched vertex attributes are left untouched.
 */
export function mergeStaticMeshes(root, skip = () => false) {
  root.updateMatrixWorld(true);
  const rootInv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const buckets = new Map();
  root.traverse((o) => {
    if (!o.isMesh || o.isInstancedMesh || o.isSkinnedMesh) return;
    if (!o.material || o.material.transparent) return;
    if (o.geometry.morphAttributes && Object.keys(o.geometry.morphAttributes).length) return;
    for (let p = o; p && p !== root; p = p.parent) if (skip(p)) return;
    const attrs = Object.keys(o.geometry.attributes).sort().join(',');
    const key = `${o.material.uuid}|${attrs}|${o.renderOrder}`;
    let b = buckets.get(key);
    if (!b) buckets.set(key, (b = []));
    b.push(o);
  });
  for (const list of buckets.values()) {
    if (list.length < 2) continue;
    const geos = [];
    for (const m of list) {
      const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
      g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(rootInv, m.matrixWorld));
      g.morphAttributes = {};
      geos.push(g);
    }
    const merged = mergeGeometries(geos, false);
    if (!merged) continue;
    const mesh = new THREE.Mesh(merged, list[0].material);
    mesh.castShadow = list.some((m) => m.castShadow);
    mesh.receiveShadow = list.some((m) => m.receiveShadow);
    mesh.renderOrder = list[0].renderOrder;
    mesh.frustumCulled = true;
    for (const m of list) if (m.parent) m.parent.remove(m);
    root.add(mesh);
  }
  return root;
}

/** Build an InstancedMesh from a list of {x,y,z,ry,sx,sy,sz,color?}. */
export function makeInstanced(geometry, material, items, { shadow = true, receive = false } = {}) {
  const mesh = new THREE.InstancedMesh(geometry, material, Math.max(1, items.length));
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const p = new THREE.Vector3();
  const s = new THREE.Vector3();
  const c = new THREE.Color();
  let hasColor = false;
  items.forEach((it, i) => {
    e.set(it.rx || 0, it.ry || 0, it.rz || 0, 'YXZ'); // yaw, then pitch (slopes), then roll
    q.setFromEuler(e);
    p.set(it.x, it.y || 0, it.z);
    s.set(it.sx ?? it.s ?? 1, it.sy ?? it.s ?? 1, it.sz ?? it.s ?? 1);
    m.compose(p, q, s);
    mesh.setMatrixAt(i, m);
    if (it.color) {
      c.set(it.color);
      mesh.setColorAt(i, c);
      hasColor = true;
    }
  });
  mesh.count = items.length;
  mesh.instanceMatrix.needsUpdate = true;
  if (hasColor && mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.castShadow = shadow;
  mesh.receiveShadow = receive;
  mesh.frustumCulled = false;
  return mesh;
}

/** Canvas-drawn sign texture (used for the fuel price board and district signs). */
export function makeSignTexture(lines, { bg = '#FFFFFF', fg = '#292D32', accent = '#E8A45B', w = 512, h = 256 } = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = accent;
  ctx.fillRect(0, 0, w, 18);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const n = lines.length;
  lines.forEach((line, i) => {
    const size = typeof line === 'string' ? (i === 0 ? 92 : 56) : line.size;
    const text = typeof line === 'string' ? line : line.text;
    ctx.fillStyle = i === 0 ? fg : fg;
    ctx.font = `600 ${size}px "Helvetica Neue", Helvetica, Arial, sans-serif`;
    ctx.fillText(text, w / 2, 18 + ((h - 18) * (i + 0.5)) / n);
  });
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

export function signMesh(lines, width, height, opts) {
  const tex = makeSignTexture(lines, { ...opts, w: 512, h: Math.round((512 * height) / width) });
  const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.8, side: THREE.DoubleSide });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, height), mat);
  mesh.castShadow = false;
  return mesh;
}

/** Convert station-local (lx, lz) to world coordinates (heading h, origin sx, sz). */
export function localToWorld(sx, sz, h, lx, lz) {
  const c = Math.cos(h);
  const s = Math.sin(h);
  return { x: sx + lx * c + lz * s, z: sz - lx * s + lz * c };
}
