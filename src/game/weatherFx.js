// First-person weather dressing: rain on the windscreen and a sweeping wiper.
// Everything is procedural (canvas textures) so there are no assets to ship, and
// it is driven by the WeatherSystem's rain amount.

import * as THREE from 'three';

/** Streaky water droplets on glass: white blobs with a darker rim, on transparent. */
function dropletTexture(size = 512, seed = 5) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  g.clearRect(0, 0, size, size);

  let s = seed;
  const rnd = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };

  // fine mist first
  for (let i = 0; i < 420; i++) {
    const x = rnd() * size;
    const y = rnd() * size;
    const r = 1 + rnd() * 2.4;
    const grd = g.createRadialGradient(x, y, 0, x, y, r);
    grd.addColorStop(0, 'rgba(255,255,255,0.55)');
    grd.addColorStop(0.55, 'rgba(220,232,240,0.18)');
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
  }

  // larger beads with a highlight, some pulled into a streak
  for (let i = 0; i < 90; i++) {
    const x = rnd() * size;
    const y = rnd() * size;
    const r = 3 + rnd() * 7;
    const stretch = rnd() < 0.35 ? 1.6 + rnd() * 2.2 : 1;

    g.save();
    g.translate(x, y);
    g.scale(1, stretch);

    const grd = g.createRadialGradient(-r * 0.3, -r * 0.3, 0, 0, 0, r);
    grd.addColorStop(0, 'rgba(255,255,255,0.85)');
    grd.addColorStop(0.4, 'rgba(236,244,250,0.30)');
    grd.addColorStop(0.8, 'rgba(190,205,215,0.16)');
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd;
    g.beginPath();
    g.arc(0, 0, r, 0, Math.PI * 2);
    g.fill();

    // bright specular pin-prick so beads read as water, not fog
    g.fillStyle = 'rgba(255,255,255,0.75)';
    g.beginPath();
    g.arc(-r * 0.3, -r * 0.34, r * 0.2, 0, Math.PI * 2);
    g.fill();
    g.restore();
  }

  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Soft dark rubber blade with feathered ends. */
function bladeTexture() {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 32;
  const g = c.getContext('2d');
  const grd = g.createLinearGradient(0, 0, 0, 32);
  grd.addColorStop(0, 'rgba(18,20,22,0)');
  grd.addColorStop(0.3, 'rgba(18,20,22,0.92)');
  grd.addColorStop(0.7, 'rgba(10,11,13,0.95)');
  grd.addColorStop(1, 'rgba(18,20,22,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 256, 32);
  // taper the ends
  g.globalCompositeOperation = 'destination-in';
  const fade = g.createLinearGradient(0, 0, 256, 0);
  fade.addColorStop(0, 'rgba(0,0,0,0)');
  fade.addColorStop(0.08, 'rgba(0,0,0,1)');
  fade.addColorStop(0.92, 'rgba(0,0,0,1)');
  fade.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = fade;
  g.fillRect(0, 0, 256, 32);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function createWeatherFx(camera, { mobile = false } = {}) {
  const root = new THREE.Group();
  root.name = 'weather-fx';
  root.renderOrder = 999;
  root.visible = false;
  root.userData.noAO = true; // camera-space glass overlay: never part of the AO G-buffer
  camera.add(root);

  const DIST = 0.32; // metres in front of the eye - inside the near plane
  const drops = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({
      map: dropletTexture(mobile ? 256 : 512),
      transparent: true,
      opacity: 0,
      depthTest: false,
      depthWrite: false,
      fog: false,
      toneMapped: false,
    })
  );
  drops.position.z = -DIST;
  drops.renderOrder = 1000;
  root.add(drops);

  // wiper: a pivot at the bottom of the screen, blade sweeping across the glass
  const pivot = new THREE.Group();
  pivot.position.set(-0.22, -0.5, -DIST + 0.004);
  root.add(pivot);
  const blade = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 0.075),
    new THREE.MeshBasicMaterial({
      map: bladeTexture(),
      transparent: true,
      opacity: 0,
      depthTest: false,
      depthWrite: false,
      fog: false,
      toneMapped: false,
    })
  );
  blade.position.set(0.5, 0, 0); // extends right from the pivot
  blade.renderOrder = 1001;
  pivot.add(blade);

  let firstPerson = false;
  let wipeT = 0;
  let cleared = 0; // 0..1 how much the last wipe cleaned the glass
  let w = 1; // aspect-scaled width
  let h = 1;

  function setFirstPerson(on) {
    firstPerson = on;
    root.visible = on;
  }

  /** rain 0..1 (from the weather system), dt in seconds. */
  function update(dt, rain) {
    if (!firstPerson) return;

    // keep the overlay exactly filling the frame
    const fov = THREE.MathUtils.degToRad(camera.fov || 60);
    h = 2 * Math.tan(fov / 2) * DIST;
    w = h * (camera.aspect || 1.6);
    drops.scale.set(w * 1.04, h * 1.04, 1);
    pivot.position.set(-w * 0.3, -h * 0.5 + h * 0.02, -DIST + 0.004);
    blade.scale.set(w * 0.62, 1, 1);
    blade.position.x = w * 0.31; // half the blade length, so it reaches across the glass

    const wet = rain > 0.05 ? Math.min(1, rain) : 0;
    if (wet <= 0.01) {
      drops.material.opacity = 0;
      blade.material.opacity = 0;
      return;
    }

    // the wiper runs while it is raining, roughly one sweep every 1.4 s
    wipeT += dt;
    const period = 1.4;
    const phase = (wipeT % period) / period;
    const sweep = Math.sin(phase * Math.PI * 2);
    pivot.rotation.z = -0.62 * sweep;

    // a wipe leaves the glass clearer for a moment, then rain builds back up
    const justWiped = Math.max(0, 1 - Math.abs(phase - 0.5) * 4);
    cleared = Math.max(cleared * Math.exp(-dt * 0.9), justWiped);
    const build = wet * (1 - cleared * 0.75);

    drops.material.opacity = Math.min(0.92, build * 0.95);
    blade.material.opacity = 0.85;

    // droplets creep down the glass
    if (drops.material.map) {
      drops.material.map.offset.y = (drops.material.map.offset.y - dt * 0.035 * wet) % 1;
    }
  }

  return { root, update, setFirstPerson };
}
