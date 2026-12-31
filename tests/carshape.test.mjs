import assert from 'node:assert/strict';
import { buildBody, buildGlass, params, profile, DIM, endZ, flankX, topY } from '../src/game/carShape.js';

let pass = 0;
const t = (name, fn) => { try { fn(); pass++; console.log('ok  ', name); } catch (e) { console.log('FAIL', name, '\n    ', e.message); process.exitCode = 1; } };

const B = buildBody();
const P = B.positions;
const v = (i) => [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]];

t('mesh has plenty of sections and is indexed sanely', () => {
  assert.ok(B.stationCount > 60, 'stations ' + B.stationCount);
  assert.equal(B.indices.length % 3, 0);
  assert.ok(Math.max(...B.indices) < P.length / 3);
  assert.ok(B.shellIndices.length < B.indices.length && B.shellIndices.length > B.indices.length * 0.8, 'shell drops only window quads');
});
t('every face winds outwards (closed surface, no inside-out roof)', () => {
  let bad = 0, total = 0;
  for (let f = 0; f < B.indices.length; f += 3) {
    const a = v(B.indices[f]), b = v(B.indices[f + 1]), c = v(B.indices[f + 2]);
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
    const len = Math.hypot(...n);
    if (len < 1e-9) continue; // degenerate
    total++;
    const cen = [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3];
    const P0 = params(cen[2]);
    const midY = (P0.y0 + P0.yr + P0.crown) / 2; // centre of this cross-section
    // a flat end cap has its normal along +-z; everything else is judged in the section plane
    const inPlane = n[0] * cen[0] + n[1] * (cen[1] - midY);
    const endCap = Math.abs(n[2]) / len > 0.99;
    // Wheel arches are concave recesses: the faces lining the inside of the well rightly
    // face inwards/down towards the tyre. They are not body-shell winding errors.
    const wheelWell = P0.arch === 1 && Math.abs(cen[0]) < 0.86 && cen[1] < 0.8;
    const ok = wheelWell || (endCap ? (cen[2] < 0 ? n[2] < 0 : n[2] > 0) : inPlane / len > -1e-6 || Math.abs(inPlane / len) < 0.02);
    if (!ok) bad++;
  }
  assert.ok(total > 2000, 'faces ' + total);
  assert.equal(bad, 0, bad + ' inward faces of ' + total);
});
t('overall dimensions match a Porsche 911-style sports coupe', () => {
  let minx = 1e9, maxx = -1e9, miny = 1e9, maxy = -1e9, minz = 1e9, maxz = -1e9;
  for (let i = 0; i < P.length / 3; i++) { const [x, y, z] = v(i); minx = Math.min(minx, x); maxx = Math.max(maxx, x); miny = Math.min(miny, y); maxy = Math.max(maxy, y); minz = Math.min(minz, z); maxz = Math.max(maxz, z); }
  assert.ok(Math.abs(maxx - minx - 1.88) < 0.04, 'width ' + (maxx - minx));
  assert.ok(Math.abs(maxz - minz - 4.52) < 0.03, 'length ' + (maxz - minz));
  assert.ok(Math.abs(maxy - 1.30) < 0.06, 'roof ' + maxy);
  assert.ok(miny > 0.12 && miny < 0.22, 'ground clearance ' + miny);
});
t('body is left/right symmetric', () => {
  const set = new Set();
  for (let i = 0; i < P.length / 3; i++) { const [x, y, z] = v(i); set.add(`${x.toFixed(4)},${y.toFixed(4)},${z.toFixed(4)}`); }
  for (let i = 0; i < P.length / 3; i++) { const [x, y, z] = v(i); assert.ok(set.has(`${(-x).toFixed(4)},${y.toFixed(4)},${z.toFixed(4)}`), 'no mirror for ' + [x, y, z]); }
});
t('roof is continuous: section height varies smoothly front to back (no holes or spikes)', () => {
  let prev = null, maxJump = 0;
  for (let z = -2.2; z <= 2.2; z += 0.02) { const y = params(z).yr + params(z).crown; if (prev !== null) maxJump = Math.max(maxJump, Math.abs(y - prev)); prev = y; }
  assert.ok(maxJump < 0.025, 'max step ' + maxJump);
});
t('wheel arches are cut at both axles and clear the tyres', () => {
  for (const zc of [-DIM.wheelZ, DIM.wheelZ]) {
    const p = params(zc);
    assert.equal(p.arch, 1);
    assert.ok(p.ya > DIM.wheelR + 0.38, 'arch top ' + p.ya);
    assert.ok(p.wl < DIM.wheelX - 0.1, 'recess wall ' + p.wl + ' must sit inboard of the tyre');
    assert.ok(p.wm > DIM.wheelX + 0.1, 'fender must overhang the tyre');
  }
  assert.equal(params(0).arch, 0);
});
t('profile polyline is ordered (x never grows going up the greenhouse, y never drops after the sill)', () => {
  for (let z = -2.28; z <= 2.28; z += 0.03) {
    const pr = profile(params(z));
    for (let i = 3; i < pr.length - 1; i++) assert.ok(pr[i + 1][1] >= pr[i][1] - 1e-6, `y order at z=${z.toFixed(2)} i=${i}: ${pr[i][1]} -> ${pr[i + 1][1]}`);
    for (let i = 7; i < pr.length - 1; i++) assert.ok(pr[i + 1][0] <= pr[i][0] + 1e-6, `x order at z=${z.toFixed(2)} i=${i}`);
  }
});
t('glass sits just outside the body and inside the car outline', () => {
  const G = buildGlass();
  const check = (m, name) => {
    for (let i = 0; i < m.positions.length; i += 3) {
      const [x, y, z] = [m.positions[i], m.positions[i + 1], m.positions[i + 2]];
      assert.ok(Number.isFinite(x + y + z), name + ' NaN');
      assert.ok(Math.abs(x) < 0.96 && y > 0.8 && y < 1.34 && z > -1.05 && z < 1.45, `${name} out of range ${[x, y, z]}`);
    }
  };
  check(G.windshield, 'windshield'); check(G.rear, 'rear');
  G.sideR.forEach((m, k) => check(m, 'sideR' + k)); G.sideL.forEach((m, k) => check(m, 'sideL' + k));
  const mid = G.sideR[0].positions;
  const x = mid[(Math.floor(mid.length / 6)) * 3];
  assert.ok(x > 0.7, 'side glass x ' + x);
});
t('front / rear surface lookup for lamps', () => {
  const zf = endZ(0.64, 0.62, -1), zr = endZ(0.64, 0.695, +1);
  assert.ok(zf < -2.0 && zf > -2.27, 'front z ' + zf);
  assert.ok(zr > 2.05 && zr < 2.27, 'rear z ' + zr);
  assert.ok(flankX(params(0), 0.78) > 0.85);
  assert.ok(topY(params(0.1), 0) > 1.25);
});
console.log(pass + ' passed');
