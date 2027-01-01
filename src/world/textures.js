// Procedural textures drawn to canvases at start-up (no image files needed).
// Everything that tiles is built from wrap-around value noise so seams never show.

import * as THREE from 'three';
import { mulberry32 } from './utils.js';

// Mobile-only texture budget. Phones render on small screens with modest GPUs, so the
// procedural detail sets are generated at half resolution and with light anisotropic
// filtering. Desktop stays at scale 1 / full anisotropy (identical to before).
let texScale = 1;
let maxAniso = 16;

/** Configure procedural texture resolution. Call once before building the world. */
export function setTextureQuality(mobile = false) {
  texScale = mobile ? 0.5 : 1;
  maxAniso = mobile ? 2 : 16;
}

/** Scaled texture resolution (rounded to a sane minimum, powers of two for mipmaps). */
function texSize(n) {
  return Math.max(64, Math.round(n * texScale));
}

/** Apply anisotropic filtering, capped to the active (mobile-aware) budget. */
export function capAnisotropy(tex, aniso = 8) {
  tex.anisotropy = Math.min(aniso, maxAniso);
  return tex;
}

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')];
}

function texture(c, { repeat = true, srgb = true, aniso = 8 } = {}) {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) {
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
  }
  return capAnisotropy(t, aniso);
}

/** Tileable value-noise field, values 0..1, size x size. */
function tileNoise(size, cells, seed) {
  const rand = mulberry32(seed);
  const n = cells;
  const lat = new Float32Array(n * n);
  for (let i = 0; i < lat.length; i++) lat[i] = rand();
  const out = new Float32Array(size * size);
  const q = (t) => t * t * t * (t * (t * 6 - 15) + 10);
  for (let y = 0; y < size; y++) {
    const fy = (y / size) * n;
    const y0 = Math.floor(fy) % n, y1 = (y0 + 1) % n, ty = q(fy - Math.floor(fy));
    for (let x = 0; x < size; x++) {
      const fx = (x / size) * n;
      const x0 = Math.floor(fx) % n, x1 = (x0 + 1) % n, tx = q(fx - Math.floor(fx));
      const a = lat[y0 * n + x0], b = lat[y0 * n + x1], c = lat[y1 * n + x0], d = lat[y1 * n + x1];
      out[y * size + x] = a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty;
    }
  }
  return out;
}

/** Anisotropic tileable value noise (different cell counts along x and y). */
function tileNoiseXY(size, cellsX, cellsY, seed) {
  const rand = mulberry32(seed);
  const lat = new Float32Array(cellsX * cellsY);
  for (let i = 0; i < lat.length; i++) lat[i] = rand();
  const out = new Float32Array(size * size);
  const q = (t) => t * t * (3 - 2 * t);
  for (let y = 0; y < size; y++) {
    const fy = (y / size) * cellsY;
    const y0 = Math.floor(fy) % cellsY, y1 = (y0 + 1) % cellsY, ty = q(fy - Math.floor(fy));
    for (let x = 0; x < size; x++) {
      const fx = (x / size) * cellsX;
      const x0 = Math.floor(fx) % cellsX, x1 = (x0 + 1) % cellsX, tx = q(fx - Math.floor(fx));
      const a = lat[y0 * cellsX + x0], b = lat[y0 * cellsX + x1], c = lat[y1 * cellsX + x0], d = lat[y1 * cellsX + x1];
      out[y * size + x] = a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty;
    }
  }
  return out;
}

function fbmField(size, seed, cellsList = [4, 8, 16, 32, 64], gain = 0.55) {
  const out = new Float32Array(size * size);
  let amp = 1, norm = 0;
  cellsList.forEach((cells, k) => {
    const f = tileNoise(size, cells, seed + k * 101);
    for (let i = 0; i < out.length; i++) out[i] += f[i] * amp;
    norm += amp;
    amp *= gain;
  });
  for (let i = 0; i < out.length; i++) out[i] /= norm;
  return out;
}

/** Convert a tileable height field (0..1, size x size) into a tangent-space normal map DataTexture. */
export function heightFieldToNormalTexture(height, size, strength = 2.0, { repeat = true, aniso = 8 } = {}) {
  const data = new Uint8Array(size * size * 4);
  const at = (x, y) => height[((y + size) % size) * size + ((x + size) % size)];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // Sobel gradient for smooth, artifact-free normals
      const tl = at(x - 1, y - 1), t = at(x, y - 1), tr = at(x + 1, y - 1);
      const l = at(x - 1, y), r = at(x + 1, y);
      const bl = at(x - 1, y + 1), b = at(x, y + 1), br = at(x + 1, y + 1);
      const dx = (tr + 2 * r + br - (tl + 2 * l + bl)) * strength;
      const dy = (bl + 2 * b + br - (tl + 2 * t + tr)) * strength;
      const dz = 1.0;
      const invLen = 1.0 / Math.hypot(dx, dy, dz);
      const i = (y * size + x) * 4;
      data[i] = Math.round((-dx * invLen * 0.5 + 0.5) * 255);
      data[i + 1] = Math.round((-dy * invLen * 0.5 + 0.5) * 255);
      data[i + 2] = Math.round((dz * invLen * 0.5 + 0.5) * 255);
      data[i + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.colorSpace = THREE.NoColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  if (repeat) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
  }
  capAnisotropy(tex, aniso);
  tex.needsUpdate = true;
  return tex;
}

/** Convert a tileable roughness field (0..1, size x size) into a linear DataTexture. */
export function scalarFieldToRoughnessTexture(values, size, { repeat = true, aniso = 8 } = {}) {
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    const v = Math.max(0, Math.min(255, Math.round(values[i] * 255)));
    const o = i * 4;
    data[o] = v;
    data[o + 1] = v;
    data[o + 2] = v;
    data[o + 3] = 255;
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.colorSpace = THREE.NoColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  if (repeat) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
  }
  capAnisotropy(tex, aniso);
  tex.needsUpdate = true;
  return tex;
}

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

// ------------------------------------------------------------------ asphalt
/**
 * One texture covers the full 10 m of road width (u) and 8 m of road length (v).
 * style: 'white' (dashed white centre line) or 'yellow' (solid double yellow).
 * Lateral metres -> u:  u = (lat + 5) / 10.
 */
export function asphaltTexture(style = 'white') {
  const W = 1024, H = 1024;
  const [c, g] = canvas(W, H);
  const seed = style === 'white' ? 17 : 31;
  const rnd = mulberry32(seed + 71); // deterministic flecks for the paint wear and tyre marks
  const mxPos = (lat) => ((lat + 5) / 10) * W;
  // Low-frequency tonal patches + mid-frequency aggregate mottling + fine stone grain
  const macro = fbmField(128, seed, [2, 4, 8], 0.5);
  const mid = fbmField(256, seed + 3, [8, 16, 32], 0.55);
  const stone = tileNoise(512, 128, seed + 7);
  const grain = tileNoise(1024, 512, seed + 11);
  const img = g.createImageData(W, H);
  for (let y = 0; y < H; y++) {
    const my = (y >> 3) & 127;
    const dy = (y >> 2) & 255;
    for (let x = 0; x < W; x++) {
      const mx = (x >> 3) & 127;
      const dx = (x >> 2) & 255;
      const mb = macro[my * 128 + mx];
      const md = mid[dy * 256 + dx];
      const st = stone[((y >> 1) & 255) * 256 + ((x >> 1) & 255)];
      const gr = grain[y * 1024 + x];
      const lat = (x / W) * 10 - 5;
      // Asphalt base with realistic mottled aggregate
      let v = 113 + (mb - 0.5) * 15 + (md - 0.5) * 11 + (st - 0.5) * 12 + (gr - 0.5) * 8;
      // Wheel tracks: polished, slightly darker ribbons where tyres run
      const track = Math.exp(-Math.pow((Math.abs(lat) - 1.72) / 0.72, 2));
      v -= track * 8.5;
      v += Math.exp(-Math.pow(lat / 0.55, 2)) * 2.0; // lighter oily centre strip fleck
      const absLat = Math.abs(lat);
      // Faded shoulder band and lighter dusty gutter strip near the curb
      if (absLat > 4.02 && absLat <= 4.62) v += 8;
      if (absLat > 4.62) v += 17;
      if (absLat > 3.62 && absLat <= 4.02) v -= 2.5;
      const i = (y * W + x) * 4;
      // Tiny warm/cool aggregate sparks so the stone does not read as flat grey
      const spark = (gr - 0.5) * 7 + (st - 0.5) * 3;
      img.data[i] = clamp(v * 1.015 + spark, 0, 255);
      img.data[i + 1] = clamp(v, 0, 255);
      img.data[i + 2] = clamp(v * 0.985 - spark * 0.4, 0, 255);
      img.data[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);

  // Tyre scrub marks: soft, dark rubber streaks where traffic brakes and turns,
  // with a slightly lighter scuffed core so they read as rubber rather than paint.
  for (let k = 0; k < 10; k++) {
    const lane = k % 2 ? -1.72 : 1.72;
    const x0 = mxPos(lane + (rnd() - 0.5) * 1.1);
    const y0 = rnd() * H;
    const len = 140 + rnd() * 260;
    const drift = (rnd() - 0.5) * 26;
    const wdt = 5 + rnd() * 7;
    g.save();
    g.lineCap = 'round';
    for (let pass = 0; pass < 2; pass++) {
      g.strokeStyle = pass === 0 ? `rgba(22,22,24,${0.10 + rnd() * 0.07})` : `rgba(42,42,44,${0.06 + rnd() * 0.05})`;
      g.lineWidth = wdt - pass * 3;
      g.beginPath();
      g.moveTo(x0 + pass * 1.5, y0);
      g.bezierCurveTo(x0 + drift * 0.4 + pass, y0 + len * 0.35, x0 + drift + pass, y0 + len * 0.7, x0 + drift * 1.4 + pass, y0 + len);
      g.stroke();
    }
    g.restore();
  }

  // Sealed tar snakes, hairline cracks and their little branches (tileable: wrap in Y)
  const rndC = mulberry32(seed + 53);
  g.lineCap = 'round';
  for (let k = 0; k < 20; k++) {
    let x = 60 + rndC() * (W - 120);
    let y = rndC() * H;
    const len = 50 + rndC() * 150;
    const dark = rndC() < 0.62;
    g.strokeStyle = dark ? `rgba(24,26,30,${0.20 + rndC() * 0.14})` : `rgba(178,178,174,${0.06 + rndC() * 0.06})`;
    g.lineWidth = 1.2 + rndC() * 2.4;
    g.beginPath();
    g.moveTo(x, y);
    const pts = [];
    for (let s = 0; s < len; s += 10) {
      x += (rndC() - 0.5) * 18;
      y += 7 + rndC() * 8;
      pts.push([x, y]);
      g.lineTo(x, y);
    }
    g.stroke();
    // hairline side branches off a few cracks
    if (dark && pts.length > 4) {
      const nb = 1 + Math.floor(rndC() * 2);
      for (let b = 0; b < nb; b++) {
        const p = pts[2 + Math.floor(rndC() * (pts.length - 3))];
        g.strokeStyle = `rgba(26,28,32,${0.12 + rndC() * 0.12})`;
        g.lineWidth = 0.8 + rndC() * 1.2;
        g.beginPath();
        g.moveTo(p[0], p[1]);
        g.lineTo(p[0] + (rndC() - 0.5) * 44, p[1] + 10 + rndC() * 26);
        g.stroke();
      }
    }
  }
  // Slightly darker patched repair rectangles with soft translucency and a crisp seam
  for (let k = 0; k < 4; k++) {
    const px = 60 + rndC() * (W - 300), py = rndC() * H, pw = 120 + rndC() * 170, ph = 90 + rndC() * 170;
    g.fillStyle = `rgba(24,26,30,${0.05 + rndC() * 0.04})`;
    g.fillRect(px, py, pw, ph);
    g.fillRect(px, py - H, pw, ph);
    g.strokeStyle = 'rgba(20,22,26,0.28)'; g.lineWidth = 2;
    g.strokeRect(px, py, pw, ph);
    g.strokeRect(px, py - H, pw, ph);
  }
  // A couple of dark oil drips down the lane centres
  for (let k = 0; k < 14; k++) {
    const lx = mxPos((rndC() < 0.5 ? -1 : 1) * (0.4 + rndC() * 2.2));
    const ly = rndC() * H;
    const lg = g.createRadialGradient(lx, ly, 0, lx, ly, 10 + rndC() * 12);
    lg.addColorStop(0, 'rgba(18,18,20,0.25)'); lg.addColorStop(1, 'rgba(18,18,20,0)');
    g.fillStyle = lg; g.fillRect(lx - 26, ly - 26, 52, 52);
  }

  // Gutter drainage seams along the road edge
  g.fillStyle = 'rgba(64,68,74,0.5)';
  g.fillRect(mxPos(-4.65), 0, 3, H);
  g.fillRect(mxPos(4.63), 0, 3, H);
  g.fillStyle = 'rgba(205,205,200,0.12)';
  g.fillRect(mxPos(-4.65) + 3, 0, 2, H);
  g.fillRect(mxPos(4.63) + 3, 0, 2, H);

  // Crisp lane markings (warm-white paint, slightly worn edges)
  const line = (lat, widthM, color, y0 = 0, y1 = H) => {
    g.fillStyle = color;
    g.fillRect(mxPos(lat) - (widthM / 2) * (W / 10), y0, widthM * (W / 10), y1 - y0);
  };
  const white = 'rgba(242,240,232,0.96)';
  const yellow = 'rgba(241,190,58,0.96)';
  line(-3.88, 0.16, white);
  line(3.88, 0.16, white);
  if (style === 'white') {
    const dash = (3.2 / 8) * H;
    line(0, 0.15, white, 0, dash);
  } else {
    line(-0.105, 0.11, yellow);
    line(0.105, 0.11, yellow);
  }
  // Paint wear: tiny translucent asphalt flecks over the painted lines
  const fleck = (lat, widthM, y0, y1) => {
    const x0 = mxPos(lat) - (widthM / 2) * (W / 10);
    const w = widthM * (W / 10);
    for (let k = 0; k < 90; k++) {
      const fx = x0 + rnd() * w, fy = y0 + rnd() * (y1 - y0);
      g.fillStyle = `rgba(92,94,96,${0.10 + rnd() * 0.16})`;
      g.fillRect(fx, fy, 1 + rnd() * 3, 1 + rnd() * 4);
    }
  };
  fleck(-3.88, 0.16, 0, H);
  fleck(3.88, 0.16, 0, H);
  if (style === 'white') fleck(0, 0.15, 0, (3.2 / 8) * H);
  else { fleck(-0.105, 0.11, 0, H); fleck(0.105, 0.11, 0, H); }
  return texture(c, { aniso: 16 });
}

// ------------------------------------------------------- generic detail map
/** Natural ground micro-detail (grass/soil mottling, mean ~0.86 so vertex colours stay vibrant). */
export function groundDetailTexture() {
  const S = texSize(512);
  const [c, g] = canvas(S, S);
  const f = fbmField(S, 5, [3, 6, 12, 24], 0.55);
  const f2 = fbmField(S, 23, [32, 64, 128], 0.6);
  const f3 = tileNoise(S, 128, 77);
  const img = g.createImageData(S, S);
  for (let i = 0; i < S * S; i++) {
    const v = 218 + (f[i] - 0.5) * 44 + (f2[i] - 0.5) * 34 + (f3[i] - 0.5) * 20;
    const warm = (f[i] - 0.5) * 10;
    img.data[i * 4] = clamp(v + warm, 160, 255);
    img.data[i * 4 + 1] = clamp(v + 2, 160, 255);
    img.data[i * 4 + 2] = clamp(v - warm * 0.8 - 2, 160, 255);
    img.data[i * 4 + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  // sparse pebble/soil flecks
  const rnd = mulberry32(311);
  for (let k = 0; k < 520; k++) {
    const x = rnd() * S, y = rnd() * S, r = 0.8 + rnd() * 1.8;
    g.fillStyle = rnd() < 0.55 ? `rgba(70,64,48,${0.10 + rnd() * 0.12})` : `rgba(255,250,225,${0.08 + rnd() * 0.10})`;
    g.beginPath(); g.ellipse(x, y, r * 1.4, r, rnd() * 3, 0, 6.283); g.fill();
  }
  return texture(c, { aniso: 8 });
}

export function concreteTexture() {
  const S = texSize(512);
  const [c, g] = canvas(S, S);
  const f = fbmField(S, 3, [4, 8, 16, 32], 0.48);
  const sp = tileNoise(S, 128, 61);
  const rand = mulberry32(8);
  const N = 4; // 4x4 interlocking Japanese concrete paving slabs per 4 m tile
  const step = S / N;
  // Soft warm sandstone-grey base
  const img = g.createImageData(S, S);
  for (let i = 0; i < S * S; i++) {
    const v = 196 + (f[i] - 0.5) * 20 + (sp[i] - 0.5) * 12;
    img.data[i * 4] = clamp(v * 1.015, 0, 255);
    img.data[i * 4 + 1] = clamp(v * 0.99, 0, 255);
    img.data[i * 4 + 2] = clamp(v * 0.95, 0, 255);
    img.data[i * 4 + 3] = 255;
  }
  g.putImageData(img, 0, 0);

  // Subtle individual slab colour variation + rain staining toward the joints
  for (let gy = 0; gy < N; gy++) {
    for (let gx = 0; gx < N; gx++) {
      const tint = Math.round((rand() - 0.5) * 16);
      g.fillStyle = tint >= 0 ? `rgba(255,250,240,${tint / 255})` : `rgba(110,104,96,${-tint / 255})`;
      g.fillRect(gx * step + 3, gy * step + 3, step - 6, step - 6);
      // Soft inner shadow hugging the joint
      g.strokeStyle = 'rgba(84,80,72,0.10)';
      g.lineWidth = 8;
      g.strokeRect(gx * step + 6, gy * step + 6, step - 12, step - 12);
    }
  }
  // Crisp clean bevelled paving joints
  g.strokeStyle = 'rgba(104,100,92,0.52)';
  g.lineWidth = 4;
  for (let k = 0; k <= N; k++) {
    const p = k * step;
    g.beginPath(); g.moveTo(p, 0); g.lineTo(p, S); g.stroke();
    g.beginPath(); g.moveTo(0, p); g.lineTo(S, p); g.stroke();
  }
  // Sunlit highlight on inner top-left edges of each slab
  g.strokeStyle = 'rgba(255,252,244,0.42)';
  g.lineWidth = 2.5;
  for (let gy = 0; gy < N; gy++) {
    for (let gx = 0; gx < N; gx++) {
      g.beginPath();
      g.moveTo(gx * step + 5, (gy + 1) * step - 5);
      g.lineTo(gx * step + 5, gy * step + 5);
      g.lineTo((gx + 1) * step - 5, gy * step + 5);
      g.stroke();
    }
  }
  return texture(c, { aniso: 8 });
}

// ------------------------------------------------------------------ bark
function barkFields(S = 512) {
  // Stretched vertical noise layers make believable furrowed bark
  const a = tileNoiseXY(S, 40, 5, 41);
  const b = tileNoiseXY(S, 18, 3, 73);
  const c = tileNoiseXY(S, 96, 12, 97);
  const h = new Float32Array(S * S);
  for (let i = 0; i < S * S; i++) {
    // ridges: 1 = raised plate, 0 = deep fissure
    let v = a[i] * 0.50 + b[i] * 0.34 + c[i] * 0.16;
    v = clamp((v - 0.28) * 2.1, 0, 1);
    h[i] = v;
  }
  return { h, a, c };
}

export function barkTexture() {
  const S = texSize(512);
  const [c, g] = canvas(S, S);
  const { h, c: fine } = barkFields(S);
  const lichen = fbmField(S, 211, [6, 12, 24], 0.5);
  const img = g.createImageData(S, S);
  for (let i = 0; i < S * S; i++) {
    const t = h[i];
    // dark fissure -> warm sunlit plate
    let r = 46 + t * 96, gg = 34 + t * 78, b = 26 + t * 60;
    const lich = clamp((lichen[i] - 0.60) * 5.5, 0, 1) * (0.35 + 0.65 * t);
    r += lich * 28; gg += lich * 44; b += lich * 20;
    const grain = (fine[i] - 0.5) * 14;
    img.data[i * 4] = clamp(r + grain, 0, 255);
    img.data[i * 4 + 1] = clamp(gg + grain * 0.8, 0, 255);
    img.data[i * 4 + 2] = clamp(b + grain * 0.6, 0, 255);
    img.data[i * 4 + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  // horizontal flecks / lenticels
  const rnd = mulberry32(4);
  for (let k = 0; k < 150; k++) {
    const x = rnd() * S, y = rnd() * S, w = 4 + rnd() * 14;
    g.fillStyle = `rgba(28,20,14,${0.16 + rnd() * 0.18})`;
    g.fillRect(x, y, w, 1.5 + rnd());
  }
  return texture(c, { aniso: 8 });
}

/** Bark PBR set: map + normal + roughness. */
export function barkPBR() {
  const map = barkTexture();
  const S = texSize(512);
  const { h, c: fine } = barkFields(S);
  const height = new Float32Array(S * S);
  const rough = new Float32Array(S * S);
  for (let i = 0; i < S * S; i++) {
    height[i] = h[i] * 0.85 + fine[i] * 0.15;
    rough[i] = 0.96 - h[i] * 0.12;
  }
  const normalMap = heightFieldToNormalTexture(height, S, 3.2, { aniso: 8 });
  const roughnessMap = scalarFieldToRoughnessTexture(rough, S, { aniso: 8 });
  return { map, normalMap, roughnessMap };
}

// ------------------------------------------------------------- foliage cards
function leafShape(g, x, y, len, wid, ang, fill, vein, veinAlpha = 0.4) {
  g.save();
  g.translate(x, y);
  g.rotate(ang);
  g.beginPath();
  g.moveTo(0, 0);
  g.bezierCurveTo(wid, len * 0.2, wid * 0.85, len * 0.78, 0, len);
  g.bezierCurveTo(-wid * 0.85, len * 0.78, -wid, len * 0.2, 0, 0);
  g.fillStyle = fill;
  g.fill();
  g.strokeStyle = vein;
  g.globalAlpha = veinAlpha;
  g.lineWidth = Math.max(0.6, len * 0.03);
  g.beginPath();
  g.moveTo(0, len * 0.06);
  g.quadraticCurveTo(wid * 0.08, len * 0.5, 0, len * 0.92);
  g.stroke();
  g.globalAlpha = 1;
  g.restore();
}

/** Leaf spray: thousands of painterly leaves clustered on twigs with a ragged, transparent silhouette. */
export function leafClusterTexture() {
  const S = 512; // drawing coordinate space (all sizes below are in these units)
  const RES = texSize(1024); // crisp raster resolution for close-up canopies (half on phones)
  const [c, g] = canvas(RES, RES);
  g.scale(RES / S, RES / S);
  const rand = mulberry32(21);

  // A few dark twigs/branchlets radiating through the cluster
  g.lineCap = 'round';
  for (let k = 0; k < 7; k++) {
    const a = -Math.PI * 0.5 + (k - 3) * 0.5 + (rand() - 0.5) * 0.25;
    const len = S * (0.24 + rand() * 0.16);
    g.strokeStyle = `rgba(58,46,32,${0.55 + rand() * 0.25})`;
    g.lineWidth = 5.5 - k * 0.3;
    g.beginPath();
    g.moveTo(S * 0.5 + (rand() - 0.5) * 30, S * 0.56);
    const mx = S * 0.5 + Math.cos(a) * len * 0.55 + (rand() - 0.5) * 26;
    const my = S * 0.54 + Math.sin(a) * len * 0.55;
    g.quadraticCurveTo(mx, my, S * 0.5 + Math.cos(a) * len, S * 0.54 + Math.sin(a) * len);
    g.stroke();
  }

  // Ragged organic silhouette: radius varies strongly with angle so card corners stay empty
  const lobes = [0.0, 0.9, 1.9, 2.8, 3.7, 4.6, 5.4].map(() => rand());
  const radiusAt = (a) => {
    let r = 0;
    for (let i = 0; i < lobes.length; i++) r += Math.sin(a * (2 + i * 0.42) + lobes[i] * 6.283) * (0.11 / (1 + i * 0.35));
    return clamp(1 + r, 0.72, 1.22);
  };

  // back-to-front painterly layers: deep forest shade -> vibrant mid -> sunlit crown
  const layers = [
    { count: 190, rad: 0.375, yOff: 16, sizeMin: 20, sizeMax: 36, hueMin: 122, hueMax: 152, satMin: 30, satMax: 44, ligMin: 19, ligMax: 28, start: 0.0 },
    { count: 220, rad: 0.365, yOff: 2, sizeMin: 18, sizeMax: 33, hueMin: 100, hueMax: 132, satMin: 36, satMax: 52, ligMin: 27, ligMax: 39, start: 0.0 },
    { count: 180, rad: 0.335, yOff: -14, sizeMin: 16, sizeMax: 30, hueMin: 82, hueMax: 112, satMin: 42, satMax: 58, ligMin: 36, ligMax: 50, start: 0.05 },
    { count: 105, rad: 0.29, yOff: -28, sizeMin: 14, sizeMax: 26, hueMin: 70, hueMax: 98, satMin: 46, satMax: 60, ligMin: 42, ligMax: 52, start: 0.32 },
  ];
  for (const L of layers) {
    for (let i = 0; i < L.count; i++) {
      // bias leaves toward the upper crown so the light comes from above
      let a = rand() * Math.PI * 2;
      const upBias = Math.sin(a) < 0 ? 1 : 1 - L.start * 1.5;
      if (rand() > upBias) a = -Math.abs(Math.sin(a)) < 0 ? a + Math.PI : a;
      let r = Math.pow(rand(), 0.55) * S * L.rad * radiusAt(a);
      const len = L.sizeMin + rand() * (L.sizeMax - L.sizeMin);
      // keep every leaf fully inside the card: clipped leaves would draw hard straight card edges
      r = Math.min(r, S * 0.5 - 6 - len - Math.abs(L.yOff));
      const x = S / 2 + Math.cos(a) * r;
      const y = S / 2 + Math.sin(a) * r * 0.9 + L.yOff;
      const wid = len * (0.5 + rand() * 0.3);
      const hue = L.hueMin + rand() * (L.hueMax - L.hueMin);
      const sat = L.satMin + rand() * (L.satMax - L.satMin);
      const lig = L.ligMin + rand() * (L.ligMax - L.ligMin);
      const ang = rand() * Math.PI * 2;
      const x2 = x + Math.cos(ang) * len, y2 = y + Math.sin(ang) * len;
      const grd = g.createLinearGradient(x, y, x2, y2);
      grd.addColorStop(0, `hsl(${hue - 6},${sat}%,${Math.max(10, lig - 7)}%)`);
      grd.addColorStop(1, `hsl(${hue + 4},${sat + 4}%,${lig + 5}%)`);
      leafShape(g, x, y, len, wid, ang, grd, `hsl(${hue - 10},${sat}%,${Math.min(64, lig + 12)}%)`, 0.4);
    }
  }
  // Sunlit crown leaves: same natural green range and fully opaque. (They used to be a separate
  // near-white 62–70 % lightness layer; once the card was small those pale texels survived
  // mipmapping as isolated specks that twinkled against the dark canopy.)
  for (let i = 0; i < 24; i++) {
    const a = -Math.PI * 0.5 + (rand() - 0.5) * 2.4;
    const r = Math.pow(rand(), 0.6) * S * 0.31;
    const x = S / 2 + Math.cos(a) * r, y = S / 2 + Math.sin(a) * r * 0.9 - 12;
    const len = 11 + rand() * 12;
    const hue = 76 + rand() * 18;
    leafShape(g, x, y, len, len * 0.55, rand() * 6.283, `hsl(${hue},54%,${45 + rand() * 7}%)`, `hsl(${hue - 8},50%,${53 + rand() * 5}%)`, 0.4);
  }
  return texture(c, { repeat: false, aniso: 8 });
}

/** Japanese sakura (cherry blossom) spray: layered pink-white blossom clusters on dark twigs. */
export function sakuraClusterTexture() {
  const S = 512; // drawing coordinate space
  const RES = texSize(1024); // crisp raster resolution so nearby blossoms stay smooth (half on phones)
  const [c, g] = canvas(RES, RES);
  g.scale(RES / S, RES / S);
  const rand = mulberry32(88);

  // dark cherry twigs
  g.lineCap = 'round';
  for (let k = 0; k < 7; k++) {
    const a = -Math.PI * 0.5 + (k - 3) * 0.55 + (rand() - 0.5) * 0.3;
    const len = S * (0.25 + rand() * 0.16);
    g.strokeStyle = `rgba(64,44,44,${0.6 + rand() * 0.25})`;
    g.lineWidth = 5 - k * 0.25;
    g.beginPath();
    g.moveTo(S * 0.5 + (rand() - 0.5) * 20, S * 0.54);
    g.quadraticCurveTo(S * 0.5 + Math.cos(a) * len * 0.5 + (rand() - 0.5) * 30, S * 0.52 + Math.sin(a) * len * 0.5, S * 0.5 + Math.cos(a) * len, S * 0.52 + Math.sin(a) * len);
    g.stroke();
  }
  const lobes = [0.2, 1.3, 2.4, 3.3, 4.2, 5.1].map(() => rand());
  const radiusAt = (a) => {
    let r = 0;
    for (let i = 0; i < lobes.length; i++) r += Math.sin(a * (2 + i * 0.5) + lobes[i] * 6.283) * (0.12 / (1 + i * 0.35));
    return clamp(1 + r, 0.70, 1.22);
  };

  const blossom = (x, y, rad, hue, sat, lig, alpha) => {
    g.globalAlpha = alpha;
    for (let p = 0; p < 5; p++) {
      const pa = (p / 5) * Math.PI * 2 + rand() * 0.5;
      const px = x + Math.cos(pa) * rad * 0.52, py = y + Math.sin(pa) * rad * 0.52;
      const grd = g.createRadialGradient(px, py, rad * 0.05, px, py, rad * 0.62);
      grd.addColorStop(0, `hsl(${hue - 4},${sat}%,${Math.min(88, lig + 9)}%)`);
      grd.addColorStop(0.7, `hsl(${hue},${sat}%,${lig}%)`);
      grd.addColorStop(1, `hsl(${hue + 6},${sat + 6}%,${Math.max(30, lig - 10)}%)`);
      g.fillStyle = grd;
      g.beginPath();
      g.ellipse(px, py, rad * 0.56, rad * 0.4, pa, 0, Math.PI * 2);
      g.fill();
    }
    // warm stamen dot (kept dim and small: a bright pin-prick here aliases into a white speck)
    g.fillStyle = `rgba(196,92,110,${0.7 * alpha})`;
    g.beginPath(); g.arc(x, y, rad * 0.2, 0, Math.PI * 2); g.fill();
    g.fillStyle = `rgba(236,196,120,${0.6 * alpha})`;
    g.beginPath(); g.arc(x, y, rad * 0.075, 0, Math.PI * 2); g.fill();
    g.globalAlpha = 1;
  };

  const layers = [
    { count: 82, rad: 0.375, yOff: 14, rMin: 17, rMax: 27, hueMin: 330, hueMax: 344, sat: 46, lig: 60, alpha: 0.95 },
    { count: 96, rad: 0.36, yOff: 0, rMin: 14, rMax: 23, hueMin: 336, hueMax: 350, sat: 58, lig: 69, alpha: 0.97 },
    { count: 78, rad: 0.325, yOff: -14, rMin: 11, rMax: 19, hueMin: 342, hueMax: 356, sat: 62, lig: 76, alpha: 1 },
  ];
  for (const L of layers) {
    for (let i = 0; i < L.count; i++) {
      const a = rand() * Math.PI * 2;
      const rad = L.rMin + rand() * (L.rMax - L.rMin);
      // keep each blossom fully inside the card so no hard card edge shows through
      let r = Math.pow(rand(), 0.55) * S * L.rad * radiusAt(a);
      r = Math.min(r, S * 0.5 - 7 - rad * 1.15 - Math.abs(L.yOff));
      const x = S / 2 + Math.cos(a) * r;
      const y = S / 2 + Math.sin(a) * r * 0.9 + L.yOff;
      blossom(x, y, rad, L.hueMin + rand() * (L.hueMax - L.hueMin), L.sat + (rand() - 0.5) * 10, L.lig + rand() * 6, L.alpha);
    }
  }
  // scattered buds & loose petals around the silhouette
  for (let i = 0; i < 46; i++) {
    const a = rand() * Math.PI * 2;
    const r = Math.min((0.3 + rand() * 0.13) * S * radiusAt(a), S * 0.5 - 12);
    const x = S / 2 + Math.cos(a) * r, y = S / 2 + Math.sin(a) * r * 0.9;
    g.fillStyle = `hsla(${338 + rand() * 16},${55 + rand() * 15}%,${66 + rand() * 10}%,0.9)`;
    g.beginPath(); g.ellipse(x, y, 2 + rand() * 3.5, 1.5 + rand() * 2.5, rand() * 3, 0, Math.PI * 2); g.fill();
  }
  return texture(c, { repeat: false, aniso: 8 });
}

/** Traditional Japanese kawara wave-tiled clay roof texture. */
export function kawaraRoofTexture(tint = '#38414e') {
  const S = 512;
  const [c, g] = canvas(S, S);
  g.fillStyle = tint;
  g.fillRect(0, 0, S, S);
  const cols = 8;
  const rows = 10;
  const cw = S / cols;
  const rh = S / rows;
  const rnd = mulberry32(71);
  for (let r = 0; r < rows; r++) {
    for (let col = 0; col < cols; col++) {
      const x = col * cw;
      const y = r * rh;
      // rounded barrel ridge across each tile column
      const grd = g.createLinearGradient(x, y, x + cw, y);
      grd.addColorStop(0, 'rgba(0,0,0,0.42)');
      grd.addColorStop(0.16, 'rgba(0,0,0,0.12)');
      grd.addColorStop(0.42, 'rgba(255,255,255,0.20)');
      grd.addColorStop(0.62, 'rgba(255,255,255,0.10)');
      grd.addColorStop(0.86, 'rgba(0,0,0,0.22)');
      grd.addColorStop(1, 'rgba(0,0,0,0.46)');
      g.fillStyle = grd;
      g.fillRect(x, y, cw, rh);
      // faint per-tile colour variation (weathered clay)
      g.fillStyle = rnd() < 0.5 ? `rgba(255,240,225,${rnd() * 0.05})` : `rgba(10,14,22,${rnd() * 0.07})`;
      g.fillRect(x, y, cw, rh);
      // overlapping tile lip shadow + highlight
      const lg = g.createLinearGradient(0, y + rh - 10, 0, y + rh);
      lg.addColorStop(0, 'rgba(0,0,0,0)');
      lg.addColorStop(0.75, 'rgba(0,0,0,0.42)');
      lg.addColorStop(1, 'rgba(0,0,0,0.10)');
      g.fillStyle = lg;
      g.fillRect(x, y + rh - 10, cw, 10);
      g.fillStyle = 'rgba(255,255,255,0.16)';
      g.fillRect(x, y, cw, 2.5);
    }
  }
  // soft moss/weather streaks
  for (let k = 0; k < 60; k++) {
    const x = rnd() * S, y = rnd() * S;
    g.fillStyle = `rgba(${60 + rnd() * 30},${70 + rnd() * 30},${50 + rnd() * 20},${0.05 + rnd() * 0.07})`;
    g.fillRect(x, y, 2 + rnd() * 5, 10 + rnd() * 40);
  }
  return texture(c, { aniso: 8 });
}

/** Kawara roof PBR set: map + barrel-tile normal + roughness. */
export function kawaraRoofPBR(tint = '#3c4654') {
  const map = kawaraRoofTexture(tint);
  const S = 512;
  const cols = 8, rows = 10;
  const height = new Float32Array(S * S);
  const rough = new Float32Array(S * S);
  for (let y = 0; y < S; y++) {
    const ry = (y / S) * rows;
    const rowF = ry - Math.floor(ry);
    for (let x = 0; x < S; x++) {
      const cx = (x / S) * cols;
      const colF = cx - Math.floor(cx);
      // smooth barrel profile across the column
      const barrel = Math.sin(Math.PI * colF);
      // stepped overlap along the slope, dropping toward the lip
      const lip = rowF > 0.86 ? 1 - (rowF - 0.86) / 0.14 : 1;
      const i = y * S + x;
      height[i] = 0.25 + barrel * 0.55 * (0.35 + 0.65 * lip) - (1 - lip) * 0.3;
      const glazed = 0.42 + (1 - barrel) * 0.28 + (1 - lip) * 0.18;
      rough[i] = clamp(glazed, 0.28, 0.92);
    }
  }
  const normalMap = heightFieldToNormalTexture(height, S, 2.6, { aniso: 8 });
  const roughnessMap = scalarFieldToRoughnessTexture(rough, S, { aniso: 8 });
  return { map, normalMap, roughnessMap };
}

/** Stylized botanically-detailed conifer bough: twig with radiating fans of pine needles. */
export function needleBranchTexture() {
  const W = 512, H = 256;
  const [c, g] = canvas(W, H);
  const rand = mulberry32(13);
  g.lineCap = 'round';
  g.lineJoin = 'round';

  // main twig + side twigs
  const twig = (x0, y0, x1, y1, w, color) => {
    g.strokeStyle = color;
    g.lineWidth = w;
    g.beginPath(); g.moveTo(x0, y0); g.quadraticCurveTo((x0 + x1) / 2, (y0 + y1) / 2 + (rand() - 0.5) * 10, x1, y1); g.stroke();
  };
  const cx0 = 10, cy0 = H / 2;
  twig(cx0, cy0, W - 36, H / 2 + 2, 7, '#4c3828');
  const twigs = [];
  for (let k = 0; k < 11; k++) {
    const t = (k + 0.6) / 12;
    const bx = cx0 + (W - 60) * t;
    const side = k % 2 ? -1 : 1;
    const len = (34 + rand() * 30) * (1 - t * 0.35);
    const ex = bx + len * 0.72, ey = cy0 + side * len;
    twig(bx, cy0, ex, ey, 3.2, '#463323');
    twigs.push([bx, cy0, ex, ey]);
  }
  twigs.push([cx0, cy0, W - 36, H / 2 + 2]);

  // needle fans along all twigs (back darker layer first, then brighter front layer)
  const needleFan = (x0, y0, x1, y1, count, layer) => {
    const dx = x1 - x0, dy = y1 - y0;
    const len = Math.hypot(dx, dy);
    const ux = dx / len, uy = dy / len;
    for (let i = 0; i < count; i++) {
      const t = (i + rand() * 0.8) / count;
      const px = x0 + dx * t, py = y0 + dy * t;
      for (const s of [-1, 1]) {
        const ang = Math.atan2(uy, ux) + s * (0.45 + rand() * 0.75);
        const nl = (15 + rand() * 20) * (1 - t * 0.25);
        const nx = px + Math.cos(ang) * nl, ny = py + Math.sin(ang) * nl;
        // stay inside the card
        const kx = clamp(nx, 6, W - 6), ky = clamp(ny, 6, H - 6);
        const hue = 118 + rand() * 36 - layer * 6;
        const sat = 34 + rand() * 22;
        const lig = (layer === 0 ? 21 : 32) + rand() * 14 + t * 6;
        const grd = g.createLinearGradient(px, py, kx, ky);
        grd.addColorStop(0, `hsl(${hue},${sat}%,${lig - 5}%)`);
        grd.addColorStop(1, `hsl(${hue + 6},${sat + 6}%,${lig + 9}%)`);
        g.strokeStyle = grd;
        g.lineWidth = layer === 0 ? 2.3 : 2.8; // >= 2 px: hairline needles vanish into sub-pixel sparkle
        g.beginPath(); g.moveTo(px, py); g.lineTo(kx, ky); g.stroke();
      }
    }
  };
  for (const [a, b, c2, d] of twigs) needleFan(a, b, c2, d, 26, 0);
  for (let k = 0; k < 12; k++) {
    const t = (k + 0.4) / 12;
    const bx = cx0 + (W - 46) * t, side = k % 2 ? -1 : 1;
    needleFan(bx, cy0, bx + 18, cy0 + side * 26, 7, 1);
  }
  for (const [a, b, c2, d] of twigs) needleFan(a, b, c2, d, 22, 1);
  // crisp young tips (natural green, thick enough not to break into single-pixel glints)
  for (let k = 0; k < 34; k++) {
    const x = 40 + rand() * (W - 70), y = H * 0.25 + rand() * H * 0.5;
    g.strokeStyle = `hsla(${92 + rand() * 18},50%,${38 + rand() * 8}%,0.9)`;
    g.lineWidth = 2.0;
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + 6 + rand() * 9, y + (rand() - 0.5) * 16); g.stroke();
  }
  return texture(c, { repeat: false, aniso: 4 });
}

/** Natural grass tuft: many slender arching blades with sunlit tips and a few seed heads. */
export function grassTuftTexture() {
  const S = 256;
  const [c, g] = canvas(S, S);
  const rand = mulberry32(17);
  g.lineCap = 'round';
  // back layer (darker, shorter)
  for (let i = 0; i < 38; i++) {
    const x = S * 0.1 + rand() * S * 0.8;
    const h = S * (0.28 + rand() * 0.34);
    const lean = (rand() - 0.5) * 42;
    const w = 3 + rand() * 3.2;
    const hue = 96 + rand() * 26;
    const grd = g.createLinearGradient(x, S, x + lean, S - h);
    grd.addColorStop(0, `hsl(${hue + 12},42%,24%)`);
    grd.addColorStop(1, `hsl(${hue},50%,40%)`);
    g.fillStyle = grd;
    g.beginPath();
    g.moveTo(x - w * 0.5, S);
    g.quadraticCurveTo(x + lean * 0.2 - w * 0.3, S - h * 0.55, x + lean, S - h);
    g.quadraticCurveTo(x + lean * 0.2 + w * 0.35, S - h * 0.55, x + w * 0.5, S);
    g.closePath();
    g.fill();
  }
  // front layer (taller, sunlit)
  for (let i = 0; i < 32; i++) {
    const x = S * 0.12 + rand() * S * 0.76;
    const h = S * (0.42 + rand() * 0.44);
    const lean = (rand() - 0.5) * 52;
    const w = 2.8 + rand() * 3.4;
    const hue = 78 + rand() * 28;
    const grd = g.createLinearGradient(x, S, x + lean, S - h);
    grd.addColorStop(0, `hsl(${hue + 10},46%,28%)`);
    grd.addColorStop(0.6, `hsl(${hue},54%,42%)`);
    grd.addColorStop(1, `hsl(${hue - 8},62%,58%)`);
    g.fillStyle = grd;
    g.beginPath();
    g.moveTo(x - w * 0.5, S);
    g.quadraticCurveTo(x + lean * 0.25 - w * 0.25, S - h * 0.6, x + lean, S - h);
    g.quadraticCurveTo(x + lean * 0.25 + w * 0.3, S - h * 0.6, x + w * 0.5, S);
    g.closePath();
    g.fill();
  }
  // seed heads
  for (let i = 0; i < 7; i++) {
    const x = S * (0.2 + rand() * 0.6), top = S * (0.08 + rand() * 0.16), lean = (rand() - 0.5) * 24;
    g.strokeStyle = `hsla(${60 + rand() * 20},42%,${48 + rand() * 10}%,0.9)`;
    g.lineWidth = 1.6;
    g.beginPath(); g.moveTo(x, S * 0.82); g.quadraticCurveTo(x + lean * 0.4, S * 0.5, x + lean, top); g.stroke();
    g.fillStyle = `hsla(${52 + rand() * 16},48%,${58 + rand() * 8}%,0.95)`;
    g.beginPath(); g.ellipse(x + lean, top, 3.2, 7, lean * 0.02, 0, 6.283); g.fill();
  }
  return texture(c, { repeat: false, aniso: 4 });
}

/** Palm / tropical frond: long arching rachis with paired leaflets. */
export function frondTexture() {
  const W = 512, H = 256;
  const [c, g] = canvas(W, H);
  const rand = mulberry32(37);
  g.strokeStyle = '#7c8a42';
  g.lineWidth = 5;
  g.lineCap = 'round';
  g.beginPath(); g.moveTo(0, H / 2); g.quadraticCurveTo(W * 0.5, H / 2 - 10, W, H / 2 + 4); g.stroke();
  for (let i = 0; i < 54; i++) {
    const x = 8 + i * 9.2;
    const len = (H * 0.46) * (1 - Math.pow(x / W, 2.0) * 0.88);
    for (const side of [-1, 1]) {
      const hue = 92 + (i % 6) * 3 + rand() * 4;
      const lig = 22 + (i % 5) * 3 + rand() * 6;
      const grd = g.createLinearGradient(x, H / 2, x + 26, H / 2 + side * len);
      grd.addColorStop(0, `hsl(${hue + 8},46%,${lig}%)`);
      grd.addColorStop(1, `hsl(${hue - 6},54%,${lig + 14}%)`);
      g.strokeStyle = grd;
      g.lineWidth = 4.2 - (i / 54) * 1.6;
      g.beginPath();
      g.moveTo(x, H / 2);
      g.quadraticCurveTo(x + 9, H / 2 + side * len * 0.55, x + 27, H / 2 + side * len);
      g.stroke();
    }
  }
  return texture(c, { repeat: false, aniso: 4 });
}

/** A clump of wild flowers on thin stems: white, yellow, pink and violet heads. */
export function flowerTexture() {
  const S = 256;
  const [c, g] = canvas(S, S);
  const rand = mulberry32(29);
  const heads = [
    ['#fdf6e8', '#e8b93c'], ['#fff3b0', '#d99a20'], ['#f7c8d8', '#e07fa0'],
    ['#d9c8f2', '#8f6fd0'], ['#cfe4f7', '#6f9fd0'],
  ];
  for (let i = 0; i < 26; i++) {
    const x = S * 0.12 + rand() * S * 0.76;
    const top = S * (0.10 + rand() * 0.46);
    const lean = (rand() - 0.5) * 22;
    g.strokeStyle = `hsl(${88 + rand() * 26},38%,${24 + rand() * 18}%)`;
    g.lineWidth = 1.6 + rand() * 1.2;
    g.beginPath();
    g.moveTo(x, S);
    g.quadraticCurveTo(x + lean * 0.4, (S + top) * 0.5, x + lean, top);
    g.stroke();
    // leaflet on the stem
    if (rand() < 0.6) {
      g.fillStyle = `hsl(${92 + rand() * 16},42%,${30 + rand() * 10}%)`;
      g.beginPath(); g.ellipse(x + lean * 0.3 + 5, S * 0.62, 7, 2.6, -0.5, 0, 6.283); g.fill();
    }
    const [petal, centre] = heads[Math.floor(rand() * heads.length)];
    const r = 4.2 + rand() * 4.2;
    const cx = x + lean, cy = top;
    for (let p = 0; p < 5; p++) {
      const a = (p / 5) * Math.PI * 2 + rand() * 0.4;
      g.fillStyle = petal;
      g.beginPath();
      g.ellipse(cx + Math.cos(a) * r * 0.62, cy + Math.sin(a) * r * 0.62, r * 0.58, r * 0.42, a, 0, Math.PI * 2);
      g.fill();
    }
    g.fillStyle = centre;
    g.beginPath();
    g.arc(cx, cy, r * 0.42, 0, Math.PI * 2);
    g.fill();
  }
  return texture(c, { repeat: false, aniso: 4 });
}

export function cloudTexture() {
  const S = 256;
  const [c, g] = canvas(S, S);
  const rand = mulberry32(55);
  g.clearRect(0, 0, S, S);
  for (let i = 0; i < 46; i++) {
    const a = rand() * Math.PI * 2, r = rand() * S * 0.26;
    const x = S / 2 + Math.cos(a) * r * 1.35, y = S / 2 + Math.sin(a) * r * 0.55;
    const rad = S * (0.1 + rand() * 0.17);
    const grd = g.createRadialGradient(x, y, 0, x, y, rad);
    grd.addColorStop(0, 'rgba(255,255,255,0.5)');
    grd.addColorStop(0.55, 'rgba(255,255,255,0.2)');
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd;
    g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
  return texture(c, { repeat: false });
}

// -------------------------------------------------------------- facades
// Shared layout of one facade tile (one window bay x one floor). All coordinates are
// fractions of the tile size so the painted texture and the PBR maps line up exactly.
const FACADE_LAYOUT = {
  winX: 0.16, winY: 0.17, winW: 0.68, winH: 0.58, winHShop: 0.66,
  frame: 0.018, sillH: 0.022,
};

function facadeWallColor(kind) {
  return {
    apartment: '#e9e2d3',
    brick: '#b26f53',
    office: '#d6d4cf',
    shop: '#ede5d3',
    glass: '#89adc4',
    concrete: '#cfcbc2',
    machiya: '#e9dfcb',
  }[kind] || '#e6e0d4';
}

/**
 * Building facade tile (512px). One tile = bayW x floorH metres (one window bay, one floor),
 * so UVs can simply be (metres / bay size).
 */
export function facadeTexture(kind) {
  if (kind === 'curtain') return curtainFacadeTexture();
  if (kind === 'tower' || kind === 'hotel' || kind === 'mall') return panelTowerFacadeTexture(kind);
  const S = 512;
  const [c, g] = canvas(S, S);
  const rand = mulberry32(kind.length * 97 + kind.charCodeAt(0));
  const L = FACADE_LAYOUT;
  const wall = facadeWallColor(kind);

  // --- base wall with painterly plaster grain, vertical weather streaks and floor-seam AO
  g.fillStyle = wall;
  g.fillRect(0, 0, S, S);
  if (kind === 'brick') {
    // Running-bond brick courses with per-brick toning and recessed mortar
    const bh = 32, bw = 64;
    g.fillStyle = '#9c7f6c'; // mortar
    g.fillRect(0, 0, S, S);
    for (let row = 0; row < S / bh; row++) {
      const off = row % 2 ? bw / 2 : 0;
      for (let x = -bw; x < S + bw; x += bw) {
        const bx = x + off + 3, by = row * bh + 2.5, w = bw - 5, h = bh - 5;
        const r = 158 + Math.round((rand() - 0.5) * 42);
        const gg = 84 + Math.round((rand() - 0.5) * 28);
        const b = 60 + Math.round((rand() - 0.5) * 22);
        g.fillStyle = `rgb(${r},${gg},${b})`;
        g.fillRect(bx, by, w, h);
        // top-left sunlit bevel, bottom-right shade
        g.fillStyle = 'rgba(255,230,210,0.20)';
        g.fillRect(bx, by, w, 3);
        g.fillRect(bx, by, 3, h);
        g.fillStyle = 'rgba(50,26,18,0.22)';
        g.fillRect(bx, by + h - 4, w, 4);
        g.fillRect(bx + w - 4, by, 4, h);
        // occasional sooty brick
        if (rand() < 0.12) { g.fillStyle = 'rgba(40,26,20,0.16)'; g.fillRect(bx, by, w, h); }
      }
    }
  } else if (kind === 'machiya') {
    // Traditional cream shikkui plaster with dark cedar base wainscot and timber posts
    const pl = g.createLinearGradient(0, 0, 0, S);
    pl.addColorStop(0, '#efe6d3');
    pl.addColorStop(1, '#e3d7c0');
    g.fillStyle = pl;
    g.fillRect(0, 0, S, S);
    // plaster mottling
    for (let i = 0; i < 70; i++) {
      g.fillStyle = `rgba(${rand() < 0.5 ? '120,100,76' : '255,250,238'},${0.03 + rand() * 0.035})`;
      g.beginPath(); g.ellipse(rand() * S, rand() * S, 18 + rand() * 46, 10 + rand() * 26, rand() * 3, 0, 6.283); g.fill();
    }
    // cedar timber posts & beams with wood grain
    const wood = (x, y, w, h) => {
      const wg = g.createLinearGradient(x, y, x + w, y);
      wg.addColorStop(0, '#4f3828'); wg.addColorStop(0.5, '#6b4d36'); wg.addColorStop(1, '#4a3425');
      g.fillStyle = wg; g.fillRect(x, y, w, h);
      for (let k = 0; k < 6; k++) {
        g.fillStyle = `rgba(30,18,10,${0.12 + rand() * 0.1})`;
        g.fillRect(x + rand() * w, y, 1 + rand() * 1.5, h);
      }
    };
    wood(0, 0, 28, S); wood(S - 28, 0, 28, S);
    wood(0, S - 54, S, 54);
    wood(0, 0, S, 24);
    // horizontal rail above wainscot
    wood(28, S - 70, S - 56, 16);
    // dark wainscot boards
    for (let x = 28; x < S - 28; x += 34) {
      wood(x, S - 54, 32, 54);
    }
    // koshi lattice window
    const lx = S * 0.15, ly = S * 0.17, lw = S * 0.70, lh = S * 0.62;
    g.fillStyle = '#33261d';
    g.fillRect(lx - 12, ly - 12, lw + 24, lh + 24);
    const wg2 = g.createLinearGradient(lx, ly, lx, ly + lh);
    wg2.addColorStop(0, '#f6eed8'); wg2.addColorStop(0.55, '#eadfc3'); wg2.addColorStop(1, '#cdbf9f');
    g.fillStyle = wg2;
    g.fillRect(lx, ly, lw, lh);
    // soft warm interior glow + shadowed top from the eave
    const sg = g.createLinearGradient(0, ly, 0, ly + lh * 0.3);
    sg.addColorStop(0, 'rgba(40,28,18,0.35)'); sg.addColorStop(1, 'rgba(40,28,18,0)');
    g.fillStyle = sg; g.fillRect(lx, ly, lw, lh * 0.3);
    // vertical koshi slats with individual shadow on the paper
    for (let x = lx + 8; x < lx + lw; x += 20) {
      g.fillStyle = 'rgba(48,34,24,0.24)'; g.fillRect(x + 5, ly, 3, lh);
      g.fillStyle = '#4a3526'; g.fillRect(x, ly, 6, lh);
      g.fillStyle = 'rgba(255,240,215,0.20)'; g.fillRect(x, ly, 1.5, lh);
    }
    for (const fy of [0.22, 0.5, 0.78]) {
      g.fillStyle = 'rgba(48,34,24,0.24)'; g.fillRect(lx, ly + lh * fy + 3, lw, 5);
      g.fillStyle = '#4a3526'; g.fillRect(lx, ly + lh * fy, lw, 8);
    }
    return texture(c, { aniso: 8 });
  } else if (kind === 'glass') {
    // Curtain wall: 2 x 2 glass panels with sky reflections, warm interior glints and slim mullions
    g.fillStyle = '#4d5d6c';
    g.fillRect(0, 0, S, S);
    const half = S / 2;
    for (let py = 0; py < 2; py++) for (let px = 0; px < 2; px++) {
      const x = px * half + 9, y = py * half + 9, w = half - 18, h = half - 18;
      const grd = g.createLinearGradient(x, y, x + w, y + h);
      grd.addColorStop(0, `hsl(${204 + px * 4 + py * 2},${48 + rand() * 10}%,${74 + rand() * 6}%)`);
      grd.addColorStop(0.45, `hsl(${206 + px * 3},${40 + rand() * 8}%,${52 + rand() * 6}%)`);
      grd.addColorStop(1, `hsl(${212},${34}%,${30 + rand() * 6}%)`);
      g.fillStyle = grd; g.fillRect(x, y, w, h);
      // diagonal reflected sky / cloud streak
      g.save(); g.beginPath(); g.rect(x, y, w, h); g.clip();
      g.fillStyle = 'rgba(255,255,255,0.22)';
      g.beginPath(); g.moveTo(x, y + h * 0.55); g.lineTo(x + w * 0.5, y); g.lineTo(x + w * 0.74, y); g.lineTo(x, y + h * 0.86); g.fill();
      g.fillStyle = 'rgba(255,255,255,0.10)';
      g.beginPath(); g.moveTo(x + w * 0.62, y + h); g.lineTo(x + w, y + h * 0.42); g.lineTo(x + w, y + h * 0.62); g.lineTo(x + w * 0.78, y + h); g.fill();
      // hint of interior lights / blinds
      g.fillStyle = 'rgba(255,226,170,0.10)';
      g.fillRect(x, y + h * 0.62, w, h * 0.38);
      g.strokeStyle = 'rgba(255,255,255,0.08)'; g.lineWidth = 2;
      for (let yy = y + 14; yy < y + h * 0.4; yy += 12) { g.beginPath(); g.moveTo(x, yy); g.lineTo(x + w, yy); g.stroke(); }
      g.restore();
      // frame bevel
      g.strokeStyle = 'rgba(30,38,48,0.65)'; g.lineWidth = 3; g.strokeRect(x, y, w, h);
      g.strokeStyle = 'rgba(220,235,250,0.30)'; g.lineWidth = 1.5; g.strokeRect(x + 3, y + 3, w - 6, h - 6);
    }
    // slim aluminium fin mullions with highlights
    g.fillStyle = '#aebbc6';
    g.fillRect(half - 4, 0, 8, S); g.fillRect(0, half - 4, S, 8);
    g.fillStyle = 'rgba(255,255,255,0.35)';
    g.fillRect(half - 4, 0, 2, S); g.fillRect(0, half - 4, S, 2);
    return texture(c, { aniso: 8 });
  } else {
    // soft plaster texture: low-frequency clouds + fine roller grain + faint vertical weathering
    for (let i = 0; i < 300; i++) {
      g.fillStyle = `rgba(${rand() < 0.5 ? '255,250,240' : '92,84,72'},${0.02 + rand() * 0.03})`;
      g.beginPath(); g.ellipse(rand() * S, rand() * S, 14 + rand() * 38, 8 + rand() * 22, rand() * 3, 0, 6.283); g.fill();
    }
    for (let i = 0; i < 26; i++) {
      const x = rand() * S;
      const grd = g.createLinearGradient(0, 0, 0, S);
      grd.addColorStop(0, 'rgba(70,62,50,0.07)'); grd.addColorStop(1, 'rgba(70,62,50,0)');
      g.fillStyle = grd; g.fillRect(x, 0, 2 + rand() * 5, S * (0.3 + rand() * 0.5));
    }
  }

  // subtle plaster grit for all plastered kinds
  if (kind !== 'brick') {
    for (let i = 0; i < 220; i++) {
      g.fillStyle = `rgba(${rand() < 0.5 ? '255,252,244' : '80,72,60'},${0.015 + rand() * 0.025})`;
      g.fillRect(rand() * S, rand() * S, 2 + rand() * 5, 1 + rand() * 4);
    }
  }

  // Ambient occlusion: floor slab seam, baseboard grime, corner darkening
  const seam = g.createLinearGradient(0, S - 26, 0, S);
  seam.addColorStop(0, 'rgba(60,54,46,0)'); seam.addColorStop(1, 'rgba(60,54,46,0.22)');
  g.fillStyle = seam; g.fillRect(0, S - 26, S, 26);
  const topShade = g.createLinearGradient(0, 0, 0, 22);
  topShade.addColorStop(0, 'rgba(50,44,36,0.16)'); topShade.addColorStop(1, 'rgba(50,44,36,0)');
  g.fillStyle = topShade; g.fillRect(0, 0, S, 22);
  const edgeL = g.createLinearGradient(0, 0, 26, 0);
  edgeL.addColorStop(0, 'rgba(40,36,30,0.13)'); edgeL.addColorStop(1, 'rgba(40,36,30,0)');
  g.fillStyle = edgeL; g.fillRect(0, 0, 26, S);
  const edgeR = g.createLinearGradient(S, 0, S - 26, 0);
  edgeR.addColorStop(0, 'rgba(40,36,30,0.13)'); edgeR.addColorStop(1, 'rgba(40,36,30,0)');
  g.fillStyle = edgeR; g.fillRect(S - 26, 0, 26, S);

  // ---------------- window bay ----------------
  const wx = S * L.winX, wy = S * L.winY, ww = S * L.winW;
  const wh = S * (kind === 'shop' ? L.winHShop : L.winH);
  const fr = S * L.frame;

  // recess shadow spreading onto the wall
  const drop = g.createLinearGradient(0, wy - 16, 0, wy + wh + 22);
  drop.addColorStop(0, 'rgba(30,26,22,0.34)');
  drop.addColorStop(0.12, 'rgba(30,26,22,0.20)');
  drop.addColorStop(0.88, 'rgba(30,26,22,0.24)');
  drop.addColorStop(1, 'rgba(30,26,22,0)');
  g.fillStyle = drop;
  g.fillRect(wx - 18, wy - 18, ww + 36, wh + 42);

  // frame
  const frameCol = kind === 'office' ? '#59646f' : kind === 'brick' ? '#4d382a' : kind === 'apartment' ? '#e6dfd0' : '#e7e0d2';
  g.fillStyle = frameCol;
  g.fillRect(wx - fr, wy - fr, ww + fr * 2, wh + fr * 2);
  const fh = g.createLinearGradient(wx - fr, wy - fr, wx + fr, wy + fr);
  fh.addColorStop(0, 'rgba(255,255,255,0.35)'); fh.addColorStop(0.5, 'rgba(255,255,255,0)');
  g.fillStyle = fh;
  g.fillRect(wx - fr, wy - fr, ww + fr * 2, 4);
  g.fillRect(wx - fr, wy - fr, 4, wh + fr * 2);
  g.fillStyle = 'rgba(0,0,0,0.25)';
  g.fillRect(wx - fr, wy + wh + fr - 4, ww + fr * 2, 4);

  // glass
  g.save();
  g.beginPath(); g.rect(wx, wy, ww, wh); g.clip();
  if (kind === 'shop') {
    // Cozy warm-lit cafe / shop interior behind glass
    const grd = g.createLinearGradient(wx, wy, wx + ww * 0.4, wy + wh);
    grd.addColorStop(0, '#93b3c9'); grd.addColorStop(0.34, '#d7c9ad'); grd.addColorStop(0.72, '#b98f60'); grd.addColorStop(1, '#5f4a36');
    g.fillStyle = grd; g.fillRect(wx, wy, ww, wh);
    // warm hanging lights
    for (const lx of [0.24, 0.56, 0.8]) {
      const cx = wx + ww * lx, cy = wy + wh * (0.22 + (lx === 0.56 ? 0.06 : 0));
      const lg = g.createRadialGradient(cx, cy, 1, cx, cy, ww * 0.12);
      lg.addColorStop(0, 'rgba(255,240,190,0.95)'); lg.addColorStop(0.35, 'rgba(255,214,130,0.45)'); lg.addColorStop(1, 'rgba(255,200,110,0)');
      g.fillStyle = lg; g.fillRect(cx - ww * 0.14, cy - ww * 0.14, ww * 0.28, ww * 0.28);
    }
    // counter / shelf silhouettes
    g.fillStyle = 'rgba(58,38,24,0.55)'; g.fillRect(wx, wy + wh * 0.74, ww, wh * 0.26);
    g.fillStyle = 'rgba(40,26,16,0.45)'; g.fillRect(wx + ww * 0.08, wy + wh * 0.42, ww * 0.3, 5); g.fillRect(wx + ww * 0.58, wy + wh * 0.5, ww * 0.26, 5);
    // sky reflection across the top
    const rf = g.createLinearGradient(wx, wy, wx, wy + wh * 0.5);
    rf.addColorStop(0, 'rgba(190,222,245,0.55)'); rf.addColorStop(1, 'rgba(190,222,245,0)');
    g.fillStyle = rf; g.fillRect(wx, wy, ww, wh * 0.5);
    g.fillStyle = 'rgba(255,255,255,0.20)';
    g.beginPath(); g.moveTo(wx, wy + wh * 0.5); g.lineTo(wx + ww * 0.45, wy); g.lineTo(wx + ww * 0.68, wy); g.lineTo(wx, wy + wh * 0.78); g.fill();
  } else {
    // Interior + glass reflection gradient
    const grd = g.createLinearGradient(wx, wy, wx + ww * 0.65, wy + wh);
    grd.addColorStop(0, '#bcdcf0');
    grd.addColorStop(0.45, '#7ea4c0');
    grd.addColorStop(0.72, '#4c687e');
    grd.addColorStop(1, '#31465a');
    g.fillStyle = grd; g.fillRect(wx, wy, ww, wh);
    // room interior silhouettes
    if (kind === 'apartment' || kind === 'shop' || kind === 'brick') {
      // translucent curtains pulled to the sides with soft folds
      const curtain = (x0, w0) => {
        for (let k = 0; k < 9; k++) {
          const fx = x0 + (k / 9) * w0;
          const fg = g.createLinearGradient(fx, 0, fx + w0 / 9, 0);
          fg.addColorStop(0, 'rgba(248,242,228,0.55)'); fg.addColorStop(0.5, 'rgba(248,242,228,0.22)'); fg.addColorStop(1, 'rgba(248,242,228,0.50)');
          g.fillStyle = fg; g.fillRect(fx, wy, w0 / 9 + 1, wh);
        }
      };
      curtain(wx, ww * 0.21); curtain(wx + ww * 0.79, ww * 0.21);
    }
    if (kind === 'office' || kind === 'concrete') {
      // venetian blinds on the upper part
      for (let yy = wy + 6, k = 0; yy < wy + wh * 0.58; yy += 11, k++) {
        g.fillStyle = `rgba(232,236,238,${0.28 + (k % 2) * 0.05})`;
        g.fillRect(wx, yy, ww, 6);
        g.fillStyle = 'rgba(30,40,50,0.16)'; g.fillRect(wx, yy + 6, ww, 2);
      }
      // warm ceiling light glow
      const lg = g.createRadialGradient(wx + ww * 0.5, wy + wh * 0.8, 2, wx + ww * 0.5, wy + wh * 0.8, ww * 0.4);
      lg.addColorStop(0, 'rgba(255,236,190,0.35)'); lg.addColorStop(1, 'rgba(255,236,190,0)');
      g.fillStyle = lg; g.fillRect(wx, wy, ww, wh);
    }
    // diagonal sky/cloud reflection streak
    g.fillStyle = 'rgba(255,255,255,0.24)';
    g.beginPath(); g.moveTo(wx, wy + wh * 0.60); g.lineTo(wx + ww * 0.52, wy); g.lineTo(wx + ww * 0.74, wy); g.lineTo(wx, wy + wh * 0.88); g.fill();
    g.fillStyle = 'rgba(255,255,255,0.11)';
    g.beginPath(); g.moveTo(wx + ww * 0.58, wy + wh); g.lineTo(wx + ww, wy + wh * 0.36); g.lineTo(wx + ww, wy + wh * 0.56); g.lineTo(wx + ww * 0.78, wy + wh); g.fill();
    // depth darkness at the very top from the reveal
    const ts = g.createLinearGradient(0, wy, 0, wy + wh * 0.22);
    ts.addColorStop(0, 'rgba(12,18,26,0.42)'); ts.addColorStop(1, 'rgba(12,18,26,0)');
    g.fillStyle = ts; g.fillRect(wx, wy, ww, wh * 0.22);
  }
  g.restore();

  // mullions (drawn over glass with slim highlight)
  g.fillStyle = frameCol;
  g.fillRect(wx + ww / 2 - 4, wy, 8, wh);
  g.fillStyle = 'rgba(255,255,255,0.28)';
  g.fillRect(wx + ww / 2 - 4, wy, 2, wh);
  if (kind === 'apartment' || kind === 'brick' || kind === 'shop') {
    const ty = wy + wh * 0.40;
    g.fillStyle = frameCol; g.fillRect(wx, ty - 3.5, ww, 7);
    g.fillStyle = 'rgba(255,255,255,0.24)'; g.fillRect(wx, ty - 3.5, ww, 2);
  }
  // inner reveal shadow around the glass edge
  g.strokeStyle = 'rgba(10,14,20,0.42)'; g.lineWidth = 4;
  g.strokeRect(wx + 2, wy + 2, ww - 4, wh - 4);

  // projecting sill with cast shadow below
  const sillY = wy + wh + fr + 2;
  const sillH = S * L.sillH;
  const sillG = g.createLinearGradient(0, sillY, 0, sillY + sillH);
  sillG.addColorStop(0, '#ded8ca'); sillG.addColorStop(0.5, '#c6bfb0'); sillG.addColorStop(1, '#9c9587');
  g.fillStyle = sillG;
  g.fillRect(wx - fr - 10, sillY, ww + fr * 2 + 20, sillH);
  const ss = g.createLinearGradient(0, sillY + sillH, 0, sillY + sillH + 14);
  ss.addColorStop(0, 'rgba(20,18,14,0.34)'); ss.addColorStop(1, 'rgba(20,18,14,0)');
  g.fillStyle = ss; g.fillRect(wx - fr - 12, sillY + sillH, ww + fr * 2 + 24, 14);

  return texture(c, { aniso: 8 });
}

export function plateTexture(text) {
  const [c, g] = canvas(256, 64);
  g.fillStyle = '#f2f0e6';
  g.fillRect(0, 0, 256, 64);
  g.strokeStyle = '#1b1b1b';
  g.lineWidth = 3;
  g.strokeRect(2, 2, 252, 60);
  g.fillStyle = '#1b2a6b';
  g.fillRect(2, 2, 26, 60);
  g.fillStyle = '#1b1b1b';
  g.font = '700 38px "Helvetica Neue", Arial, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, 142, 34);
  return texture(c, { repeat: false });
}

// ------------------------------------------------------------------ PBR sets
/** Full PBR asphalt texture set: mottled aggregate albedo + aggregate normal + polished wheel-track roughness. */
export function asphaltPBR(style = 'white') {
  const map = asphaltTexture(style);
  const S = texSize(512);
  const seed = style === 'white' ? 17 : 37;
  const macro = fbmField(S, seed, [2, 4, 8], 0.45);
  const agg = tileNoise(S, 128, seed + 19);
  const agg2 = tileNoise(S, 256, seed + 29);
  const height = new Float32Array(S * S);
  const rough = new Float32Array(S * S);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const m = macro[y * S + x];
      const ag = agg[y * S + x], ag2v = agg2[y * S + x];
      const lat = (x / S) * 10 - 5;
      const track = Math.exp(-Math.pow((Math.abs(lat) - 1.72) / 0.72, 2));
      const shoulder = Math.abs(lat) > 4.6 ? 1 : 0;
      const i = y * S + x;
      // fine stone relief, tamped smoother in the wheel tracks
      height[i] = 0.42 + (ag - 0.5) * 0.42 + (ag2v - 0.5) * 0.20 + (m - 0.5) * 0.16 - track * 0.14;
      // aggregate is rough; polished tracks and shoulder edges vary the sheen
      rough[i] = clamp(0.86 + (0.5 - ag2v) * 0.22 - track * 0.20 + shoulder * 0.06, 0.55, 0.98);
    }
  }
  const normalMap = heightFieldToNormalTexture(height, S, 0.85, { aniso: 16 });
  const roughnessMap = scalarFieldToRoughnessTexture(rough, S, { aniso: 16 });
  return { map, normalMap, roughnessMap };
}

/** Full PBR terrain ground detail set: natural albedo + normal + roughness. */
export function groundDetailPBR() {
  const map = groundDetailTexture();
  const S = texSize(512);
  const f1 = fbmField(S, 19, [4, 8, 16, 32, 64]);
  const f2 = tileNoise(S, 256, 89);
  const f3 = fbmField(S, 47, [32, 64, 128], 0.6);
  const height = new Float32Array(S * S);
  const rough = new Float32Array(S * S);
  for (let i = 0; i < S * S; i++) {
    height[i] = f1[i] * 0.55 + f2[i] * 0.30 + f3[i] * 0.15;
    rough[i] = clamp(0.88 + (0.5 - f1[i]) * 0.26 - (f3[i] - 0.5) * 0.1, 0.70, 0.98);
  }
  const normalMap = heightFieldToNormalTexture(height, S, 2.4, { aniso: 8 });
  const roughnessMap = scalarFieldToRoughnessTexture(rough, S, { aniso: 8 });
  return { map, normalMap, roughnessMap };
}

/** Full PBR concrete / pavement set: crisp bevelled slab joints with smooth stone surface. */
export function concretePBR() {
  const map = concreteTexture();
  const S = texSize(512);
  const f = fbmField(S, 41, [4, 8, 16, 32], 0.42);
  const sp = tileNoise(S, 128, 63);
  const height = new Float32Array(S * S);
  const rough = new Float32Array(S * S);
  const N = 4;
  const step = S / N;
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const i = y * S + x;
      const gx = x % step;
      const gy = y % step;
      const d = Math.min(gx, step - 1 - gx, gy, step - 1 - gy);
      const joint = d < 5 ? 1 : 0;
      const bevel = d >= 5 && d < 10 ? (10 - d) / 5 : 1;
      height[i] = joint ? 0.12 : (0.55 - (1 - bevel) * 0.2) + (f[i] - 0.5) * 0.16 + (sp[i] - 0.5) * 0.10;
      rough[i] = joint ? 0.97 : clamp(0.84 + (0.5 - f[i]) * 0.14 - (sp[i] - 0.5) * 0.08, 0.66, 0.97);
    }
  }
  const normalMap = heightFieldToNormalTexture(height, S, 1.25, { aniso: 8 });
  const roughnessMap = scalarFieldToRoughnessTexture(rough, S, { aniso: 8 });
  return { map, normalMap, roughnessMap };
}

/** Per-kind window bay layout for the facades (fractions of a bay x floor tile). */
export function facadeLayout(kind) {
  if (kind === 'tower') return { winX: 0.09, winY: 0.22, winW: 0.82, winH: 0.54, winHShop: 0.54, frame: 0.016, sillH: 0.018 };
  if (kind === 'hotel') return { winX: 0.15, winY: 0.20, winW: 0.70, winH: 0.56, winHShop: 0.56, frame: 0.020, sillH: 0.022 };
  if (kind === 'mall') return { winX: 0.06, winY: 0.13, winW: 0.88, winH: 0.72, winHShop: 0.72, frame: 0.014, sillH: 0.016 };
  return FACADE_LAYOUT;
}

/** Full PBR building facade set: albedo + normal (recessed windows, frames, brick mortar) + roughness (glossy glass). */
export function facadePBR(kind) {
  const map = facadeTexture(kind);
  const S = 512;
  const height = new Float32Array(S * S);
  const rough = new Float32Array(S * S);
  const f = tileNoise(S, 96, 17 + kind.length * 13);
  const fBig = fbmField(S, 83 + kind.length, [4, 8, 16], 0.5);
  const L = facadeLayout(kind);
  const SP = S * 0.19; // curtain-wall spandrel band height

  if (kind === 'curtain') {
    const cw = S / 3;
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const i = y * S + x;
        const n = f[i];
        const cx = x % cw;
        const vm = cx < 7 || cx > cw - 7; // vertical mullion between 1 m glass modules
        const hm = y > SP - 4 && y < SP + 6; // transom at the spandrel line
        const cap = y < 8 || y > S - 9; // slab-edge cover cap
        let h, r;
        if (vm || hm || cap) { h = 0.88 + (n - 0.5) * 0.05; r = 0.38; }
        else if (y <= SP) { h = 0.64 + (n - 0.5) * 0.05; r = 0.30; }
        else {
          const depth = Math.min(cx - 7, cw - 7 - cx, y - (SP + 6), S - 9 - y);
          h = 0.30 + clamp(depth / 20, 0, 1) * 0.10 + (n - 0.5) * 0.02;
          r = clamp(0.05 + (fBig[i] - 0.5) * 0.04, 0.03, 0.12);
        }
        height[i] = clamp(h, 0, 1);
        rough[i] = clamp(r, 0.03, 0.98);
      }
    }
    return {
      map,
      normalMap: heightFieldToNormalTexture(height, S, 2.9, { aniso: 8 }),
      roughnessMap: scalarFieldToRoughnessTexture(rough, S, { aniso: 8 }),
    };
  }

  const baseRough = kind === 'glass' ? 0.14
    : kind === 'office' ? 0.56
    : kind === 'brick' ? 0.90
    : kind === 'machiya' ? 0.88
    : kind === 'tower' ? 0.60
    : kind === 'hotel' ? 0.66
    : kind === 'mall' ? 0.46
    : 0.82;

  const wx = S * L.winX, wy = S * L.winY, ww = S * L.winW;
  const wh = S * (kind === 'shop' ? L.winHShop : L.winH);
  const fr = S * L.frame;
  const sillY = wy + wh + fr + 2;
  const sillH = S * L.sillH;
  const lx = S * 0.15, ly = S * 0.17, lw = S * 0.70, lh = S * 0.62;

  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const i = y * S + x;
      const n = f[i];
      let h = 0.66 + (n - 0.5) * 0.10 + (fBig[i] - 0.5) * 0.06;
      let r = clamp(baseRough + (n - 0.5) * 0.10, 0.04, 0.98);

      if (kind === 'brick') {
        const row = Math.floor(y / 32);
        const off = row % 2 ? 32 : 0;
        const bx = (x + off) % 64, by = y % 32;
        const mortar = bx < 5 || by < 5;
        if (mortar) { h = 0.36 + n * 0.05; r = 0.96; }
        else {
          // slightly pillowed brick faces
          const edge = Math.min(bx - 5, 59 - bx, by - 5, 27 - by) / 10;
          h = 0.62 + clamp(edge, 0, 1) * 0.16 + (n - 0.5) * 0.08;
          r = clamp(0.90 + (n - 0.5) * 0.12, 0.8, 0.98);
        }
      }

      if (kind === 'machiya') {
        const inPost = x < 28 || x >= S - 28 || y >= S - 54 || y < 24 || (y >= S - 70 && y < S - 54);
        const inWindowFrame = x >= lx - 12 && x <= lx + lw + 12 && y >= ly - 12 && y <= ly + lh + 12;
        const inPaper = x >= lx && x <= lx + lw && y >= ly && y <= ly + lh;
        const slatX = (x - lx - 8) % 20;
        const slatH = [0.22, 0.5, 0.78].some((fy) => Math.abs(y - (ly + lh * fy)) < 5);
        if (inPost) {
          h = 0.82 + (n - 0.5) * 0.10;
          const grain = Math.sin(x * 1.7 + y * 0.04) * 0.04;
          r = 0.78 + (n - 0.5) * 0.12;
          h += grain;
        } else if (inPaper) {
          if ((slatX >= 0 && slatX < 6) || slatH) { h = 0.86; r = 0.68; }
          else { h = 0.34 + (n - 0.5) * 0.06; r = 0.90; }
        } else if (inWindowFrame) {
          h = 0.88; r = 0.72;
        }
      } else if (kind === 'glass') {
        const half = S / 2;
        const px = x % half, py = y % half;
        const mullion = px < 9 || px > half - 10 || py < 9 || py > half - 10;
        if (mullion) { h = 0.86 + (n - 0.5) * 0.05; r = 0.42; }
        else {
          h = 0.42 + (n - 0.5) * 0.05 + (1 - Math.min(1, Math.min(px - 9, half - 10 - px) / 14)) * 0.12;
          r = 0.06 + (n - 0.5) * 0.03;
        }
      } else {
        // window bay
        const inFrameOuter = x >= wx - fr && x <= wx + ww + fr && y >= wy - fr && y <= wy + wh + fr;
        const inGlass = x > wx + 3 && x < wx + ww - 3 && y > wy + 3 && y < wy + wh - 3;
        const inSill = x >= wx - fr - 10 && x <= wx + ww + fr + 10 && y >= sillY && y <= sillY + sillH;
        const wideBay = kind === 'tower' || kind === 'hotel' || kind === 'mall';
        const mullionV = wideBay
          ? (Math.abs(x - (wx + ww / 3)) < 4 || Math.abs(x - (wx + (2 * ww) / 3)) < 4)
          : Math.abs(x - (wx + ww / 2)) < 4.5;
        const mullionH = ((kind === 'apartment' || kind === 'brick' || kind === 'shop') && Math.abs(y - (wy + wh * 0.40)) < 4)
          || ((kind === 'tower' || kind === 'hotel') && Math.abs(y - (wy + wh * 0.34)) < 4)
          || (kind === 'mall' && Math.abs(y - (wy + wh * 0.86)) < 4);
        if (inSill) {
          const sv = (y - sillY) / sillH;
          h = 0.98 - sv * 0.18;
          r = 0.70;
        } else if (inFrameOuter) {
          if (inGlass && !mullionV && !mullionH) {
            // recessed glass pane
            const depth = Math.min(x - wx, wx + ww - x, y - wy, wy + wh - y);
            h = 0.26 + clamp(depth / 16, 0, 1) * 0.10 + (n - 0.5) * 0.02;
            r = clamp(0.055 + (fBig[i] - 0.5) * 0.05, 0.035, 0.14);
          } else if (mullionV || mullionH) {
            h = 0.74 + (n - 0.5) * 0.04; r = kind === 'office' ? 0.36 : 0.52;
          } else {
            // outer frame with bevel
            const edgeD = Math.min(Math.abs(x - wx), Math.abs(x - (wx + ww)), Math.abs(y - wy), Math.abs(y - (wy + wh)));
            h = 0.76 - clamp(edgeD / 8, 0, 1) * 0.10;
            r = kind === 'office' ? 0.40 : 0.60;
          }
        } else {
          // wall surrounding window: shadowed reveal ridge just outside the frame
          const dx = Math.max(wx - fr - x, x - (wx + ww + fr), 0);
          const dy = Math.max(wy - fr - y, y - (wy + wh + fr), 0);
          const d = Math.hypot(dx, dy);
          if (d < 10) h += (1 - d / 10) * 0.14;
        }
      }
      height[i] = clamp(h, 0, 1);
      rough[i] = clamp(r, 0.035, 0.985);
    }
  }
  const nStrength = kind === 'brick' ? 3.0 : kind === 'glass' ? 2.8 : 2.5;
  const normalMap = heightFieldToNormalTexture(height, S, nStrength, { aniso: 8 });
  const roughnessMap = scalarFieldToRoughnessTexture(rough, S, { aniso: 8 });
  return { map, normalMap, roughnessMap };
}

// ------------------------------------------------------------------ rocks
/** Neutral grey rock PBR set (tinted by instance/vertex colour): strata, fractures, speckle. */
export function rockPBR() {
  const S = texSize(512);
  const [c, g] = canvas(S, S);
  const macro = fbmField(S, 131, [2, 4, 8, 16], 0.55);
  const fine = tileNoise(S, 128, 137);
  const strata = tileNoiseXY(S, 6, 26, 149);
  const crack = tileNoiseXY(S, 12, 10, 157);
  const height = new Float32Array(S * S);
  const rough = new Float32Array(S * S);
  const img = g.createImageData(S, S);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const i = y * S + x;
      const m = macro[i], fn = fine[i];
      const st = strata[i];
      const cr = Math.abs(crack[i] - 0.5);
      const fissure = clamp(1 - cr * 16, 0, 1) * 0.5;
      // layered sedimentary banding + mottled mineral colour
      const band = Math.sin((y / S) * Math.PI * 2 * 7 + m * 6 + st * 3) * 0.5 + 0.5;
      let v = 178 + (m - 0.5) * 46 + (fn - 0.5) * 26 + (band - 0.5) * 20 - fissure * 42;
      // warm/cool mineral variation
      img.data[i * 4] = clamp(v * 1.02 + (st - 0.5) * 10, 0, 255);
      img.data[i * 4 + 1] = clamp(v * 0.99, 0, 255);
      img.data[i * 4 + 2] = clamp(v * 0.94 - (st - 0.5) * 8, 0, 255);
      img.data[i * 4 + 3] = 255;
      height[i] = clamp(0.4 + m * 0.34 + band * 0.20 + (fn - 0.5) * 0.14 - fissure * 0.55 + (st - 0.5) * 0.12, 0, 1);
      rough[i] = clamp(0.90 + (0.5 - fn) * 0.16 - fissure * 0.08, 0.72, 0.98);
    }
  }
  g.putImageData(img, 0, 0);
  // lichen patches
  const rnd = mulberry32(163);
  for (let k = 0; k < 90; k++) {
    g.fillStyle = `rgba(${120 + rnd() * 30},${128 + rnd() * 26},${92 + rnd() * 20},${0.06 + rnd() * 0.10})`;
    g.beginPath(); g.ellipse(rnd() * S, rnd() * S, 4 + rnd() * 14, 3 + rnd() * 8, rnd() * 3, 0, 6.283); g.fill();
  }
  const map = texture(c, { aniso: 8 });
  const normalMap = heightFieldToNormalTexture(height, S, 2.8, { aniso: 8 });
  const roughnessMap = scalarFieldToRoughnessTexture(rough, S, { aniso: 8 });
  return { map, normalMap, roughnessMap };
}

// ------------------------------------------------------------------ water
/** Tileable animated water normal / roughness set for the lake. */
export function waterPBR() {
  const S = texSize(512);
  const a = fbmField(S, 301, [3, 6, 12, 24], 0.55);
  const b = tileNoiseXY(S, 8, 14, 311);
  const c = tileNoiseXY(S, 14, 8, 313);
  const height = new Float32Array(S * S);
  const rough = new Float32Array(S * S);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const i = y * S + x;
      // long swell + cross chop + small ripples
      const swell = Math.sin(((x / S) * 2 * Math.PI) * 2 + a[i] * 5) * 0.5 + 0.5;
      const chop = Math.sin(((y / S) * 2 * Math.PI) * 3 + a[(x * 7 + y) % (S * S)] * 4) * 0.5 + 0.5;
      let h = a[i] * 0.50 + swell * 0.18 + chop * 0.12 + (b[i] - 0.5) * 0.26 + (c[i] - 0.5) * 0.22;
      const lapping = clamp(1 - Math.hypot(x / S - 0.5, y / S - 0.5) * 2, 0, 1);
      height[i] = 0.5 + (h - 0.5) * 0.9;
      rough[i] = clamp(0.08 + (0.5 - h) * 0.10, 0.03, 0.2);
      void lapping;
    }
  }
  const normalMap = heightFieldToNormalTexture(height, S, 2.0, { aniso: 8 });
  const roughnessMap = scalarFieldToRoughnessTexture(rough, S, { aniso: 8 });
  return { normalMap, roughnessMap };
}

// ====================================================================== AAA city textures
// Everything below supports the city upgrade: curtain-wall skyscrapers, hotels,
// malls, window-light emissive maps, neon signs, billboards and light/reflection
// sprites. Still 100% procedural canvases, deterministic and file-free.

function hexToRgb(hex) {
  const h = String(hex).replace('#', '');
  const full = h.length === 3 ? h.split('').map((ch) => ch + ch).join('') : h;
  const n = parseInt(full, 16) || 0;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function shade(hex, k) {
  const [r, g, b] = hexToRgb(hex);
  const c = (v) => Math.max(0, Math.min(255, Math.round(v * k)));
  return `rgb(${c(r)},${c(g)},${c(b)})`;
}
function mixRgb(a, b, t) {
  const A = hexToRgb(a), B = hexToRgb(b);
  const c = (i) => Math.round(A[i] + (B[i] - A[i]) * t);
  return `rgb(${c(0)},${c(1)},${c(2)})`;
}
function mixHex(a, b, t) {
  const A = typeof a === 'string' ? hexToRgb(a) : a;
  const B = typeof b === 'string' ? hexToRgb(b) : b;
  const c = (i) => Math.round(A[i] + (B[i] - A[i]) * t);
  return `rgb(${c(0)},${c(1)},${c(2)})`;
}
function roundRectPath(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

/** Glass curtain wall tile: 3 modules of 1 m across, one floor high, with spandrel band. */
function curtainFacadeTexture() {
  const S = 512;
  const [c, g] = canvas(S, S);
  const rand = mulberry32(911);
  const SP = S * 0.19;
  const cw = S / 3;
  g.fillStyle = '#16222e';
  g.fillRect(0, 0, S, S);
  const skies = [
    ['#8fd0ee', '#3f86b3', '#183f59'],
    ['#a9d8ec', '#4f8fae', '#1c3d52'],
    ['#6fb2d8', '#2f6b96', '#122f47'],
    ['#c2e2ef', '#6ba3bd', '#24485d'],
  ];
  for (let col = 0; col < 3; col++) {
    const x = col * cw + 5, w = cw - 10;
    // spandrel: insulated opaque glass panel
    const sp = g.createLinearGradient(0, 0, 0, SP);
    sp.addColorStop(0, '#3f566d'); sp.addColorStop(0.55, '#2c3f52'); sp.addColorStop(1, '#1d2c3a');
    g.fillStyle = sp; g.fillRect(x, 0, w, SP);
    g.fillStyle = 'rgba(190,220,240,0.20)'; g.fillRect(x, SP - 6, w, 2);
    // vision glass
    const gy = SP + 5, gh = S - gy - 5;
    const lit = rand() < 0.30;
    const sky = skies[Math.floor(rand() * skies.length)];
    const gr = g.createLinearGradient(x, gy, x + w * 0.4, gy + gh);
    if (lit) {
      const warm = rand() < 0.72;
      gr.addColorStop(0, warm ? '#ffe3ad' : '#d8ecff');
      gr.addColorStop(0.45, warm ? '#c9a36c' : '#8fb0cc');
      gr.addColorStop(1, warm ? '#5c5148' : '#3c566e');
    } else {
      gr.addColorStop(0, sky[0]); gr.addColorStop(0.48, sky[1]); gr.addColorStop(1, sky[2]);
    }
    g.fillStyle = gr; g.fillRect(x, gy, w, gh);
    g.save(); g.beginPath(); g.rect(x, gy, w, gh); g.clip();
    if (lit) {
      // ceiling strip lights + furniture silhouettes behind the glass
      g.fillStyle = 'rgba(255,248,226,0.75)';
      g.fillRect(x + w * 0.1, gy + 8, w * 0.8, 7);
      g.fillStyle = 'rgba(24,26,32,0.40)';
      g.fillRect(x + w * 0.16, gy + gh * 0.66, w * 0.28, gh * 0.34);
      g.fillRect(x + w * 0.56, gy + gh * 0.74, w * 0.3, gh * 0.26);
      if (rand() < 0.5) {
        g.strokeStyle = 'rgba(30,32,40,0.35)'; g.lineWidth = 2;
        for (let yy = gy + 22; yy < gy + gh * 0.52; yy += 9) { g.beginPath(); g.moveTo(x, yy); g.lineTo(x + w, yy); g.stroke(); }
      }
    }
    // diagonal sky / neighbour-tower reflections
    g.fillStyle = 'rgba(255,255,255,0.20)';
    g.beginPath(); g.moveTo(x, gy + gh * 0.58); g.lineTo(x + w * 0.46, gy); g.lineTo(x + w * 0.72, gy); g.lineTo(x, gy + gh * 0.86); g.fill();
    g.fillStyle = 'rgba(255,255,255,0.10)';
    g.beginPath(); g.moveTo(x + w * 0.6, gy + gh); g.lineTo(x + w, gy + gh * 0.38); g.lineTo(x + w, gy + gh * 0.6); g.lineTo(x + w * 0.78, gy + gh); g.fill();
    // dark ceiling shadow at the head of the glass
    const ts = g.createLinearGradient(0, gy, 0, gy + 26);
    ts.addColorStop(0, 'rgba(8,14,20,0.5)'); ts.addColorStop(1, 'rgba(8,14,20,0)');
    g.fillStyle = ts; g.fillRect(x, gy, w, 26);
    // thin inner reveal line
    g.strokeStyle = 'rgba(8,12,18,0.55)'; g.lineWidth = 3; g.strokeRect(x + 1.5, gy + 1.5, w - 3, gh - 3);
    g.restore();
  }
  // aluminium mullion caps
  for (let col = 0; col <= 3; col++) {
    const x = col * cw;
    g.fillStyle = '#9fb1c1'; g.fillRect(x - 4, 0, 8, S);
    g.fillStyle = 'rgba(255,255,255,0.45)'; g.fillRect(x - 4, 0, 2, S);
    g.fillStyle = 'rgba(10,16,24,0.45)'; g.fillRect(x + 3, 0, 2, S);
  }
  g.fillStyle = '#8ea0b1'; g.fillRect(0, SP - 3, S, 7);
  g.fillStyle = 'rgba(255,255,255,0.40)'; g.fillRect(0, SP - 3, S, 2);
  g.fillStyle = 'rgba(8,14,20,0.45)'; g.fillRect(0, SP + 3, S, 2);
  // slab-edge shadow at the very top
  const top = g.createLinearGradient(0, 0, 0, 16);
  top.addColorStop(0, 'rgba(4,8,12,0.5)'); top.addColorStop(1, 'rgba(4,8,12,0)');
  g.fillStyle = top; g.fillRect(0, 0, S, 16);
  return texture(c, { aniso: 8 });
}

/** Wide-bay modern facades: precast residential tower, grand hotel, glazed shopping mall. */
function panelTowerFacadeTexture(kind) {
  const S = 512;
  const [c, g] = canvas(S, S);
  const rand = mulberry32(kind.length * 173 + kind.charCodeAt(0) * 7);
  const L = facadeLayout(kind);
  const pal = {
    tower: { wall: '#c8c0b3', joint: 'rgba(72,64,54,0.30)', frame: '#383e47', mull: '#c3ccd4', trim: '#e2dcd0' },
    hotel: { wall: '#b7a288', joint: 'rgba(88,68,44,0.34)', frame: '#3a3128', mull: '#dccaa4', trim: '#e7d9be' },
    mall: { wall: '#d6d1c7', joint: 'rgba(64,60,56,0.24)', frame: '#1f252d', mull: '#b3bec8', trim: '#f1ece2' },
  }[kind];

  // --- wall base
  g.fillStyle = pal.wall;
  g.fillRect(0, 0, S, S);
  for (let i = 0; i < 110; i++) {
    g.fillStyle = `rgba(${rand() < 0.5 ? '255,250,238' : '70,62,52'},${0.02 + rand() * 0.035})`;
    g.beginPath(); g.ellipse(rand() * S, rand() * S, 16 + rand() * 44, 8 + rand() * 22, rand() * 3, 0, 6.283); g.fill();
  }
  if (kind === 'hotel') {
    // rusticated stone courses
    for (let row = 0; row < 5; row++) {
      const y = row * (S / 5);
      g.fillStyle = pal.joint; g.fillRect(0, y, S, 4);
      g.fillStyle = 'rgba(255,244,220,0.14)'; g.fillRect(0, y + 4, S, 2);
      const off = row % 2 ? S / 6 : 0;
      for (let x = off; x < S; x += S / 3) { g.fillStyle = pal.joint; g.fillRect(x, y, 3, S / 5); }
    }
    // cornice band
    const cg = g.createLinearGradient(0, 0, 0, 30);
    cg.addColorStop(0, '#e9dcc2'); cg.addColorStop(0.6, '#cbb693'); cg.addColorStop(1, '#8f7f66');
    g.fillStyle = cg; g.fillRect(0, 0, S, 26);
    const cs = g.createLinearGradient(0, 26, 0, 46);
    cs.addColorStop(0, 'rgba(30,22,14,0.45)'); cs.addColorStop(1, 'rgba(30,22,14,0)');
    g.fillStyle = cs; g.fillRect(0, 26, S, 20);
  } else if (kind === 'tower') {
    // precast panel joints + slab band at the bottom of each floor
    g.fillStyle = pal.joint; g.fillRect(S / 2 - 1.5, 0, 3, S);
    for (let k = 0; k < 2; k++) {
      const y = k * (S / 2);
      const bg = g.createLinearGradient(0, y + S / 2 - 26, 0, y + S / 2);
      bg.addColorStop(0, 'rgba(70,62,52,0)'); bg.addColorStop(1, 'rgba(70,62,52,0.30)');
      g.fillStyle = bg; g.fillRect(0, y + S / 2 - 26, S, 26);
      g.fillStyle = 'rgba(255,250,240,0.22)'; g.fillRect(0, y, S, 5);
    }
  } else {
    // mall: metal cladding panels with crisp reveals and a brushed sheen
    const sheen = g.createLinearGradient(0, 0, S, S);
    sheen.addColorStop(0, 'rgba(255,255,255,0.14)'); sheen.addColorStop(0.5, 'rgba(255,255,255,0)'); sheen.addColorStop(1, 'rgba(0,0,0,0.12)');
    g.fillStyle = sheen; g.fillRect(0, 0, S, S);
    g.fillStyle = pal.joint;
    for (let k = 0; k <= 2; k++) g.fillRect(k * (S / 2) - 1.5, 0, 3, S);
    for (let k = 0; k <= 4; k++) g.fillRect(0, k * (S / 4) - 1.5, S, 3);
    g.fillStyle = 'rgba(255,255,255,0.28)';
    for (let k = 0; k <= 2; k++) g.fillRect(k * (S / 2) + 2, 0, 2, S);
  }

  // --- window
  const wx = S * L.winX, wy = S * L.winY, ww = S * L.winW, wh = S * L.winH;
  const fr = S * L.frame;
  // reveal shadow
  const drop = g.createLinearGradient(0, wy - 16, 0, wy + wh + 22);
  drop.addColorStop(0, 'rgba(24,20,16,0.36)'); drop.addColorStop(0.14, 'rgba(24,20,16,0.18)');
  drop.addColorStop(0.88, 'rgba(24,20,16,0.24)'); drop.addColorStop(1, 'rgba(24,20,16,0)');
  g.fillStyle = drop; g.fillRect(wx - 18, wy - 18, ww + 36, wh + 42);
  // frame
  g.fillStyle = pal.frame;
  g.fillRect(wx - fr, wy - fr, ww + fr * 2, wh + fr * 2);
  g.fillStyle = 'rgba(255,255,255,0.22)'; g.fillRect(wx - fr, wy - fr, ww + fr * 2, 3);
  g.fillStyle = 'rgba(0,0,0,0.32)'; g.fillRect(wx - fr, wy + wh + fr - 4, ww + fr * 2, 4);

  // glass
  g.save();
  g.beginPath(); g.rect(wx, wy, ww, wh); g.clip();
  if (kind === 'mall') {
    // bright mall interior: ceiling light rows, colourful shop displays, polished floor
    const ig = g.createLinearGradient(wx, wy, wx, wy + wh);
    ig.addColorStop(0, '#fdf4dd'); ig.addColorStop(0.32, '#ead7b4'); ig.addColorStop(0.7, '#c19a6c'); ig.addColorStop(1, '#6e5844');
    g.fillStyle = ig; g.fillRect(wx, wy, ww, wh);
    g.fillStyle = 'rgba(255,252,240,0.92)';
    for (let k = 0; k < 7; k++) g.fillRect(wx + ww * (0.08 + k * 0.13), wy + 12, ww * 0.07, 6);
    // display stands / escalator silhouettes
    const disps = ['#c94f4f', '#3f7fbf', '#e0a53c', '#4f9a6c', '#9257a8'];
    for (let k = 0; k < 4; k++) {
      const dx = wx + ww * (0.06 + k * 0.235), dw = ww * 0.17, dh = wh * (0.26 + rand() * 0.18);
      g.fillStyle = disps[Math.floor(rand() * disps.length)];
      g.fillRect(dx, wy + wh * 0.80 - dh, dw, dh);
      g.fillStyle = 'rgba(255,248,230,0.55)'; g.fillRect(dx + 4, wy + wh * 0.80 - dh + 5, dw - 8, dh * 0.22);
    }
    g.fillStyle = 'rgba(40,30,24,0.45)'; g.fillRect(wx, wy + wh * 0.80, ww, wh * 0.20);
    g.fillStyle = 'rgba(255,240,214,0.25)'; g.fillRect(wx, wy + wh * 0.82, ww, wh * 0.04);
  } else if (kind === 'hotel') {
    // warm, draped grand-hotel window
    const hg = g.createLinearGradient(wx, wy, wx + ww * 0.3, wy + wh);
    hg.addColorStop(0, '#a9c6d8'); hg.addColorStop(0.3, '#e3cda4'); hg.addColorStop(0.72, '#a67c52'); hg.addColorStop(1, '#59422f');
    g.fillStyle = hg; g.fillRect(wx, wy, ww, wh);
    // heavy side drapes with folds
    for (const [dx, dw] of [[wx, ww * 0.22], [wx + ww * 0.78, ww * 0.22]]) {
      for (let k = 0; k < 6; k++) {
        const fg = g.createLinearGradient(dx + (k / 6) * dw, 0, dx + ((k + 1) / 6) * dw, 0);
        fg.addColorStop(0, 'rgba(120,84,48,0.62)'); fg.addColorStop(0.5, 'rgba(214,176,120,0.42)'); fg.addColorStop(1, 'rgba(96,64,36,0.62)');
        g.fillStyle = fg; g.fillRect(dx + (k / 6) * dw, wy, dw / 6 + 1, wh);
      }
    }
    // warm lamp glow
    const lg = g.createRadialGradient(wx + ww * 0.5, wy + wh * 0.3, 2, wx + ww * 0.5, wy + wh * 0.3, ww * 0.34);
    lg.addColorStop(0, 'rgba(255,236,190,0.8)'); lg.addColorStop(1, 'rgba(255,214,140,0)');
    g.fillStyle = lg; g.fillRect(wx, wy, ww, wh);
  } else {
    // residential tower: cool reflective glass with pulled curtains and balcony hints
    const tg = g.createLinearGradient(wx, wy, wx + ww * 0.55, wy + wh);
    tg.addColorStop(0, '#c2e2f2'); tg.addColorStop(0.42, '#7ea6c2'); tg.addColorStop(0.75, '#48667f'); tg.addColorStop(1, '#2c3f54');
    g.fillStyle = tg; g.fillRect(wx, wy, ww, wh);
    if (rand() < 0.6) {
      const cw2 = ww * (0.18 + rand() * 0.16);
      for (const x0 of [wx, wx + ww - cw2]) {
        for (let k = 0; k < 7; k++) {
          const fg = g.createLinearGradient(x0 + (k / 7) * cw2, 0, x0 + ((k + 1) / 7) * cw2, 0);
          fg.addColorStop(0, 'rgba(246,240,228,0.58)'); fg.addColorStop(0.5, 'rgba(246,240,228,0.24)'); fg.addColorStop(1, 'rgba(246,240,228,0.52)');
          g.fillStyle = fg; g.fillRect(x0 + (k / 7) * cw2, wy, cw2 / 7 + 1, wh);
        }
      }
    }
  }
  // sky reflection streak across every type
  g.fillStyle = 'rgba(255,255,255,0.22)';
  g.beginPath(); g.moveTo(wx, wy + wh * 0.62); g.lineTo(wx + ww * 0.46, wy); g.lineTo(wx + ww * 0.68, wy); g.lineTo(wx, wy + wh * 0.88); g.fill();
  g.fillStyle = 'rgba(255,255,255,0.10)';
  g.beginPath(); g.moveTo(wx + ww * 0.58, wy + wh); g.lineTo(wx + ww, wy + wh * 0.36); g.lineTo(wx + ww, wy + wh * 0.56); g.lineTo(wx + ww * 0.76, wy + wh); g.fill();
  const ts = g.createLinearGradient(0, wy, 0, wy + wh * 0.2);
  ts.addColorStop(0, 'rgba(10,16,22,0.46)'); ts.addColorStop(1, 'rgba(10,16,22,0)');
  g.fillStyle = ts; g.fillRect(wx, wy, ww, wh * 0.2);
  g.restore();

  // mullions: two vertical bars + a transom
  for (const fx of [1 / 3, 2 / 3]) {
    g.fillStyle = pal.frame; g.fillRect(wx + ww * fx - 4, wy, 8, wh);
    g.fillStyle = 'rgba(255,255,255,0.28)'; g.fillRect(wx + ww * fx - 4, wy, 2, wh);
  }
  const ty = wy + wh * (kind === 'mall' ? 0.86 : 0.34);
  g.fillStyle = pal.frame; g.fillRect(wx, ty - 4, ww, 8);
  g.fillStyle = 'rgba(255,255,255,0.24)'; g.fillRect(wx, ty - 4, ww, 2);
  g.strokeStyle = 'rgba(8,12,18,0.45)'; g.lineWidth = 4; g.strokeRect(wx + 2, wy + 2, ww - 4, wh - 4);

  // sill
  const sillY = wy + wh + fr + 2;
  const sillH = S * L.sillH;
  const sg = g.createLinearGradient(0, sillY, 0, sillY + sillH);
  sg.addColorStop(0, pal.trim); sg.addColorStop(0.55, mixRgb(pal.wall, '#4a443c', 0.25)); sg.addColorStop(1, mixRgb(pal.wall, '#2c2822', 0.45));
  g.fillStyle = sg; g.fillRect(wx - fr - 10, sillY, ww + fr * 2 + 20, sillH);
  const ss = g.createLinearGradient(0, sillY + sillH, 0, sillY + sillH + 14);
  ss.addColorStop(0, 'rgba(20,18,14,0.38)'); ss.addColorStop(1, 'rgba(20,18,14,0)');
  g.fillStyle = ss; g.fillRect(wx - fr - 12, sillY + sillH, ww + fr * 2 + 24, 14);

  // hotel juliet balconies: slim iron railings in front of the lower window
  if (kind === 'hotel') {
    const railY = wy + wh * 0.72;
    g.fillStyle = 'rgba(34,28,22,0.88)';
    g.fillRect(wx - fr - 6, railY, ww + fr * 2 + 12, 5);
    for (let x = wx - fr; x <= wx + ww + fr; x += 13) g.fillRect(x, railY, 2.5, wh * 0.28 + 8);
    g.fillStyle = 'rgba(220,204,170,0.35)'; g.fillRect(wx - fr - 6, railY, ww + fr * 2 + 12, 1.5);
  }
  return texture(c, { aniso: 8 });
}

/**
 * Emissive map matching a facade tile: only the window panes are drawn, lit in
 * warm or cool interior light, on a black backing. Tiled with the same UVs as the
 * albedo, so windows glow after dark while walls stay dark.
 */
export function facadeEmissiveTexture(kind) {
  const S = 256;
  const [c, g] = canvas(S, S);
  const rand = mulberry32(4242 + kind.length * 131 + kind.charCodeAt(0) * 17);
  g.fillStyle = '#000';
  g.fillRect(0, 0, S, S);

  const litWindow = (x, y, w, h, mode) => {
    const warm = mode === 'warm' || (mode === 'any' && rand() < 0.7);
    const gr = g.createLinearGradient(x, y, x + w * 0.35, y + h);
    const a = warm ? [255, 216, 150] : [214, 234, 255];
    const b = warm ? [255, 170, 92] : [150, 196, 236];
    const cTop = warm ? [255, 240, 208] : [240, 248, 255];
    gr.addColorStop(0, `rgb(${cTop[0]},${cTop[1]},${cTop[2]})`);
    gr.addColorStop(0.45, `rgb(${a[0]},${a[1]},${a[2]})`);
    gr.addColorStop(1, `rgb(${b[0]},${b[1]},${b[2]})`);
    g.save();
    g.beginPath(); g.rect(x, y, w, h); g.clip();
    g.globalAlpha = 0.55 + rand() * 0.45;
    g.fillStyle = gr; g.fillRect(x, y, w, h);
    // curtains / blinds silhouettes
    g.globalAlpha = 0.45;
    if (rand() < 0.55) {
      g.fillStyle = 'rgba(0,0,0,0.55)';
      const cw = w * (0.2 + rand() * 0.16);
      g.fillRect(x, y, cw, h); g.fillRect(x + w - cw, y, cw, h);
    }
    if (rand() < 0.4) {
      g.fillStyle = 'rgba(0,0,0,0.4)';
      const yy = y + h * (0.16 + rand() * 0.3);
      g.fillRect(x, y, w, yy - y);
    }
    if (rand() < 0.3) {
      g.fillStyle = 'rgba(0,0,0,0.45)';
      g.fillRect(x + w * (0.2 + rand() * 0.5), y + h * 0.62, w * 0.26, h * 0.38);
    }
    g.restore();
  };

  if (kind === 'curtain') {
    const SP = S * 0.19, cw = S / 3;
    for (let col = 0; col < 3; col++) {
      if (rand() < 0.34) litWindow(col * cw + 5, SP + 5, cw - 10, S - SP - 10, rand() < 0.7 ? 'warm' : 'cool');
      if (rand() < 0.35) { // dim lobby spill on the spandrel line
        g.fillStyle = 'rgba(255,214,150,0.10)'; g.fillRect(col * cw + 5, 0, cw - 10, SP);
      }
    }
  } else if (kind === 'glass') {
    const half = S / 2;
    for (let py = 0; py < 2; py++) for (let px = 0; px < 2; px++) {
      if (rand() < 0.52) litWindow(px * half + 6, py * half + 6, half - 12, half - 12, rand() < 0.55 ? 'warm' : 'cool');
    }
  } else if (kind === 'machiya') {
    const lx = S * 0.15, ly = S * 0.17, lw = S * 0.70, lh = S * 0.62;
    const gr = g.createLinearGradient(lx, ly, lx, ly + lh);
    gr.addColorStop(0, '#ffe9bf'); gr.addColorStop(0.6, '#ffc77e'); gr.addColorStop(1, '#c98c4c');
    g.fillStyle = gr; g.fillRect(lx, ly, lw, lh);
    g.fillStyle = 'rgba(0,0,0,0.62)';
    for (let x = lx + 90; x < lx + lw; x += 10) g.fillRect(x, ly, 3, lh);
    for (const fy of [0.22, 0.5, 0.78]) g.fillRect(lx, ly + lh * fy - 2, lw, 4);
  } else {
    const L = facadeLayout(kind);
    const wx = S * L.winX, wy = S * L.winY, ww = S * L.winW;
    const wh = S * (kind === 'shop' ? L.winHShop : L.winH);
    const prob = {
      apartment: 0.52, brick: 0.55, office: 0.68, shop: 0.95, concrete: 0.46,
      tower: 0.42, hotel: 0.55, mall: 0.9,
    }[kind] ?? 0.5;
    if (rand() < prob) {
      const mode = kind === 'office' ? (rand() < 0.6 ? 'cool' : 'warm')
        : (kind === 'shop' || kind === 'mall' || kind === 'hotel') ? 'warm'
        : 'any';
      litWindow(wx + 2, wy + 2, ww - 4, wh - 4, mode);
    }
    if (kind === 'shop') {
      g.fillStyle = 'rgba(255,196,120,0.20)';
      g.fillRect(wx, S - 46, ww, 10);
    }
  }
  return texture(c, { aniso: 4 });
}

/** Neon / LED sign board texture: glowing lettering on a dark or coloured panel. */
export function neonSignTexture(text, {
  bg = '#0a0c14', fg = '#ff2d7a', glow = null, border = null, vertical = false,
  sub = '', w, h, weight = 900, frame = true,
} = {}) {
  const W = w || (vertical ? 128 : 512);
  const H = h || (vertical ? 512 : 128);
  const [c, g] = canvas(W, H);
  // panel backing with a soft sheen
  const bgGrad = g.createLinearGradient(0, 0, W * 0.3, H);
  bgGrad.addColorStop(0, shade(bg, 1.35)); bgGrad.addColorStop(0.5, bg); bgGrad.addColorStop(1, shade(bg, 0.72));
  g.fillStyle = bgGrad; g.fillRect(0, 0, W, H);
  const sheen = g.createLinearGradient(0, 0, 0, H);
  sheen.addColorStop(0, 'rgba(255,255,255,0.14)'); sheen.addColorStop(0.35, 'rgba(255,255,255,0)'); sheen.addColorStop(1, 'rgba(0,0,0,0.28)');
  g.fillStyle = sheen; g.fillRect(0, 0, W, H);
  if (frame && border) {
    g.save();
    g.strokeStyle = border; g.lineWidth = Math.max(4, Math.min(W, H) * 0.045);
    g.shadowColor = border; g.shadowBlur = 14;
    roundRectPath(g, 8, 8, W - 16, H - 16, Math.min(W, H) * 0.14);
    g.stroke(); g.stroke();
    g.restore();
  }
  const glowCol = glow || fg;
  const drawGlow = (txt, x, y, size, col, maxW) => {
    g.save();
    g.font = `${weight} ${size}px "Arial Black", "Helvetica Neue", Arial, sans-serif`;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    if (maxW) {
      const m = g.measureText(txt).width;
      if (m > maxW) { size *= maxW / m; g.font = `${weight} ${size}px "Arial Black", "Helvetica Neue", Arial, sans-serif`; }
    }
    g.shadowColor = glowCol; g.shadowBlur = size * 0.42; g.fillStyle = col;
    g.fillText(txt, x, y); g.fillText(txt, x, y);
    g.shadowBlur = size * 0.12; g.fillStyle = mixHex(col, '#ffffff', 0.6);
    g.fillText(txt, x, y);
    g.restore();
  };
  if (vertical) {
    const chars = [...text].slice(0, 8);
    const subH = sub ? H * 0.14 : 0;
    const cell = (H * 0.9 - subH) / chars.length;
    const size = Math.min(W * 0.68, cell * 0.92);
    chars.forEach((ch, i) => drawGlow(ch, W / 2, H * 0.05 + (i + 0.5) * cell, size, fg, W * 0.82));
    if (sub) drawGlow(sub, W / 2, H - H * 0.085, Math.min(W * 0.2, subH * 0.72), glowCol, W * 0.86);
  } else {
    const len = Math.max(1, [...text].length);
    const subH = sub ? H * 0.26 : 0;
    const mainSize = Math.min(H * 0.58, (W * 0.84) / (len * 0.66));
    const cy = sub ? H * 0.42 : H * 0.5;
    drawGlow(text, W / 2, cy, mainSize, fg, W * 0.86);
    if (sub) drawGlow(sub, W / 2, H * 0.8, Math.min(H * 0.2, (W * 0.8) / (Math.max(1, [...sub].length) * 0.62)), glowCol, W * 0.84);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  capAnisotropy(t, 8);
  return t;
}

/** Large rooftop / wall advertising billboard artwork. */
export function billboardTexture(spec = {}) {
  const W = 768, H = 384;
  const [c, g] = canvas(W, H);
  const {
    brand = 'HORIZON', tagline = '', sub = '', style = 'sunset',
    bg = ['#1b2a6b', '#ff7e5f'], fg = '#ffffff', accent = '#ffd166',
  } = spec;
  if (style === 'sunset') {
    const gr = g.createLinearGradient(0, 0, 0, H);
    gr.addColorStop(0, '#23134f'); gr.addColorStop(0.42, '#b83f73'); gr.addColorStop(0.72, '#ff8a5b'); gr.addColorStop(1, '#ffd08a');
    g.fillStyle = gr; g.fillRect(0, 0, W, H);
    // striped retro sun
    const sx = W * 0.76, sy = H * 0.48, sr = H * 0.30;
    const sg = g.createLinearGradient(0, sy - sr, 0, sy + sr);
    sg.addColorStop(0, '#fff3b0'); sg.addColorStop(0.55, '#ffb347'); sg.addColorStop(1, '#ff5e62');
    g.fillStyle = sg; g.beginPath(); g.arc(sx, sy, sr, 0, 6.283); g.fill();
    g.fillStyle = '#d8526e';
    for (let k = 0; k < 5; k++) { const yy = sy + sr * (0.22 + k * 0.16); g.fillRect(sx - sr, yy, sr * 2, 3 + k * 2.4); }
    // palm / skyline silhouettes
    g.fillStyle = 'rgba(26,12,44,0.82)';
    g.fillRect(0, H * 0.80, W, H * 0.2);
    for (let k = 0; k < 14; k++) {
      const bw = 26 + ((k * 37) % 34), bh = 30 + ((k * 53) % 88);
      g.fillRect(k * (W / 13) - 6, H * 0.80 - bh, bw, bh);
    }
    // palm fronds
    g.strokeStyle = 'rgba(26,12,44,0.9)'; g.lineWidth = 7; g.lineCap = 'round';
    g.beginPath(); g.moveTo(W * 0.09, H); g.quadraticCurveTo(W * 0.10, H * 0.6, W * 0.13, H * 0.34); g.stroke();
    for (let k = 0; k < 7; k++) {
      const a = -Math.PI * 0.95 + k * 0.34;
      g.beginPath(); g.moveTo(W * 0.13, H * 0.34);
      g.quadraticCurveTo(W * 0.13 + Math.cos(a) * 56, H * 0.34 + Math.sin(a) * 42 - 26, W * 0.13 + Math.cos(a) * 96, H * 0.34 + Math.sin(a) * 66 + 20);
      g.stroke();
    }
  } else if (style === 'neon') {
    const gr = g.createLinearGradient(0, 0, W, H);
    gr.addColorStop(0, '#070b1c'); gr.addColorStop(0.55, '#141a3c'); gr.addColorStop(1, '#2a0f3d');
    g.fillStyle = gr; g.fillRect(0, 0, W, H);
    g.save(); g.lineWidth = 3;
    for (let k = 0; k < 9; k++) {
      g.strokeStyle = k % 2 ? 'rgba(255,60,170,0.5)' : 'rgba(60,220,255,0.45)';
      g.shadowColor = g.strokeStyle; g.shadowBlur = 12;
      g.beginPath(); g.moveTo(W * 0.52 + k * 26, -10); g.lineTo(W * 0.52 + k * 26 - 90, H + 10); g.stroke();
    }
    g.restore();
    g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillRect(0, 0, W * 0.56, H);
  } else if (style === 'ocean') {
    const gr = g.createLinearGradient(0, 0, 0, H);
    gr.addColorStop(0, '#062a4a'); gr.addColorStop(0.5, '#0e6f96'); gr.addColorStop(1, '#39c2c9');
    g.fillStyle = gr; g.fillRect(0, 0, W, H);
    g.fillStyle = 'rgba(255,244,200,0.9)'; g.beginPath(); g.arc(W * 0.78, H * 0.26, 46, 0, 6.283); g.fill();
    g.fillStyle = 'rgba(255,255,255,0.16)';
    for (let k = 0; k < 5; k++) {
      g.beginPath(); g.moveTo(0, H * (0.62 + k * 0.085));
      for (let x = 0; x <= W; x += 24) g.lineTo(x, H * (0.62 + k * 0.085) + Math.sin(x * 0.022 + k * 1.3) * 12);
      g.lineTo(W, H); g.lineTo(0, H); g.fill();
    }
    // leaping fish silhouette
    g.fillStyle = 'rgba(4,30,52,0.85)';
    g.save(); g.translate(W * 0.74, H * 0.5); g.rotate(-0.35);
    g.beginPath(); g.ellipse(0, 0, 74, 24, 0, 0, 6.283); g.fill();
    g.beginPath(); g.moveTo(66, 0); g.lineTo(116, -30); g.lineTo(108, 0); g.lineTo(116, 30); g.closePath(); g.fill();
    g.restore();
  } else if (style === 'auto') {
    const gr = g.createLinearGradient(0, 0, W, H);
    gr.addColorStop(0, '#0b0d12'); gr.addColorStop(0.5, '#232a36'); gr.addColorStop(1, '#3a1418');
    g.fillStyle = gr; g.fillRect(0, 0, W, H);
    g.save(); g.strokeStyle = 'rgba(255,255,255,0.16)'; g.lineWidth = 5;
    for (let k = 0; k < 12; k++) { const y = H * (0.14 + k * 0.07); g.beginPath(); g.moveTo(W * 0.48 - k * 20, y); g.lineTo(W * 0.48 + 150 + k * 34, y - 26 - k * 2); g.stroke(); }
    g.restore();
    // stylised car silhouette
    g.fillStyle = 'rgba(8,10,14,0.92)';
    g.beginPath();
    g.moveTo(W * 0.56, H * 0.86); g.lineTo(W * 0.60, H * 0.68); g.quadraticCurveTo(W * 0.68, H * 0.56, W * 0.78, H * 0.54);
    g.quadraticCurveTo(W * 0.88, H * 0.56, W * 0.93, H * 0.68); g.lineTo(W * 0.98, H * 0.72); g.lineTo(W * 0.98, H * 0.86); g.closePath(); g.fill();
    g.fillStyle = '#ff3b30'; g.fillRect(W * 0.92, H * 0.72, W * 0.05, 6);
    g.fillStyle = '#e8eef5';
    for (const wx of [0.63, 0.9]) { g.beginPath(); g.arc(W * wx, H * 0.86, 26, 0, 6.283); g.fill(); }
    g.fillStyle = '#0b0d12';
    for (const wx of [0.63, 0.9]) { g.beginPath(); g.arc(W * wx, H * 0.86, 11, 0, 6.283); g.fill(); }
  } else { // 'sale' / bright
    const gr = g.createLinearGradient(0, 0, W, H);
    gr.addColorStop(0, bg[0]); gr.addColorStop(1, bg[1]);
    g.fillStyle = gr; g.fillRect(0, 0, W, H);
    g.fillStyle = 'rgba(255,255,255,0.12)';
    for (let k = 0; k < 8; k++) { g.save(); g.translate(k * 130 - 60, 0); g.rotate(-0.35); g.fillRect(0, -80, 34, H + 200); g.restore(); }
  }
  // border
  g.strokeStyle = 'rgba(255,255,255,0.28)'; g.lineWidth = 8; g.strokeRect(4, 4, W - 8, H - 8);

  // typography block, left-aligned unless the left side is clear
  const left = style === 'sunset' || style === 'auto' ? W * 0.05 : W * 0.05;
  const maxW = W * 0.52;
  const fit = (txt, size, weight, maxWidth) => {
    g.font = `${weight} ${size}px "Arial Black", "Helvetica Neue", Arial, sans-serif`;
    const m = g.measureText(txt).width;
    if (m > maxWidth) { size *= maxWidth / m; g.font = `${weight} ${size}px "Arial Black", "Helvetica Neue", Arial, sans-serif`; }
    return size;
  };
  const shadow = 'rgba(0,0,0,0.5)';
  if (sub) {
    g.font = '700 26px "Helvetica Neue", Arial, sans-serif'; g.textAlign = 'left'; g.textBaseline = 'middle';
    g.fillStyle = accent; g.fillText(sub.toUpperCase(), left, H * 0.2);
    g.fillRect(left, H * 0.245, 70, 4);
  }
  const bSize = fit(brand.toUpperCase(), H * 0.36, 900, maxW);
  g.textAlign = 'left'; g.textBaseline = 'middle';
  g.fillStyle = shadow; g.fillText(brand.toUpperCase(), left + 5, H * 0.50 + 5);
  g.fillStyle = fg; g.fillText(brand.toUpperCase(), left, H * 0.50);
  if (tagline) {
    const tSize = fit(tagline, H * 0.125, 700, maxW);
    g.fillStyle = accent; g.fillText(tagline, left, H * 0.50 + bSize * 0.56 + tSize * 0.1 + 8);
    void tSize;
  }
  // corner badge
  g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillRect(W - 150, H - 54, 126, 34);
  g.fillStyle = '#fff'; g.font = '700 18px "Helvetica Neue", Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('HARBOR CITY', W - 87, H - 36);

  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  capAnisotropy(t, 8);
  return t;
}

/** Soft white radial glow sprite (tinted by material colour): lamp pools, halos, tail glows. */
export function radialGlowTexture(power = 2.0) {
  const S = 128;
  const [c, g] = canvas(S, S);
  const img = g.createImageData(S, S);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const dx = (x + 0.5) / S * 2 - 1, dy = (y + 0.5) / S * 2 - 1;
    const d = Math.min(1, Math.hypot(dx, dy));
    const a = Math.pow(1 - d, power);
    const i = (y * S + x) * 4;
    img.data[i] = img.data[i + 1] = img.data[i + 2] = 255;
    img.data[i + 3] = Math.round(a * 255);
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  capAnisotropy(t, 4);
  return t;
}

/**
 * Streetlight ground pool: the soft super-elliptical patch a cobra-head LED lamp
 * throws across the road and pavement. Rounded-rectangle falloff with two gentle
 * "batwing" lobes along the road axis and a clean zero edge so the quad boundary
 * never shows. White RGB + alpha mask, tinted by the material colour.
 */
export function lampPoolTexture() {
  const S = 256;
  const [c, g] = canvas(S, S);
  const img = g.createImageData(S, S);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const u = ((x + 0.5) / S) * 2 - 1; // across the road
    const v = ((y + 0.5) / S) * 2 - 1; // along the road
    const au = Math.abs(u), av = Math.abs(v);
    // super-elliptical distance: a broad, slightly squarish pool rather than a round blob
    const d = Math.pow(Math.pow(au, 2.5) + Math.pow(av, 2.15), 1 / 2.3);
    let a = Math.pow(Math.max(0, 1 - d), 1.45);
    // batwing distribution: a little extra light thrown forward/back along the street
    a *= 0.86 + 0.26 * Math.exp(-Math.pow((av - 0.42) / 0.24, 2)) * Math.exp(-u * u * 2.6);
    // warm hot spot where the lamp is closest to the surface
    a += 0.10 * Math.exp(-(u * u * 5.0 + v * v * 2.6));
    // guarantee a clean zero at the quad edge
    a *= Math.max(0, 1 - Math.pow(Math.max(au, av), 10));
    const i = (y * S + x) * 4;
    img.data[i] = img.data[i + 1] = img.data[i + 2] = 255;
    img.data[i + 3] = Math.round(Math.min(1, Math.max(0, a)) * 255);
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  capAnisotropy(t, 4);
  return t;
}

/**
 * Wet-asphalt sign reflection streak: a soft vertical light smear with broken
 * ripple bands. Used additively on the road under neon / billboards when wet.
 */
export function wetStreakTexture() {
  const W = 64, H = 256;
  const [c, g] = canvas(W, H);
  const img = g.createImageData(W, H);
  const rand = mulberry32(771);
  const phase = Array.from({ length: 12 }, () => rand() * 6.28);
  for (let y = 0; y < H; y++) {
    const v = (y + 0.5) / H;
    const envY = Math.sin(v * Math.PI);
    const ripple = 0.72 + 0.28 * Math.sin(v * 38 + Math.sin(v * 13 + phase[0]) * 2.0) * Math.sin(v * 9 + phase[1]);
    for (let x = 0; x < W; x++) {
      const u = (x + 0.5) / W * 2 - 1;
      const wob = Math.sin(v * 22 + phase[2]) * 0.10;
      const envX = Math.exp(-Math.pow((u - wob) / 0.42, 2));
      const a = Math.max(0, envY * envY * ripple * envX);
      const i = (y * W + x) * 4;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = 255;
      img.data[i + 3] = Math.round(clamp(a * 255, 0, 255));
    }
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  capAnisotropy(t, 4);
  return t;
}
