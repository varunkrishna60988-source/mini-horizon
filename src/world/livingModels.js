import * as THREE from 'three';
import { mergeColoured } from './utils.js';

// ---------------------------------------------------------------------------
// Low-poly, deterministic geometry for the living city: AI traffic vehicles of
// several archetypes (baked metallic paint vertex colours + separate bright
// lamp geometry) and pedestrians with varied clothing.
// All vehicles face local -Z (front), matching the route heading convention.
// ---------------------------------------------------------------------------

function box(parts, w, h, d, color, x, y, z, rx = 0, ry = 0, rz = 0) {
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')),
    new THREE.Vector3(1, 1, 1)
  );
  parts.push({ geo: new THREE.BoxGeometry(w, h, d), color, matrix: m });
}
function wheel(parts, r, wd, x, y, z) {
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, Math.PI / 2)),
    new THREE.Vector3(1, 1, 1)
  );
  parts.push({ geo: new THREE.CylinderGeometry(r, r, wd, 12), color: '#14161a', matrix: m });
  const hub = new THREE.Matrix4().compose(
    new THREE.Vector3(x + Math.sign(x) * wd * 0.48, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, Math.PI / 2)),
    new THREE.Vector3(1, 1, 1)
  );
  parts.push({ geo: new THREE.CylinderGeometry(r * 0.55, r * 0.55, wd * 0.12, 10), color: '#9aa3ab', matrix: hub });
}

const GLASS = '#1b2f40';
const DARK = '#1c2025';
const CHROME = '#b8c0c7';

/**
 * Build a vehicle of the given archetype painted `color`.
 * Returns { body: BufferGeometry, lights: BufferGeometry, radius, length }.
 */
export function vehicleGeometry(type, color) {
  const parts = [];
  const lightParts = [];
  const headC = '#fff3d2', tailC = '#ff2a20';
  let length = 4.4, radius = 1.35;

  if (type === 'bus') {
    length = 9.2; radius = 2.45;
    box(parts, 2.35, 1.0, 9.2, color, 0, 0.95, 0);            // lower body
    box(parts, 2.35, 1.5, 9.2, color, 0, 2.1, 0);             // upper body
    box(parts, 2.39, 0.78, 7.9, GLASS, 0, 2.28, 0.35);        // window band
    box(parts, 2.2, 1.15, 0.08, GLASS, 0, 2.05, -4.61);       // windscreen
    box(parts, 2.1, 0.9, 0.06, GLASS, 0, 2.2, 4.61);          // rear window
    box(parts, 2.2, 0.12, 9.0, '#c9cdd2', 0, 2.9, 0);         // roof
    box(parts, 1.5, 0.28, 3.4, '#d9dde0', 0, 3.2, 0.6);       // roof AC pod
    box(parts, 0.08, 2.05, 1.0, DARK, -1.2, 1.72, -3.3);      // door
    box(parts, 0.05, 2.05, 1.0, GLASS, -1.22, 1.85, -3.3);
    box(parts, 2.4, 0.28, 0.3, DARK, 0, 0.42, -4.55);         // bumpers
    box(parts, 2.4, 0.28, 0.3, DARK, 0, 0.42, 4.55);
    box(parts, 1.4, 0.22, 0.06, '#0f1216', 0, 1.25, -4.62);   // destination board
    for (const s of [-1, 1]) {
      wheel(parts, 0.48, 0.32, s * 1.02, 0.48, -3.05);
      wheel(parts, 0.48, 0.32, s * 1.02, 0.48, 3.05);
      box(lightParts, 0.34, 0.2, 0.06, headC, s * 0.82, 0.92, -4.62);
      box(lightParts, 0.4, 0.24, 0.06, tailC, s * 0.82, 1.1, 4.62);
    }
  } else if (type === 'van') {
    length = 5.0; radius = 1.55;
    box(parts, 1.98, 1.55, 4.95, color, 0, 1.12, 0.04);       // main box body
    box(parts, 1.9, 0.55, 1.15, color, 0, 0.92, -2.0);        // bonnet
    box(parts, 1.86, 0.6, 0.08, GLASS, 0, 1.54, -2.32, -0.32);// raked windscreen
    box(parts, 2.02, 0.52, 3.3, GLASS, 0, 1.56, 0.62);        // side glazing band
    box(parts, 1.88, 0.1, 4.5, '#e3e5e6', 0, 1.94, 0.2);      // roof
    box(parts, 1.4, 0.12, 2.6, '#c9ccd0', 0, 2.05, 0.3);      // roof rails
    box(parts, 1.99, 0.16, 4.9, DARK, 0, 0.48, 0);            // sill
    box(parts, 1.9, 0.5, 0.07, GLASS, 0, 1.56, 2.52);         // rear doors glass
    box(parts, 1.9, 0.1, 0.08, CHROME, 0, 0.92, 2.54);
    box(parts, 2.0, 0.24, 0.24, DARK, 0, 0.5, -2.46);
    box(parts, 2.0, 0.24, 0.24, DARK, 0, 0.5, 2.48);
    for (const s of [-1, 1]) {
      wheel(parts, 0.36, 0.26, s * 0.9, 0.36, -1.55);
      wheel(parts, 0.36, 0.26, s * 0.9, 0.36, 1.6);
      box(lightParts, 0.34, 0.18, 0.06, headC, s * 0.66, 0.96, -2.5);
      box(lightParts, 0.16, 0.42, 0.06, tailC, s * 0.82, 1.16, 2.52);
    }
  } else if (type === 'hatch') {
    length = 3.8; radius = 1.3;
    box(parts, 1.74, 0.5, 3.8, color, 0, 0.62, 0);
    box(parts, 1.62, 0.5, 2.0, GLASS, 0, 1.08, 0.22);
    box(parts, 1.56, 0.08, 1.72, color, 0, 1.35, 0.26);
    box(parts, 0.12, 0.46, 0.12, color, -0.8, 1.08, -0.55);
    box(parts, 0.12, 0.46, 0.12, color, 0.8, 1.08, -0.55);
    box(parts, 0.12, 0.46, 0.12, color, -0.8, 1.08, 0.98);
    box(parts, 0.12, 0.46, 0.12, color, 0.8, 1.08, 0.98);
    box(parts, 0.08, 0.34, 0.06, GLASS, 0, 1.08, -0.76, -0.3);
    box(parts, 1.76, 0.2, 0.2, DARK, 0, 0.4, -1.82);
    box(parts, 1.76, 0.2, 0.2, DARK, 0, 0.4, 1.82);
    box(parts, 0.9, 0.14, 0.05, '#101317', 0, 0.6, -1.9);
    for (const s of [-1, 1]) {
      wheel(parts, 0.31, 0.22, s * 0.82, 0.31, -1.2);
      wheel(parts, 0.31, 0.22, s * 0.82, 0.31, 1.22);
      box(lightParts, 0.3, 0.12, 0.06, headC, s * 0.56, 0.74, -1.92);
      box(lightParts, 0.3, 0.13, 0.06, tailC, s * 0.6, 0.86, 1.92);
    }
  } else { // sedan / taxi
    length = 4.45; radius = 1.38;
    box(parts, 1.82, 0.52, 4.42, color, 0, 0.63, 0);
    box(parts, 1.74, 0.2, 1.3, color, 0, 0.94, -1.45, 0.05);    // bonnet
    box(parts, 1.72, 0.18, 0.95, color, 0, 0.95, 1.65, -0.04);  // boot
    box(parts, 1.6, 0.45, 2.2, GLASS, 0, 1.13, 0.08);          // glasshouse
    box(parts, 1.52, 0.08, 1.72, color, 0, 1.39, 0.1);         // roof
    box(parts, 0.12, 0.43, 0.12, color, -0.79, 1.13, -0.66);   // pillars
    box(parts, 0.12, 0.43, 0.12, color, 0.79, 1.13, -0.66);
    box(parts, 0.12, 0.43, 0.12, color, -0.79, 1.13, 0.82);
    box(parts, 0.12, 0.43, 0.12, color, 0.79, 1.13, 0.82);
    box(parts, 1.84, 0.2, 0.22, DARK, 0, 0.42, -2.16);
    box(parts, 1.84, 0.2, 0.22, DARK, 0, 0.42, 2.16);
    box(parts, 0.92, 0.15, 0.05, '#101317', 0, 0.6, -2.22);
    box(parts, 1.7, 0.07, 0.06, CHROME, 0, 0.74, -2.23);
    for (const s of [-1, 1]) {
      wheel(parts, 0.33, 0.24, s * 0.87, 0.33, -1.4);
      wheel(parts, 0.33, 0.24, s * 0.87, 0.33, 1.42);
      box(lightParts, 0.38, 0.12, 0.06, headC, s * 0.6, 0.78, -2.22);
      box(lightParts, 0.42, 0.11, 0.06, tailC, s * 0.58, 0.86, 2.22);
    }
    if (type === 'taxi') {
      box(parts, 0.56, 0.2, 0.24, '#fff6df', 0, 1.53, 0.1);
      box(parts, 0.6, 0.06, 0.28, '#2b3138', 0, 1.65, 0.1);
      box(parts, 1.86, 0.08, 2.6, '#2a5a46', 0, 0.76, 0.1);
      for (const s of [-1, 1]) box(lightParts, 0.2, 0.07, 0.07, '#ffe9a8', s * 0.3, 1.6, -0.07);
    }
  }

  return { body: mergeColoured(parts), lights: mergeColoured(lightParts), radius, length };
}

/** Clothing / palette list for pedestrians (jacket, trousers, skin, hair, accent). */
export const PED_PALETTES = [
  ['#2f4b7c', '#20242c', '#e8b98f', '#2b1d16', '#b23a48'],
  ['#b04a3e', '#2d3440', '#f0c9a4', '#1b1512', '#f2e3c8'],
  ['#3d7a5a', '#22262b', '#c98f66', '#3a2a1e', '#e9c46a'],
  ['#e1d9c8', '#394a63', '#f2cba6', '#5a4632', '#c65d4b'],
  ['#5b3e7a', '#1f2126', '#a8724e', '#120e0c', '#f4d06f'],
  ['#d9a441', '#2f3a45', '#e8bc92', '#6b4a2a', '#3b6ea5'],
  ['#2b7f8f', '#2a2d33', '#f0c39c', '#221812', '#f7f1e3'],
  ['#8c3b5a', '#262b33', '#d6a27a', '#33231a', '#7fd1c1'],
];

/** Shared geometry set for pedestrians, one per palette. Local front is -Z. */
export function pedestrianGeometry(pal) {
  const [jacket, pants, skin, hair, accent] = pal;
  const parts = [];
  // legs & shoes
  for (const s of [-1, 1]) {
    box(parts, 0.17, 0.78, 0.2, pants, s * 0.115, 0.42, 0, s * 0.04);
    box(parts, 0.18, 0.1, 0.3, '#1a1c20', s * 0.115, 0.055, -0.045);
  }
  // torso, jacket hem, bag
  box(parts, 0.44, 0.6, 0.25, jacket, 0, 1.1, 0);
  box(parts, 0.46, 0.1, 0.27, accent, 0, 0.84, 0);
  box(parts, 0.3, 0.32, 0.12, accent, 0.02, 1.1, 0.19); // backpack
  // arms (slightly out, walking swing baked)
  for (const s of [-1, 1]) {
    box(parts, 0.12, 0.56, 0.15, jacket, s * 0.29, 1.08, s * 0.05, s * 0.16, 0, s * -0.08);
    box(parts, 0.11, 0.13, 0.12, skin, s * 0.31, 0.78, s * 0.1);
  }
  // neck, head, hair
  box(parts, 0.12, 0.1, 0.12, skin, 0, 1.45, 0);
  parts.push({ geo: new THREE.SphereGeometry(0.135, 10, 8), color: skin, matrix: new THREE.Matrix4().makeTranslation(0, 1.6, 0) });
  parts.push({ geo: new THREE.SphereGeometry(0.145, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.58), color: hair, matrix: new THREE.Matrix4().compose(new THREE.Vector3(0, 1.63, 0.02), new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.18, 0, 0)), new THREE.Vector3(1, 1, 1)) });
  box(parts, 0.27, 0.1, 0.22, hair, 0, 1.66, 0.06);
  if (pal[3] === '#e1d9c8' || pal === PED_PALETTES[3]) {
    // sun hat for one palette
    box(parts, 0.44, 0.04, 0.44, '#e8d7a8', 0, 1.72, 0);
    box(parts, 0.28, 0.12, 0.28, '#e8d7a8', 0, 1.78, 0);
  }
  return mergeColoured(parts);
}
