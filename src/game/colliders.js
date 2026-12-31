// Lightweight static collision world: circles (trees, poles, pumps) and
// oriented boxes (buildings, canopy pillars) stored in a uniform grid.

export class ColliderGrid {
  constructor(cellSize = 24) {
    this.cell = cellSize;
    this.cells = new Map();
    this.count = 0;
    this._stamp = 0;
    // moving circular obstacles (AI traffic). Registered once, repositioned every frame.
    this.dynamic = new Map();
    this._dyn = [];
  }

  /** Register or move a dynamic circle obstacle. Inactive until first positioned. */
  setDynamic(id, x, z, r) {
    let d = this.dynamic.get(id);
    if (!d) {
      d = { x, z, r, active: true };
      this.dynamic.set(id, d);
      this._dyn.push(d);
    } else {
      d.x = x; d.z = z; d.r = r; d.active = true;
    }
  }

  /** Remove a dynamic obstacle from collision tests (it keeps its slot for reuse). */
  clearDynamic(id) {
    const d = this.dynamic.get(id);
    if (d) d.active = false;
  }

  _key(ix, iz) {
    return (ix + 20000) * 40009 + (iz + 20000);
  }

  _insert(c, minX, minZ, maxX, maxZ) {
    const s = this.cell;
    const x0 = Math.floor(minX / s);
    const x1 = Math.floor(maxX / s);
    const z0 = Math.floor(minZ / s);
    const z1 = Math.floor(maxZ / s);
    for (let ix = x0; ix <= x1; ix++) {
      for (let iz = z0; iz <= z1; iz++) {
        const k = this._key(ix, iz);
        let arr = this.cells.get(k);
        if (!arr) {
          arr = [];
          this.cells.set(k, arr);
        }
        arr.push(c);
      }
    }
    this.count++;
  }

  addCircle(x, z, r) {
    this._insert({ type: 0, x, z, r }, x - r, z - r, x + r, z + r);
  }

  /** Oriented box. `angle` follows Three.js rotation.y for the same mesh. */
  addBox(cx, cz, hx, hz, angle = 0) {
    const ext = Math.hypot(hx, hz);
    this._insert(
      { type: 1, x: cx, z: cz, hx, hz, cos: Math.cos(angle), sin: Math.sin(angle) },
      cx - ext,
      cz - ext,
      cx + ext,
      cz + ext
    );
  }

  /**
   * Collide a circle against nearby colliders.
   * Calls `hit(nx, nz, penetration)` for every overlap; (nx, nz) points away from the obstacle.
   */
  collideCircle(x, z, r, hit) {
    const stamp = ++this._stamp; // a collider spanning several cells must only be tested once
    const s = this.cell;
    const x0 = Math.floor((x - r) / s);
    const x1 = Math.floor((x + r) / s);
    const z0 = Math.floor((z - r) / s);
    const z1 = Math.floor((z + r) / s);
    for (let ix = x0; ix <= x1; ix++) {
      for (let iz = z0; iz <= z1; iz++) {
        const arr = this.cells.get(this._key(ix, iz));
        if (!arr) continue;
        for (let i = 0; i < arr.length; i++) {
          const c = arr[i];
          if (c.stamp === stamp) continue;
          c.stamp = stamp;
          if (c.type === 0) {
            const dx = x - c.x;
            const dz = z - c.z;
            const rr = r + c.r;
            const d2 = dx * dx + dz * dz;
            if (d2 < rr * rr) {
              const d = Math.sqrt(d2) || 1e-6;
              hit(dx / d, dz / d, rr - d);
            }
          } else {
            // transform into the box's local space
            const dx = x - c.x;
            const dz = z - c.z;
            const lx = dx * c.cos - dz * c.sin;
            const lz = dx * c.sin + dz * c.cos;
            const px = Math.max(-c.hx, Math.min(c.hx, lx));
            const pz = Math.max(-c.hz, Math.min(c.hz, lz));
            const ox = lx - px;
            const oz = lz - pz;
            const d2 = ox * ox + oz * oz;
            if (d2 >= r * r) continue;
            let nlx;
            let nlz;
            let pen;
            if (d2 > 1e-10) {
              const d = Math.sqrt(d2);
              nlx = ox / d;
              nlz = oz / d;
              pen = r - d;
            } else {
              // centre is inside the box: leave through the closest face
              const ex = c.hx - Math.abs(lx);
              const ez = c.hz - Math.abs(lz);
              if (ex < ez) {
                nlx = lx >= 0 ? 1 : -1;
                nlz = 0;
                pen = ex + r;
              } else {
                nlx = 0;
                nlz = lz >= 0 ? 1 : -1;
                pen = ez + r;
              }
            }
            const nx = nlx * c.cos + nlz * c.sin;
            const nz = -nlx * c.sin + nlz * c.cos;
            hit(nx, nz, pen);
          }
        }
      }
    }
    const dyn = this._dyn;
    for (let i = 0; i < dyn.length; i++) {
      const c = dyn[i];
      if (!c.active) continue;
      const dx = x - c.x;
      const dz = z - c.z;
      const rr = r + c.r;
      const d2 = dx * dx + dz * dz;
      if (d2 < rr * rr) {
        const d = Math.sqrt(d2) || 1e-6;
        hit(dx / d, dz / d, rr - d);
      }
    }
  }
}
