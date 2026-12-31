import { ROUTE_X, ROUTE_Z, ROUTE_COUNT, BRIDGE_RUNS } from '../game/route.js';
import { WORLD, STATIONS, terrainHeight } from '../game/terrain.js';

// Round heading-up minimap. The whole map (hill-shaded terrain, the road, bridge, stations) is
// painted once into an off-screen canvas; every frame we only rotate and blit a window of it.

const MPP = 3; // metres per map pixel
const VIEW_RADIUS = 230; // metres shown from the centre to the edge of the dial

export class Minimap {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas ? canvas.getContext('2d') : null;
    this.map = null;
    this.size = canvas ? canvas.width : 0;
    this.lastKey = '';
  }

  _px(x) { return (x - WORLD.xMin + 40) / MPP; }
  _py(z) { return (z - WORLD.zEnd + 40) / MPP; }

  _build() {
    const w = Math.ceil((WORLD.xMax - WORLD.xMin + 80) / MPP);
    const h = Math.ceil((WORLD.zStart - WORLD.zEnd + 80) / MPP);
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const g = c.getContext('2d');

    // terrain: elevation tint with a gentle hill-shade so ridges and valleys read at a glance
    const STEP = 3; // sample every 3 map pixels (9 m)
    const gw = Math.ceil(w / STEP), gh = Math.ceil(h / STEP);
    const H = new Float32Array(gw * gh);
    for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) {
      const x = WORLD.xMin - 40 + i * STEP * MPP, z = WORLD.zEnd - 40 + j * STEP * MPP;
      H[j * gw + i] = terrainHeight(x, z);
    }
    const img = g.createImageData(w, h);
    const col = (hh) => {
      if (hh < 12) return [196, 208, 170];
      if (hh < 70) return [178, 198, 152];
      if (hh < 160) return [160, 183, 138];
      if (hh < 260) return [176, 168, 140];
      if (hh < 340) return [190, 184, 172];
      return [238, 240, 242];
    };
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const gi = Math.min(gw - 1, Math.floor(x / STEP)), gj = Math.min(gh - 1, Math.floor(y / STEP));
      const hh = H[gj * gw + gi];
      const hx = H[gj * gw + Math.min(gw - 1, gi + 1)] - H[gj * gw + Math.max(0, gi - 1)];
      const hz = H[Math.min(gh - 1, gj + 1) * gw + gi] - H[Math.max(0, gj - 1) * gw + gi];
      const shade = 1 + Math.max(-0.28, Math.min(0.28, (-hx - hz) * 0.012));
      const [r, gg, b] = col(hh);
      const o = (y * w + x) * 4;
      img.data[o] = Math.min(255, r * shade); img.data[o + 1] = Math.min(255, gg * shade); img.data[o + 2] = Math.min(255, b * shade); img.data[o + 3] = 255;
    }
    g.putImageData(img, 0, 0);

    // the road: pale casing, then the asphalt colour on top
    const trace = (from, to) => {
      g.beginPath();
      for (let i = from; i <= to; i++) {
        const x = this._px(ROUTE_X[i]), y = this._py(ROUTE_Z[i]);
        if (i === from) g.moveTo(x, y); else g.lineTo(x, y);
      }
    };
    g.lineCap = 'round'; g.lineJoin = 'round';
    g.strokeStyle = 'rgba(255,255,255,0.95)'; g.lineWidth = 5.2; trace(0, ROUTE_COUNT - 1); g.stroke();
    g.strokeStyle = '#6b6e72'; g.lineWidth = 3.2; trace(0, ROUTE_COUNT - 1); g.stroke();
    for (const run of BRIDGE_RUNS) { g.strokeStyle = '#e8a45b'; g.lineWidth = 3.2; trace(run.i0, run.i1); g.stroke(); }

    // fuel stations
    for (const st of STATIONS) {
      const x = this._px(st.x), y = this._py(st.z);
      g.fillStyle = '#fff'; g.beginPath(); g.arc(x, y, 6.5, 0, 7); g.fill();
      g.fillStyle = '#e8a45b'; g.beginPath(); g.arc(x, y, 5, 0, 7); g.fill();
      g.fillStyle = '#fff'; g.font = '700 7px Arial'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText('F', x, y + 0.5);
    }
    this.map = c;
  }

  /** Paint the static map now (called while loading) so the first frame of play does not stall. */
  prebuild() {
    if (this.ctx && !this.map) this._build();
  }

  update(car) {
    if (!this.ctx) return;
    if (!this.map) this._build();
    const ctx = this.ctx, S = this.size, half = S / 2;
    const k = (half / VIEW_RADIUS) * MPP; // screen pixels per map pixel
    ctx.clearRect(0, 0, S, S);
    ctx.save();
    ctx.beginPath(); ctx.arc(half, half, half - 2, 0, Math.PI * 2); ctx.clip();
    ctx.fillStyle = '#dfe6cf'; ctx.fillRect(0, 0, S, S);
    ctx.translate(half, half);
    ctx.rotate(car.heading); // heading-up
    ctx.scale(k, k);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.map, -this._px(car.x), -this._py(car.z));
    ctx.restore();

    // car marker (always pointing up) and north tick
    ctx.save();
    ctx.translate(half, half);
    ctx.fillStyle = '#292d32'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(0, -9); ctx.lineTo(6.5, 8); ctx.lineTo(0, 4); ctx.lineTo(-6.5, 8); ctx.closePath();
    ctx.stroke(); ctx.fill();
    ctx.restore();
    ctx.save();
    ctx.translate(half, half);
    ctx.rotate(car.heading);
    ctx.fillStyle = '#c4272d'; ctx.font = '700 11px Arial'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('N', 0, -(half - 11));
    ctx.restore();
    ctx.strokeStyle = 'rgba(41,45,50,0.55)'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(half, half, half - 2, 0, Math.PI * 2); ctx.stroke();
  }
}
