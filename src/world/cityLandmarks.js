import * as THREE from 'three';

// Modern landmark architecture for Harbor City: glass curtain-wall skyscrapers,
// precast residential towers, the Grand Horizon Hotel and Harbor City Mall.
// Pure geometry builders driven by the helpers in city.js (B) so all trim shares
// the same merged detail mesh and all signs share the city's night-glow registry.

const GLASS_BRANDS = ['HORIZON', 'AURORA', 'NEXUS', 'ORBIT', 'LUMEN', 'ZENITH', 'KOBE', 'SAKURA'];
const BOARD_BRANDS = ['HORIZON', 'NEXUS', 'ORBIT', 'AURORA', 'LUMEN', 'ZENITH'];
const BOARD_PALETTES = [
  { bg: '#0b1030', fg: '#ffffff', accent: '#ffd166', glow: '#4da3ff', border: '#4da3ff', sub: 'HARBOR CITY' },
  { bg: '#1a0620', fg: '#fff0f7', accent: '#ff7ad9', glow: '#ff2d95', border: '#ff2d95', sub: 'NIGHT DISTRICT' },
  { bg: '#041a1c', fg: '#eaffff', accent: '#7df9ff', glow: '#18e0ff', border: '#18e0ff', sub: 'LIVE' },
  { bg: '#220a05', fg: '#fff3e0', accent: '#ffc46b', glow: '#ff7a1a', border: '#ff9d2e', sub: 'DOWNTOWN' },
];

export function buildLandmark(B, kind, W_, D_, floors, opts = {}) {
  const F = B.F;
  const base = F.oy;
  const r = B.rand;
  const z0 = -W_ / 2;
  const z1 = W_ / 2;
  if (kind === 'curtain') return glassTower();
  if (kind === 'tower') return resTower();
  if (kind === 'hotel') return grandHotel();
  if (kind === 'mall') return shoppingMall();
  return;

  // ------------------------------------------------------------------ glass skyscraper
  function glassTower() {
    const FH = 3.6, podH = 8.2, podF = 2;
    const topY = base + podH + (floors - podF) * FH;
    const tint = [0.96, 0.985, 1.0];
    const bi = Math.max(0, opts.brand ? GLASS_BRANDS.indexOf(opts.brand) : Math.floor(r() * GLASS_BRANDS.length));
    const brand = opts.brand || GLASS_BRANDS[bi];
    // accent colour is tied to the brand so each brand reuses one cached sign texture
    const accent = opts.accent || ['#4da3ff', '#18e0ff', '#ff4fd8', '#ffb347', '#9b7bff'][bi % 5];
    // glazed podium with a polished roof terrace
    B.boxWalls('mall', -0.7, D_ + 0.7, z0 - 0.8, z1 + 0.8, base, base + podH, [0.95, 0.95, 0.96], base);
    B.flatTop(-0.7, D_ + 0.7, z0 - 0.8, z1 + 0.8, base + podH, [0.55, 0.58, 0.62]);
    // podium parapet / terrace rail
    B.bx(D_ + 1.7, 0.55, 0.28, '#c7d0d8', D_ / 2, base + podH + 0.28, z0 - 0.82);
    B.bx(D_ + 1.7, 0.55, 0.28, '#c7d0d8', D_ / 2, base + podH + 0.28, z1 + 0.82);
    B.bx(0.28, 0.55, W_ + 1.8, '#c7d0d8', -0.82, base + podH + 0.28, 0);
    // curtain-wall shaft, set back from the podium
    const sx0 = 2.3, sx1 = D_ - 2.3, sz0 = z0 + 2.6, sz1 = z1 - 2.6;
    const sW = sz1 - sz0, sD = sx1 - sx0, cx = (sx0 + sx1) / 2;
    B.boxWalls('curtain', sx0, sx1, sz0, sz1, base + podH - 0.4, topY, tint, base + podH);
    B.flatTop(sx0, sx1, sz0, sz1, topY, [0.58, 0.62, 0.66]);
    // aluminium corner pilasters + horizontal mechanical-floor bands
    const alu = '#c9d3dc', aluDark = '#7f8b96';
    for (const px of [sx0, sx1]) for (const pz of [sz0, sz1]) {
      B.bx(0.62, topY - base - podH + 0.6, 0.62, alu, px, (topY + base + podH) / 2, pz);
    }
    const bandStep = 5;
    for (let f = bandStep; f < floors - podF; f += bandStep) {
      const y = base + podH + f * FH;
      B.bx(sD + 0.36, 0.34, sW + 0.36, alu, cx, y, 0);
      B.bx(sD + 0.5, 0.10, sW + 0.5, aluDark, cx, y - 0.24, 0);
    }
    // vertical accent fins on the street face
    for (let k = 0; k <= 4; k++) {
      const lz = sz0 + (k / 4) * sW;
      B.bx(0.22, topY - base - podH - 2, 0.16, k % 2 ? alu : '#e3e9ee', sx0 - 0.08, (topY + base + podH) / 2 + 0.6, lz);
    }
    // stepped crown + spire
    const crownTint = [0.93, 0.96, 1.0];
    const t1x0 = sx0 + 1.0, t1x1 = sx1 - 1.0, t1z0 = sz0 + 1.1, t1z1 = sz1 - 1.1;
    B.boxWalls('curtain', t1x0, t1x1, t1z0, t1z1, topY, topY + 3.2, crownTint, topY);
    B.flatTop(t1x0, t1x1, t1z0, t1z1, topY + 3.2, [0.5, 0.54, 0.58]);
    const t2x0 = t1x0 + 1.4, t2x1 = t1x1 - 1.4, t2z0 = t1z0 + 1.5, t2z1 = t1z1 - 1.5;
    B.boxWalls('curtain', t2x0, t2x1, t2z0, t2z1, topY + 3.2, topY + 5.6, crownTint, topY + 3.2);
    B.flatTop(t2x0, t2x1, t2z0, t2z1, topY + 5.6, [0.5, 0.54, 0.58]);
    B.bx(D_ / 2 - 1.4, 0.3, W_ / 2 - 1.4, alu, cx, topY + 3.0, 0);
    // rooftop plant + spire + aviation light
    B.bx(3.2, 2.2, 3.6, '#9aa5ae', cx + 1.0, topY + 6.7, sW * 0.22);
    const spireH = 9 + r() * 7;
    B.cy(0.14, spireH, '#d5dde4', cx + 0.6, topY + 5.6 + spireH / 2, 0, 8);
    B.cy(0.30, 0.5, aluDark, cx + 0.6, topY + 5.85, 0, 8);
    const bp = B.W(t1x0 + 1.4, (t1z0 + t1z1) / 2);
    B.addGlow('#ff3b30', bp.x, topY + 5.95, bp.z, 2.4, 1.0);
    // neon accent light lines on the crown edges (night glow)
    const nl = (lx, lz, len) => {
      const p = B.W(lx, lz);
      B.addGlow(accent, p.x, topY + 1.6, p.z, 3.2, 0.55);
    };
    nl(t1x0 - 0.1, t1z0 + 0.3); nl(t1x0 - 0.1, t1z1 - 0.3);
    // illuminated tower logo near the top of the shaft
    B.addBoard(
      B.neon(brand, { vertical: true, sub: opts.sub || 'TOWER', bg: '#070b16', fg: '#eaf6ff', glow: accent, border: accent, h: 512, w: 128 }),
      2.0, 8.2, sx0 - 0.16, topY - 6.0, (sz0 + sz1) / 2, { rot: Math.PI / 2, night: 2.6, glow: accent, glowAt: [sx0 - 0.6, (sz0 + sz1) / 2] }
    );
    // horizontal crown band sign on the street face
    B.addBoard(
      B.neon(brand, { bg: '#060912', fg: '#ffffff', glow: accent, border: accent, sub: opts.sub || 'HARBOR CITY', w: 512, h: 128 }),
      11.5, 2.1, t1x0 - 0.12, topY + 1.55, 0, { night: 2.4, glow: accent }
    );
    B.bx(0.16, 2.4, 11.9, '#161b22', t1x0 + 0.02, topY + 1.55, 0);
    // podium entrance: canopy, glass doors, brass portal, marquee sign
    B.bx(2.8, 0.22, 11.0, '#2f3942', -1.75, base + 4.0, 0);
    B.bx(0.26, 4.0, 0.34, '#d6b878', -3.05, base + 2.0, -4.9);
    B.bx(0.26, 4.0, 0.34, '#d6b878', -3.05, base + 2.0, 4.9);
    B.bx(0.10, 3.1, 6.2, '#2a4258', -0.74, base + 1.55, 0);
    B.bx(0.14, 3.2, 0.22, '#c9d2da', -0.78, base + 1.6, -3.1);
    B.bx(0.14, 3.2, 0.22, '#c9d2da', -0.78, base + 1.6, 3.1);
    B.bx(0.14, 3.2, 0.18, '#c9d2da', -0.78, base + 1.6, 0);
    B.addBoard(
      B.neon(`${brand} PLAZA`, { bg: '#0a0f1c', fg: '#f4faff', glow: accent, border: accent, sub: 'LOBBY  •  SHOPS', w: 640, h: 96 }),
      9.2, 1.25, -0.76, base + 4.65, 0, { night: 2.5, glow: accent, glowY: 4.6 }
    );
    B.bx(0.12, 1.4, 9.6, '#171d24', -0.68, base + 4.65, 0);
    // storefront awnings either side of the lobby
    const awn = ['#b8443c', '#2c7b8a', '#c28a2e', '#3d5fa0'];
    for (const side of [-1, 1]) {
      const az = side * (W_ * 0.28);
      const ac = awn[Math.floor(r() * awn.length)];
      B.bx(1.5, 0.08, 6.6, ac, -1.45, base + 3.25, az, 0, 0, 0.2);
      B.bx(0.08, 0.26, 6.6, '#f3efe4', -2.2, base + 3.0, az);
      B.addGlow('#ffdfae', ...xz(-0.9, base + 2.4, az), 4.0, 0.35);
    }
    // optional rooftop billboard on the podium terrace corner
    if (opts.billboard) {
      B.addBillboard(B.billboard(opts.billboard), 10.5, 4.6, 1.8, base + podH + 1.5, sz0 + 3.2, { mast: true });
    }
    return { topY };
  }

  // ------------------------------------------------------------------ residential high-rise
  function resTower() {
    const FH = 3.4;
    const topY = base + 3.25 + (floors - 1) * FH;
    const tint = B.pickTint();
    const bi = Math.floor(r() * GLASS_BRANDS.length);
    const brand = opts.brand || GLASS_BRANDS[bi];
    const accent = ['#ffb347', '#ff6b9d', '#5fd0ff', '#ffd166'][bi % 4];
    const shopLabel = `${brand} ${bi % 2 ? 'MARKET' : 'CAFE'}`;
    // shopfront podium (one tall storey)
    B.boxWalls('shop', 0, D_, z0, z1, base, base + 3.25, tint, base);
    B.boxWalls('tower', 0, D_, z0, z1, base + 3.25, topY, tint, base + 3.25);
    B.flatTop(0, D_, z0, z1, topY, [0.58, 0.58, 0.6]);
    // string course between shops and flats
    B.bx(D_ + 0.24, 0.22, W_ + 0.24, '#d6cfc2', D_ / 2, base + 3.3, 0);
    // continuous balconies with frosted glass balustrades on every residential floor
    const balD = 0.95, balW = Math.max(3, W_ - 1.8);
    for (let f = 1; f < floors; f++) {
      const y = base + 3.25 + (f - 1) * FH;
      B.bx(balD, 0.17, balW, '#ddd7cb', -balD / 2, y + 0.085, 0);
      B.bx(0.06, 0.86, balW - 0.12, '#96b9cf', -balD + 0.04, y + 0.61, 0);
      B.bx(0.09, 0.07, balW, '#49525b', -balD + 0.04, y + 1.08, 0);
      const nDiv = Math.max(1, Math.floor(balW / 5.5));
      for (let b = 1; b < nDiv; b++) {
        B.bx(balD - 0.12, 0.95, 0.08, '#d0cabd', -balD / 2 + 0.02, y + 0.64, -balW / 2 + (b / nDiv) * balW);
      }
      if (f % 2 === 0) B.bx(0.34, 0.34, 0.7, '#c9c6bf', -0.28, y + 0.3, balW / 2 - 0.9);
    }
    // entrance canopy + recessed glass doorway
    B.bx(1.9, 0.18, 4.6, '#3b454f', -0.95, base + 2.95, 0);
    B.bx(1.5, 0.08, 0.24, '#3b454f', -1.6, base + 2.86, -2.1);
    B.bx(0.12, 2.55, 3.3, '#2c455b', -0.07, base + 1.28, 0);
    B.bx(0.16, 2.6, 0.16, '#bfc7cf', -0.08, base + 1.3, -1.7);
    B.bx(0.16, 2.6, 0.16, '#bfc7cf', -0.08, base + 1.3, 1.7);
    B.bx(0.16, 2.6, 0.12, '#bfc7cf', -0.08, base + 1.3, 0);
    // shop sign band + awning
    const signBg = ['#1f5d4e', '#8c2f39', '#264f8a', '#b3741e'][Math.floor(r() * 4)];
    B.addBoard(
      B.neon(shopLabel, { bg: '#120c08', fg: '#fff4de', glow: accent, border: accent, sub: 'OPEN DAILY', w: 640, h: 96 }),
      7.4, 1.05, -0.14, base + 2.93, W_ * 0.24, { night: 2.4, glow: accent }
    );
    B.bx(0.1, 1.2, 7.8, '#181c22', -0.06, base + 2.93, W_ * 0.24);
    B.bx(1.35, 0.07, 5.8, signBg, -0.72, base + 2.48, -W_ * 0.24, 0, 0, 0.2);
    // stepped roof crown, lift plant and antenna
    B.boxWalls('tower', 1.4, D_ - 1.4, z0 + 1.6, z1 - 1.6, topY, topY + 2.9, [0.9, 0.9, 0.9], topY);
    B.flatTop(1.4, D_ - 1.4, z0 + 1.6, z1 - 1.6, topY + 2.9, [0.5, 0.52, 0.56]);
    B.bx(D_ - 2.3, 0.26, W_ - 2.7, '#d5d0c6', D_ / 2, topY + 3.05, 0);
    B.bx(2.6, 2.0, 2.8, '#b5b0a6', D_ * 0.62, topY + 3.9, W_ * 0.16);
    B.cy(0.07, 6.5, '#b9c2ca', D_ * 0.55, topY + 6.2, -W_ * 0.2, 6);
    B.cy(0.20, 0.4, '#7e8a94', D_ * 0.55, topY + 4.6, -W_ * 0.2, 8);
    const bp = B.W(0.9, (z0 + z1) / 2 + 1.0);
    B.addGlow('#ff3b30', bp.x, topY + 3.3, bp.z, 2.0, 0.95);
    // vertical neon block sign on the corner
    B.addBoard(
      B.neon(brand, { vertical: true, sub: 'RESIDENCES', bg: '#0d1018', fg: '#ffffff', glow: accent, border: accent, h: 512, w: 128 }),
      1.7, 6.8, -0.3, topY - 5.2, z1 - 1.35, { rot: Math.PI / 2, night: 2.5, glow: accent }
    );
    B.bx(0.5, 7.0, 0.12, '#222831', -0.12, topY - 5.2, z1 - 1.55);
    B.bx(0.5, 7.0, 0.12, '#222831', -0.12, topY - 5.2, z1 - 1.15);
    B.addGlow(accent, ...xz(-0.9, topY - 5.2, z1 - 1.35), 3.6, 0.5);
    if (opts.billboard) {
      B.addBillboard(B.billboard(opts.billboard), 9.5, 4.2, 1.4, topY + 1.6, z0 + 3.0, { mast: true });
    } else if (W_ > 17) {
      B.addBoard(
        B.neon(brand, { bg: '#08101e', fg: '#f2f8ff', glow: accent, border: accent, w: 512, h: 128 }),
        7.4, 1.6, 1.36, topY + 1.6, 0, { night: 2.2, glow: accent }
      );
      B.bx(0.14, 1.9, 7.8, '#161b22', 1.42, topY + 1.6, 0);
    }
    return { topY };
  }

  // ------------------------------------------------------------------ grand hotel
  function grandHotel() {
    const lobbyH = 4.4, FH = 3.3;
    const topY = base + lobbyH + (floors - 1) * FH;
    const tint = [1.0, 0.97, 0.92];
    // stone-clad lobby + warm hotel shaft
    B.boxWalls('mall', -0.45, D_ + 0.4, z0 - 0.5, z1 + 0.5, base, base + lobbyH, [0.97, 0.94, 0.88], base);
    B.boxWalls('hotel', 0.55, D_ - 0.55, z0 + 0.7, z1 - 0.7, base + lobbyH, topY, tint, base + lobbyH);
    // terrace ledge over the lobby
    B.bx(D_ + 0.45, 0.34, W_ + 0.5, '#d9c7a2', D_ / 2 - 0.25, base + lobbyH + 0.16, 0);
    B.bx(D_ + 0.35, 0.12, W_ + 0.4, '#f1e2c2', D_ / 2 - 0.25, base + lobbyH + 0.38, 0);
    // floor ledges & French iron balconies
    for (let f = 1; f < floors; f++) {
      const y = base + lobbyH + f * FH;
      B.bx(0.55, 0.16, W_ - 2.0, '#e0d0ae', 0.32, y + 0.02, 0);
      B.bx(0.07, 0.80, W_ - 2.2, '#2e2924', -0.12, y + 0.55, 0);
      B.bx(0.11, 0.07, W_ - 2.2, '#3c352d', -0.12, y + 0.97, 0);
      const bays = Math.max(2, Math.floor(W_ / 4.2));
      for (let b = 0; b <= bays; b++) {
        B.bx(0.06, 0.86, 0.06, '#2e2924', -0.12, y + 0.56, -W_ / 2 + 1.1 + (b / bays) * (W_ - 2.2));
      }
      B.bx(0.45, 0.13, W_ - 1.8, '#d8c8a6', D_ - 0.4, y + 0.02, 0);
    }
    // cornice, slate mansard, roof terrace
    B.bx(D_ - 0.7, 0.55, W_ - 0.9, '#eadcc0', D_ / 2, topY + 0.27, 0);
    B.bx(D_ - 1.0, 0.14, W_ - 1.2, '#c8b38b', D_ / 2, topY - 0.08, 0);
    B.flatTop(0.55, D_ - 0.55, z0 + 0.7, z1 - 0.7, topY + 0.55, [0.42, 0.44, 0.47]);
    const mx0 = 2.6, mx1 = D_ - 2.6, mz0 = z0 + 2.6, mz1 = z1 - 2.6;
    B.boxWalls('hotel', mx0, mx1, mz0, mz1, topY + 0.55, topY + 2.5, [0.62, 0.66, 0.72], topY + 0.55);
    B.flatTop(mx0, mx1, mz0, mz1, topY + 2.5, [0.36, 0.4, 0.46]);
    B.bx(mx1 - mx0 + 0.4, 0.28, mz1 - mz0 + 0.4, '#d9c7a2', (mx0 + mx1) / 2, topY + 2.62, 0);
    // rooftop plant & lift cupolas
    B.bx(3.0, 2.2, 3.4, '#bfb5a4', D_ * 0.62, topY + 4.2, W_ * 0.2);
    B.cy(0.55, 2.6, '#b8a98f', D_ * 0.62, topY + 4.0, W_ * 0.2, 10);
    const copper = '#4e7f76';
    // corner cupola spires
    for (const s of [-1, 1]) {
      const lz = s * (W_ / 2 - 4.2);
      B.cy(0.75, 2.2, '#c6b89c', mx0 + 1.6, topY + 3.6, lz, 10);
      B.cy(0.06, 2.2, copper, mx0 + 1.6, topY + 5.8, lz, 6);
      const cp = B.W(mx0 + 1.6, lz);
      B.addGlow('#ffcf73', cp.x, topY + 3.9, cp.z, 2.6, 0.45);
    }
    // grand marquee canopy + brass columns + glass doors
    B.bx(3.6, 0.34, 8.4, '#7a1f2b', -1.55, base + 3.55, 0);
    B.bx(3.7, 0.12, 8.6, '#e2b65c', -1.55, base + 3.36, 0);
    B.bx(3.1, 0.2, 7.6, '#fff2cf', -1.5, base + 3.32, 0);
    for (const s of [-1, 1]) {
      B.cy(0.17, 3.4, '#c9a65a', -2.95, base + 1.7, s * 3.5, 10);
      B.cy(0.25, 0.2, '#e2c47c', -2.95, base + 0.1, s * 3.5, 10);
      B.cy(0.25, 0.22, '#e2c47c', -2.95, base + 3.3, s * 3.5, 10);
    }
    B.bx(0.1, 3.15, 5.6, '#22384c', -0.4, base + 1.58, 0);
    B.bx(0.16, 3.25, 0.2, '#d9b768', -0.46, base + 1.62, -2.8);
    B.bx(0.16, 3.25, 0.2, '#d9b768', -0.46, base + 1.62, 2.8);
    B.bx(0.16, 3.25, 0.16, '#d9b768', -0.46, base + 1.62, 0);
    // doorman bell desk & warm lobby glow sprites
    B.addGlow('#ffd694', ...xz(-1.9, base + 2.1, 3.2), 6.0, 0.5);
    B.addGlow('#ffd694', ...xz(-1.9, base + 2.1, -3.2), 6.0, 0.5);
    // projecting vertical HOTEL neon blade
    B.addBoard(
      B.neon('HOTEL', { vertical: true, sub: 'GRAND', bg: '#1c0d08', fg: '#ffe9b0', glow: '#ffb347', border: '#ffcf6b', h: 512, w: 128 }),
      1.8, 7.4, -0.35, base + 9.2, -W_ / 2 + 2.0, { rot: Math.PI / 2, night: 2.6, glow: '#ffb347' }
    );
    B.bx(0.5, 7.6, 0.14, '#241a12', -0.06, base + 9.2, -W_ / 2 + 1.8);
    B.bx(0.5, 0.16, 1.9, '#241a12', -0.42, base + 9.2 + 3.7, -W_ / 2 + 2.3);
    B.bx(0.5, 0.16, 1.9, '#241a12', -0.42, base + 9.2 - 3.7, -W_ / 2 + 2.3);
    // giant illuminated roof sign "GRAND HORIZON", cantilevered out over the street on a steel frame
    B.bx(0.22, 3.0, 15.0, '#181c22', -0.99, topY + 4.35, 0);
    for (const lz of [-5.2, 0, 5.2]) {
      B.bx(0.18, 3.2, 0.18, '#2f353c', -0.15, topY + 1.95, lz); // upright on the roof terrace
      B.bx(1.0, 0.14, 0.14, '#2f353c', -0.6, topY + 3.1, lz); // raking brace
      B.bx(1.1, 0.14, 0.14, '#2f353c', -0.55, topY + 4.35, lz); // top arm
    }
    B.addBoard(
      B.neon('GRAND HORIZON', { bg: '#1b0e07', fg: '#ffe7ac', glow: '#ffae3c', border: '#ffd06a', sub: 'HOTEL  &  SPA', w: 768, h: 160 }),
      14.2, 3.0, -1.12, topY + 4.35, 0, { night: 2.7, glow: '#ffb347', glowSize: 9.0, glowStrength: 0.5 }
    );
    // red entrance awning stripe sign
    B.addBoard(
      B.neon('THE GOLDEN HOUR', { bg: '#3a0d14', fg: '#ffe7ba', glow: '#ff6b6b', w: 512, h: 80 }),
      7.2, 1.05, -3.36, base + 3.55, 0, { night: 2.2, glow: '#ff6b6b' }
    );
    return { topY };
  }

  // ------------------------------------------------------------------ Harbor City Mall
  function shoppingMall() {
    const FH = 4.6;
    const topY = base + floors * FH;
    const tint = [0.98, 0.965, 0.945];
    const accent = opts.accent || '#ff5fa8';
    B.boxWalls('mall', 0, D_, z0, z1, base, topY, tint, base);
    B.flatTop(0, D_, z0, z1, topY, [0.56, 0.57, 0.59]);
    // roof parapet + metallic coping
    B.bx(D_ + 0.3, 0.7, 0.34, '#d9d4ca', D_ / 2, topY + 0.35, z0);
    B.bx(D_ + 0.3, 0.7, 0.34, '#d9d4ca', D_ / 2, topY + 0.35, z1);
    B.bx(0.34, 0.7, W_ - 0.34, '#d9d4ca', 0, topY + 0.35, 0);
    B.bx(0.34, 0.7, W_ - 0.34, '#d9d4ca', D_, topY + 0.35, 0);
    // projecting metal canopy band over the entrances
    B.bx(2.2, 0.32, W_ - 10, '#39424c', -1.1, base + 4.5, 0);
    B.bx(2.3, 0.1, W_ - 10, '#b9c2ca', -1.1, base + 4.7, 0);
    for (let k = -2; k <= 2; k++) {
      B.bx(0.16, 0.5, 0.16, '#8a949d', -2.0, base + 4.25, k * (W_ - 14) / 5);
    }
    // main entrance portal: stone frame, bronze trims, tall glass doors
    const portalW = 12.0;
    B.bx(0.7, 9.0, 0.9, '#cfc6b5', -0.5, base + 4.5, -portalW / 2);
    B.bx(0.7, 9.0, 0.9, '#cfc6b5', -0.5, base + 4.5, portalW / 2);
    B.bx(1.1, 0.85, portalW + 1.4, '#b9ad98', -0.45, base + 9.1, 0);
    B.bx(1.2, 0.16, portalW + 1.6, '#e6dcc8', -0.45, base + 9.58, 0);
    B.bx(0.14, 4.6, portalW - 1.6, '#27445b', -0.62, base + 2.35, 0);
    // bronze revolving door + mullions
    for (const lz of [-4.6, -2.3, 0, 2.3, 4.6]) B.bx(0.2, 4.7, 0.22, '#c9a65a', -0.68, base + 2.4, lz);
    B.bx(0.22, 0.24, portalW - 1.4, '#c9a65a', -0.68, base + 4.65, 0);
    B.bx(0.22, 0.2, portalW - 1.4, '#c9a65a', -0.68, base + 2.3, 0);
    B.bx(0.25, 2.4, 2.8, '#b98f42', -0.8, base + 1.32, 0);
    B.bx(0.06, 2.36, 2.36, '#223a50', -0.94, base + 1.32, 0);
    B.cy(0.08, 2.4, '#d9b768', -0.97, base + 1.32, 0, 8);
    B.cy(0.07, 2.36, '#d9b768', -0.97, base + 1.32, 0, 8);
    // entrance mats
    B.bx(1.8, 0.04, 5.2, '#3a3f45', -1.0, base + 0.03, 0);
    // warm light spill from the doors
    for (const lz of [-4, 0, 4]) B.addGlow('#ffe3ad', ...xz(-1.6, base + 2.2, lz), 8.0, 0.55);
    // giant entrance sign band
    B.bx(0.22, 2.1, 14.6, '#161a20', -0.92, base + 9.15, 0);
    B.addBoard(
      B.neon(opts.title || 'HARBOR CITY MALL', { bg: '#12081c', fg: '#fff2fb', glow: accent, border: accent, sub: 'SHOPS  •  DINING  •  CINEMA', w: 1024, h: 144 }),
      14.0, 2.0, -1.05, base + 9.15, 0, { night: 2.7, glow: accent, glowSize: 11.0, glowStrength: 0.55 }
    );
    // vertical blade sign near the corner
    B.bx(0.7, 10.5, 0.2, '#1a1f26', -0.65, base + 10.4, z1 - 2.6);
    B.addBoard(
      B.neon('MALL', { vertical: true, bg: '#140a1e', fg: '#ffffff', glow: '#ff4fa3', border: '#ff4fa3', h: 512, w: 128 }),
      1.7, 8.8, -0.65, base + 10.6, z1 - 2.35, { rot: Math.PI / 2, night: 2.7, glow: '#ff4fa3', glowSize: 5.0, glowStrength: 0.55 }
    );
    // glazed barrel atrium dome with ribs on the roof
    const dx = D_ * 0.46, dz = 0;
    B.part(new THREE.SphereGeometry(6.4, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2), '#8fbad2', dx, topY, dz);
    B.cy(6.55, 0.5, '#cfd6dc', dx, topY + 0.2, dz, 24);
    // rooftop billboard facing the street
    B.addBillboard(B.billboard(opts.billboard || 'sunset'), 15.5, 6.2, 1.1, topY + 0.9, -W_ * 0.18, { mast: true });
    // side-wall murals: two tall vertical neon signs on the front face at either end
    for (const s of [-1, 1]) {
      B.addBoard(
        B.neon(s < 0 ? 'CINEMA' : 'FOOD HALL', { vertical: true, bg: '#0c1018', fg: s < 0 ? '#ffe36b' : '#9dffd8', glow: s < 0 ? '#ff3b6b' : '#22e0b0', border: s < 0 ? '#ff3b6b' : '#22e0b0', h: 512, w: 128 }),
        2.0, 9.0, -0.35, base + 6.2, s * (W_ * 0.32), { rot: Math.PI / 2, night: 2.5, glow: s < 0 ? '#ff3b6b' : '#22e0b0', glowSize: 5.5, glowStrength: 0.5 }
      );
      B.bx(0.36, 6.4, 2.3, '#1a1f26', -0.14, base + 6.2 - 2.0, s * (W_ * 0.32));
    }
    // planters and benches on the forecourt edge (decorative, outside the pavement)
    for (const lz of [-W_ * 0.39, -portalW / 2 - 2.2, portalW / 2 + 2.2, W_ * 0.39]) {
      B.bx(0.8, 0.55, 2.4, '#a59d90', -0.95, base + 0.28, lz);
      B.part(new THREE.IcosahedronGeometry(0.42, 1), '#4f8a47', -0.95, base + 0.78, lz - 0.55);
      B.part(new THREE.IcosahedronGeometry(0.46, 1), '#5f9c4f', -0.95, base + 0.84, lz + 0.42);
    }
    return { topY };
  }

  function xz(lx, y, lz) {
    const p = B.W(lx, lz);
    return [p.x, y, p.z];
  }
}
