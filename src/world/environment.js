import * as THREE from 'three';

const smooth01 = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

const SUN_ELEVATION = 34; // pleasant high-afternoon daylight without dark canyon shadows
const SUN_AZIMUTH = 112;
const SHADOW_EXTENT = 84; // smooth coverage across the car, road and flanking buildings

/** Layered hazy mountain ring for distant horizon depth. */
function buildMountainRing() {
  const group = new THREE.Group();
  group.name = 'distant-mountains';
  const layers = [
    { radius: 2600, baseH: -40, peakH: 360, freq: 7, seed: 1.2, color: '#7fa9c9', topColor: '#c6dcec', opacity: 0.95 },
    { radius: 3400, baseH: -50, peakH: 520, freq: 5, seed: 3.7, color: '#96bcd8', topColor: '#dcebf5', opacity: 0.88 },
    { radius: 4250, baseH: -60, peakH: 680, freq: 4, seed: 6.4, color: '#b3d3e8', topColor: '#eef6fb', opacity: 0.78 },
  ];

  for (const L of layers) {
    const segs = 160;
    const pos = [];
    const col = [];
    const idx = [];
    const cBase = new THREE.Color(L.color);
    const cTop = new THREE.Color(L.topColor);
    const cHaze = new THREE.Color('#dcecf6');
    const cTmp = new THREE.Color();

    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const ridge =
        Math.pow(Math.abs(Math.sin(a * L.freq + L.seed)), 1.35) * 0.55 +
        Math.pow(Math.abs(Math.sin(a * (L.freq * 2.1) - L.seed * 1.4)), 1.2) * 0.30 +
        Math.pow(Math.abs(Math.sin(a * (L.freq * 4.3) + L.seed * 2.3)), 1.6) * 0.09 +
        0.14;
      const h = L.baseH + ridge * L.peakH;
      const x = Math.cos(a) * L.radius;
      const z = Math.sin(a) * L.radius;

      // bottom vertex: base fades into valley haze
      pos.push(x, L.baseH - 120, z);
      cTmp.copy(cBase).lerp(cHaze, 0.35);
      col.push(cTmp.r, cTmp.g, cTmp.b);
      // mid-slope vertex for a softer, less paper-flat gradient
      pos.push(x, L.baseH + (h - L.baseH) * 0.5, z);
      cTmp.copy(cBase).lerp(cTop, 0.32);
      col.push(cTmp.r, cTmp.g, cTmp.b);
      // ridge vertex
      pos.push(x, h, z);
      cTmp.copy(cBase).lerp(cTop, Math.min(1, Math.max(0, (h - L.baseH) / L.peakH * 0.95)));
      if ((h - L.baseH) / L.peakH > 0.72) cTmp.lerp(new THREE.Color('#f7fbff'), 0.35); // hint of snow on the highest crests
      col.push(cTmp.r, cTmp.g, cTmp.b);

      if (i < segs) {
        const b0 = i * 3;
        for (const k of [0, 1]) {
          const a0 = b0 + k, a1 = b0 + k + 1;
          const n0 = b0 + 3 + k, n1 = b0 + 3 + k + 1;
          idx.push(a0, a1, n0, n0, a1, n1);
        }
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();

    const mat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      side: THREE.BackSide,
      fog: false,
      transparent: true,
      opacity: L.opacity,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.renderOrder = -900 + layers.indexOf(L) * -1;
    mesh.frustumCulled = false;
    group.add(mesh);
  }
  return group;
}

/** Sky, sun, atmospheric mountains, soft daylight and gentle haze. */
export function createEnvironment(scene, renderer) {
  const el = THREE.MathUtils.degToRad(SUN_ELEVATION);
  const az = THREE.MathUtils.degToRad(SUN_AZIMUTH);
  const sunDir = new THREE.Vector3(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)).normalize();

  // ---- clear-day sky dome with volumetric-looking cumulus clouds ----
  const skyGeo = new THREE.SphereGeometry(5200, 64, 40);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    toneMapped: false,
    uniforms: {
      uTopColor: { value: new THREE.Color('#1f6fc9') },     // deep cerulean zenith
      uMidColor: { value: new THREE.Color('#4b9fe4') },     // clear sky azure
      uLowColor: { value: new THREE.Color('#9bd3f4') },     // luminous aqua
      uHorizonColor: { value: new THREE.Color('#e9f4fb') }, // soft warm-ivory mist horizon
      uCloudLight: { value: new THREE.Color('#fffdf8') },   // cream sunlit crowns
      uCloudMid: { value: new THREE.Color('#e3eef9') },     // soft cool mid-tone
      uCloudShade: { value: new THREE.Color('#a7c2e0') },   // airy periwinkle undersides
      uSunDir: { value: sunDir.clone() },
      uSunColor: { value: new THREE.Color('#fff5e0') },
      uMoonDir: { value: new THREE.Vector3(-sunDir.x, 0.62, -sunDir.z).normalize() },
      uDay: { value: 1.0 },
      uMoon: { value: 0.0 },
      uTime: { value: 0.0 },
      uCloudCover: { value: 0.44 },
      uOctaves: { value: 5 }, // 0 = no clouds (low), 3 = cheap clouds (medium), 5 = full (high/ultra)
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uTopColor;
      uniform vec3 uMidColor;
      uniform vec3 uLowColor;
      uniform vec3 uHorizonColor;
      uniform vec3 uCloudLight;
      uniform vec3 uCloudMid;
      uniform vec3 uCloudShade;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uMoonDir;
      uniform float uDay;
      uniform float uMoon;
      uniform float uTime;
      uniform float uCloudCover;
      uniform int uOctaves;
      varying vec3 vDir;

      float hash(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }
      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }
      float fbm(vec2 p) {
        float v = 0.0;
        float a = 0.52;
        mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
        for (int i = 0; i < 5; i++) {
          if (i >= uOctaves) break;
          v += a * noise(p);
          p = rot * p * 2.03 + vec2(1.7, 9.2);
          a *= 0.5;
        }
        return v;
      }

      // Cloud density field. The sky is one of the largest fill-rate consumers on screen, so
      // lower presets use progressively cheaper noise:
      //   uOctaves <= 2  one plain fbm (no warp, no detail, no sun-side re-sample)
      //   uOctaves == 3  warped fbm without the fine detail layer
      //   uOctaves >= 4  full two-scale field with sun-side lighting
      float cloudField(vec2 uv, vec2 drift) {
        // Single exit path with every temporary pre-initialised: some ANGLE/D3D shader
        // translators warn about the early-return form ("potentially uninitialized variable").
        float result = 0.0;
        if (uOctaves <= 2) {
          result = fbm(uv * 0.86 + drift + vec2(4.2, -1.8));
        } else {
          vec2 w = vec2(
            fbm(uv * 0.55 + drift * 0.55 + vec2(1.3, 7.1)),
            fbm(uv * 0.62 - drift * 0.35 + vec2(8.3, 2.6))
          ) - 0.5;
          float base = fbm(uv * 0.86 + w * 0.62 + drift + vec2(4.2, -1.8));
          float detail = 0.0;
          if (uOctaves >= 4) {
            detail = fbm(uv * 2.35 + w * 1.15 + drift * 1.5 + vec2(2.7, 5.1));
            result = base * 0.74 + detail * 0.26;
          } else {
            result = base;
          }
        }
        return result;
      }

      void main() {
        vec3 d = normalize(vDir);
        float h = clamp(d.y, 0.0, 1.0);

        // Sky gradient
        vec3 daySky = mix(uHorizonColor, uLowColor, smoothstep(0.0, 0.15, h));
        daySky = mix(daySky, uMidColor, smoothstep(0.10, 0.40, h));
        daySky = mix(daySky, uTopColor, smoothstep(0.34, 0.92, h));

        // Soft sun scattering halo + disc
        vec3 sd = normalize(uSunDir);
        float sunAmt = max(dot(d, sd), 0.0);
        daySky += uSunColor * pow(sunAmt, 6.0) * 0.07;
        daySky += uSunColor * pow(sunAmt, 24.0) * 0.12;
        daySky += uSunColor * pow(sunAmt, 180.0) * 0.22;
        daySky += uSunColor * pow(sunAmt, 1400.0) * 1.6;
        float horizonBand = 1.0 - smoothstep(0.0, 0.28, h);
        daySky += vec3(1.0, 0.94, 0.84) * pow(sunAmt, 3.0) * horizonBand * 0.09;

        float cloudMaskOut = 0.0;
        if (d.y > 0.005 && uOctaves > 0) {
          // High cirrus streaks (full sky only)
          if (uOctaves >= 4) {
            vec2 uvHigh = d.xz / (d.y + 0.45);
            float wisp = fbm(uvHigh * vec2(0.7, 1.6) + vec2(uTime * 0.0020, 1.3));
            float wispMask = smoothstep(0.56, 0.82, wisp) * smoothstep(0.03, 0.22, d.y) * 0.30;
            daySky = mix(daySky, uCloudLight, wispMask);
          }

          // Cumulus banks
          vec2 uv = d.xz / (d.y + 0.20);
          vec2 drift = vec2(uTime * 0.0032, uTime * 0.0012);
          float shape = cloudField(uv, drift);
          float thresh = 0.985 - clamp(uCloudCover, 0.15, 0.95) * 0.62;
          float mask = smoothstep(thresh - 0.02, thresh + 0.085, shape);
          mask *= smoothstep(0.008, 0.11, d.y);

          // Sun-side sampling gives clouds a lit face and a shaded belly
          float lit = 0.58;
          if (uOctaves >= 4) {
            vec2 sunOff = normalize(sd.xz + vec2(1e-4)) * 0.085;
            float shapeSun = cloudField(uv + sunOff, drift);
            lit = clamp((shape - shapeSun) * 3.6 + 0.52, 0.0, 1.0);
          }
          float density = smoothstep(thresh, thresh + 0.20, shape);
          float crown = smoothstep(0.40, 0.86, density + lit * 0.25);
          float shade = clamp(lit * 0.62 + crown * 0.50, 0.0, 1.0);

          vec3 cCol = mix(uCloudShade, uCloudMid, smoothstep(0.0, 0.55, shade));
          cCol = mix(cCol, uCloudLight, smoothstep(0.45, 0.95, shade));
          // Subtle vertical light: thinner edges catch warm sunlight
          float edge = smoothstep(thresh - 0.02, thresh + 0.06, shape) * (1.0 - smoothstep(thresh + 0.05, thresh + 0.20, shape));
          cCol += uSunColor * (pow(sunAmt, 4.0) * (1.0 - density * 0.45) * 0.16 + edge * 0.10);
          cloudMaskOut = mask * 0.97;
          daySky = mix(daySky, cCol, cloudMaskOut);
        }

        // Night sky with faint stars and a soft moon (both hidden by cloud cover).
        // uDay blends this into the painted daylight sky continuously through twilight.
        float starSeed = hash(floor(d.xz * 210.0 / (abs(d.y) + 0.35)));
        float stars = smoothstep(0.9972, 0.9996, starSeed) * smoothstep(0.05, 0.4, d.y) * (1.0 - cloudMaskOut);
        vec3 nightSky = mix(vec3(0.034, 0.052, 0.112), vec3(0.010, 0.017, 0.046), smoothstep(0.0, 0.7, h));
        // stars fade out quickly once dawn light starts blending in (no stars in a bright sky)
        nightSky += vec3(0.85, 0.90, 1.0) * stars * 0.55 * pow(1.0 - clamp(uDay, 0.0, 1.0), 2.2);
        vec3 md = normalize(uMoonDir);
        float moonAmt = max(dot(d, md), 0.0);
        float moonClear = 1.0 - cloudMaskOut * 0.92;
        nightSky += vec3(0.82, 0.87, 1.0) * (
          smoothstep(0.99925, 0.99962, moonAmt) * 1.25 +
          pow(moonAmt, 160.0) * 0.32 +
          pow(moonAmt, 14.0) * 0.085
        ) * uMoon * moonClear;
        vec3 col = mix(nightSky, daySky, clamp(uDay, 0.0, 1.0));
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const sky = new THREE.Mesh(skyGeo, skyMat);
  sky.frustumCulled = false;
  sky.renderOrder = -1000;
  sky.userData.noAO = true; // sky / backdrop must stay out of the AO depth-normal buffer
  scene.add(sky);

  // Layered distant mountains anchored to the player's XZ position
  const mountains = buildMountainRing();
  mountains.userData.noAO = true;
  scene.add(mountains);

  // Keep uniform proxy compatible with weather.js
  const u = {
    turbidity: { value: 1.6 },
    rayleigh: { value: 2.0 },
    mieCoefficient: { value: 0.002 },
    mieDirectionalG: { value: 0.76 },
    sunPosition: skyMat.uniforms.uSunDir,
  };

  // No image-based lighting / PMREM environment map: baking a procedural HDR sky and
  // sampling it from every PBR material was one of the largest per-frame GPU costs and
  // caused periodic re-bake hitches. Lighting comes from the hemisphere light, key light
  // and cool rim light below.

  // ---- atmospheric depth haze ----
  const haze = new THREE.Color('#cfe6f6');
  scene.background = new THREE.Color('#58aae8');
  scene.fog = new THREE.FogExp2(haze, 0.00028);

  // ---- balanced daylight ----
  // Airy sky bounce + soft sage ground bounce keep road and building shadows luminous.
  const hemi = new THREE.HemisphereLight('#c2e2fb', '#87967b', 1.02);
  scene.add(hemi);

  // Performance-first lighting: NO real-time shadow maps (they add a full extra scene pass
  // every frame plus a PCF filter on every lit pixel, and toggling them at runtime forces
  // every material to recompile). The key light follows the sun / moon smoothly instead.
  const sun = new THREE.DirectionalLight('#fff1d8', 1.9);
  sun.castShadow = false;
  scene.add(sun);
  scene.add(sun.target);

  // Subtle cool rim fill opposite the sun (keeps shaded faces readable)
  const rim = new THREE.DirectionalLight('#bfe0ff', 0.28);
  rim.position.set(-sunDir.x * 200, 110, -sunDir.z * 200);
  rim.castShadow = false;
  scene.add(rim);

  const lightRight = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), sunDir).normalize();
  const lightUp = new THREE.Vector3().crossVectors(sunDir, lightRight).normalize();
  const lightSunDir = new THREE.Vector3().copy(sunDir);
  const tmp = new THREE.Vector3();
  // Keep empty clouds array for backwards compatibility (billboards removed in favor of sky shader clouds)
  const clouds = [];

  function update(dt, focus) {
    sky.position.set(focus.x, 0, focus.z);
    mountains.position.set(focus.x, 0, focus.z);
    skyMat.uniforms.uTime.value += dt;

    // Key light + its target ride with the player so the directional light stays coherent.
    // (No shadow map: shadow quality is intentionally a no-op.)
    const r = tmp.set(focus.x, focus.y || 0, focus.z);
    const c = r.dot(lightSunDir);
    const px = lightSunDir.x * c;
    const py = lightSunDir.y * c;
    const pz = lightSunDir.z * c;
    sun.target.position.set(px, py, pz);
    sun.position.set(px + lightSunDir.x * 300, py + lightSunDir.y * 300, pz + lightSunDir.z * 300);
    sun.target.updateMatrixWorld();
  }

  function setShadowQuality() { /* real-time shadows are disabled in the performance-first build */ }

  /** Apply a graphics profile: only the sky cloud detail changes (everything else is static). */
  function setQuality(profile) {
    if (!profile) return;
    const sq = profile.skyQuality ?? 1;
    skyMat.uniforms.uOctaves.value = Math.max(0, Math.min(4, sq));
  }

  const UP = new THREE.Vector3(0, 1, 0);
  const MIN_KEY_ELEVATION = 10; // degrees: lowest sun elevation used for the shadow-casting key light
  const moonDir = new THREE.Vector3(0, 0.62, 0.78).normalize();
  const _keySun = new THREE.Vector3();
  const _dirFrom = (elevDeg, azimDeg, out) => {
    const a = THREE.MathUtils.degToRad(azimDeg);
    const e = THREE.MathUtils.degToRad(elevDeg);
    return out.set(Math.cos(e) * Math.sin(a), Math.sin(e), Math.cos(e) * Math.cos(a)).normalize();
  };

  /** Visible sun position: drives the sky shader and the sun disc. */
  function setSunAngle(elevationDeg, azimuthDeg = SUN_AZIMUTH) {
    _dirFrom(elevationDeg, azimuthDeg, sunDir);
    u.sunPosition.value.copy(sunDir);
    // without an explicit key light the key light simply follows the sun
    setKeyLight(elevationDeg, azimuthDeg, 38, azimuthDeg + 180, 0);
  }

  /**
   * Shadow-casting key light. By day it follows the sun, kept at or above a minimum
   * elevation so long golden-hour shadows stay well formed. `moonMix` (0..1) blends the
   * light direction into a high moon opposite the sun; every term is continuous, so the
   * light swings over smoothly through twilight while its intensity is low.
   */
  function setKeyLight(sunElevDeg, sunAzDeg, moonElevDeg, moonAzDeg, moonMix = 0) {
    _dirFrom(moonElevDeg, moonAzDeg, moonDir);
    skyMat.uniforms.uMoonDir.value.copy(moonDir);
    _dirFrom(Math.max(sunElevDeg, MIN_KEY_ELEVATION), sunAzDeg, _keySun);
    const m = Math.min(1, Math.max(0, moonMix));
    lightSunDir.copy(_keySun).lerp(moonDir, m).normalize();
    lightRight.crossVectors(UP, lightSunDir).normalize();
    lightUp.crossVectors(lightSunDir, lightRight).normalize();
    // the cool rim fill always sits opposite the key light
    rim.position.set(-lightSunDir.x * 200, 110, -lightSunDir.z * 200);
  }

  // Overcast palette: the same hue family as the clear sky, a little darker and greyer so
  // cloud/rain reads before the rain streaks even start. Blended continuously by the weather
  // system (0 = clear, 1 = fully overcast) - never switched by weather state name.
  const _overTop = new THREE.Color('#566b85');
  const _overMid = new THREE.Color('#768ba2');
  const _overLow = new THREE.Color('#95a8ba');
  const _overHorizon = new THREE.Color('#a9b6c2');
  // golden-hour accents blended in as the sun crosses the horizon (sunrise / sunset)
  const _duskTop = new THREE.Color('#2f3f86');
  const _duskMid = new THREE.Color('#b06f8c');
  const _duskLow = new THREE.Color('#ff9857');
  const _duskHorizon = new THREE.Color('#ffd29a');
  const _top = new THREE.Color();
  const _mid = new THREE.Color();
  const _low = new THREE.Color();
  const _hor = new THREE.Color();
  const _mtTint = new THREE.Color();
  const _mtDusk = new THREE.Color('#ffb58f');
  const _mtNight = new THREE.Color('#1b2742');

  function applyWeather(w) {
    if (!w) return;
    const day = w.dayAmount !== undefined ? w.dayAmount : 1;
    const moon = w.moonAmount !== undefined ? w.moonAmount : 0;
    // dusk: golden-hour accent, peak right at sunrise/sunset, zero by mid-morning and at night
    const rawDusk = w.duskAmount !== undefined
      ? w.duskAmount
      : smooth01(0.80, 0.42, day) * smooth01(0.10, 0.36, day);
    if (w.dayAmount !== undefined) skyMat.uniforms.uDay.value = day;
    // Continuous overcast (0..1): sky gradient darkens and greys smoothly over the 12 s blend.
    const overcast = Math.min(1, Math.max(0, w.overcast !== undefined ? w.overcast : 0));

    _top.set('#1f6fc9').lerp(_overTop, overcast);
    _mid.set('#4b9fe4').lerp(_overMid, overcast);
    _low.set('#9bd3f4').lerp(_overLow, overcast);
    _hor.set('#e9f4fb').lerp(_overHorizon, overcast);
    // low sun: deep blue zenith, violet mid sky, glowing orange horizon (sunrise / sunset)
    const dusk = rawDusk * (1 - overcast * 0.65);
    if (dusk > 0.001) {
      _top.lerp(_duskTop, dusk * 0.46);
      _mid.lerp(_duskMid, dusk * 0.42);
      _low.lerp(_duskLow, dusk * 0.62);
      _hor.lerp(_duskHorizon, dusk * 0.86);
    }
    skyMat.uniforms.uTopColor.value.copy(_top);
    skyMat.uniforms.uMidColor.value.copy(_mid);
    skyMat.uniforms.uLowColor.value.copy(_low);
    skyMat.uniforms.uHorizonColor.value.copy(_hor);
    skyMat.uniforms.uMoon.value = Math.max(0, moon) * (1 - overcast * 0.90);
    skyMat.uniforms.uCloudCover.value = w.cloudCover !== undefined ? w.cloudCover : 0.42;
    if (w.currentCloudColor) skyMat.uniforms.uCloudLight.value.set(w.currentCloudColor);
    if (w.currentCloudMid) skyMat.uniforms.uCloudMid.value.set(w.currentCloudMid);
    if (w.currentCloudShade) skyMat.uniforms.uCloudShade.value.set(w.currentCloudShade);
    if (w.currentSunColor) skyMat.uniforms.uSunColor.value.set(w.currentSunColor);

    // Distant ranges: bright airy haze by day, warm and dim at the horizon, gone at night
    const mtFade = smooth01(0.02, 0.55, day);
    mountains.visible = mtFade > 0.01;
    if (mountains.visible) {
      for (const m of mountains.children) {
        m.material.opacity = mtFade * 0.96 * (1 - overcast * 0.35);
        _mtTint.setRGB(1, 1, 1).lerp(_mtDusk, dusk * 0.55).lerp(_mtNight, 1 - smooth01(0.0, 0.45, day));
        m.material.color.copy(_mtTint).multiplyScalar(0.45 + 0.55 * smooth01(0.0, 0.6, day));
      }
    }
    if (scene.background && scene.background.isColor) {
      scene.background.copy(skyMat.uniforms.uMidColor.value).multiplyScalar(day);
    }
  }

  return { sun, hemi, rim, sunDir, moonDir, update, applyWeather, setSunAngle, setKeyLight, setShadowQuality, setQuality, haze, clouds, sky };
}
