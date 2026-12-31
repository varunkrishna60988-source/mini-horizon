// Procedural high-dynamic-range sky ("HDRI") baked into a PMREM environment.
//
// A real HDRI panorama is just a sky where the sun disc is orders of magnitude
// brighter than the rest of the dome. Shipping a multi-megabyte .hdr file is not
// needed: this module renders an analytic HDR sky - physical gradient, forward
// (Mie) scattering halo, intense sun disc, sun-lit cloud deck, horizon haze and a
// ground-bounce hemisphere - into a half-float cube with PMREMGenerator.
//
// environment.js keeps the uniforms in sync with weather and time of day and calls
// bake() again when they change noticeably, so reflections on paint, glass, chrome
// and wet tarmac always agree with the sky the player is looking at.

import * as THREE from 'three';

const VERT = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const FRAG = /* glsl */ `
  uniform vec3 uTop;
  uniform vec3 uMid;
  uniform vec3 uLow;
  uniform vec3 uHorizon;
  uniform vec3 uCloudLit;
  uniform vec3 uCloudShade;
  uniform float uCloudCover;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform float uSunIntensity;
  uniform float uSunGlow;
  uniform vec3 uGroundNear;
  uniform vec3 uGroundFar;
  uniform float uDay;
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
      v += a * noise(p);
      p = rot * p * 2.03 + vec2(1.7, 9.2);
      a *= 0.5;
    }
    return v;
  }
  float cloudField(vec2 uv) {
    vec2 w = vec2(
      fbm(uv * 0.55 + vec2(1.3, 7.1)),
      fbm(uv * 0.62 + vec2(8.3, 2.6))
    ) - 0.5;
    float base = fbm(uv * 0.86 + w * 0.62 + vec2(4.2, -1.8));
    float detail = fbm(uv * 2.35 + w * 1.15 + vec2(2.7, 5.1));
    return base * 0.74 + detail * 0.26;
  }

  void main() {
    vec3 d = normalize(vDir);
    vec3 sd = normalize(uSunDir);
    float h = d.y;
    float day = clamp(uDay, 0.0, 1.0);
    float mu = max(dot(d, sd), 0.0);

    // ---- sky dome gradient (matches the visible sky dome's palette) ----
    vec3 sky = mix(uHorizon, uLow, smoothstep(0.0, 0.12, h));
    sky = mix(sky, uMid, smoothstep(0.10, 0.38, h));
    sky = mix(sky, uTop, smoothstep(0.34, 0.92, h));

    // ---- forward scattering: wide warm glow, tight corona, HDR sun disc ----
    float haze = 0.30 + 0.70 * (1.0 - clamp(h, 0.0, 1.0));
    float glow = pow(mu, 4.0) * 0.20 + pow(mu, 32.0) * 0.55 + pow(mu, 300.0) * 2.0;
    sky += uSunColor * uSunGlow * glow * haze;
    float disc = smoothstep(0.9989, 0.99975, dot(d, sd));
    sky += uSunColor * uSunIntensity * disc;

    // ---- sun-lit cloud deck (same density field as the sky shader) ----
    if (h > 0.004) {
      vec2 uv = d.xz / (h + 0.20);
      float shape = cloudField(uv);
      float thresh = 0.985 - clamp(uCloudCover, 0.10, 0.95) * 0.62;
      float mask = smoothstep(thresh - 0.02, thresh + 0.085, shape) * smoothstep(0.006, 0.10, h);
      vec2 sunOff = normalize(sd.xz + vec2(1e-4)) * 0.085;
      float shapeSun = cloudField(uv + sunOff);
      float lit = clamp((shape - shapeSun) * 3.6 + 0.52, 0.0, 1.0);
      float density = smoothstep(thresh, thresh + 0.20, shape);
      float crown = smoothstep(0.40, 0.86, density + lit * 0.25);
      float shade = clamp(lit * 0.62 + crown * 0.50, 0.0, 1.0);
      vec3 cCol = mix(uCloudShade, uCloudLit, smoothstep(0.15, 0.95, shade));
      // silver lining where the sun grazes the cloud edges
      cCol += uSunColor * pow(mu, 6.0) * (1.0 - density * 0.45) * 0.40;
      sky = mix(sky, cCol, clamp(mask, 0.0, 1.0) * 0.96);
    }

    // ---- night: deep blue ambient sky ----
    vec3 nightSky = mix(vec3(0.020, 0.030, 0.062), vec3(0.007, 0.011, 0.028), smoothstep(0.0, 0.6, h));
    sky = mix(nightSky, sky, day);

    // ---- lower hemisphere: ground bounce (grass / earth average) ----
    vec3 ground = mix(uGroundNear, uGroundFar, smoothstep(0.0, -0.40, h));
    ground *= 0.06 + 0.94 * day;

    gl_FragColor = vec4(h >= 0.0 ? sky : ground, 1.0);
  }
`;

export function createHdrEnvironment(renderer) {
  const uniforms = {
    uTop: { value: new THREE.Color('#1f6fc9') },
    uMid: { value: new THREE.Color('#4b9fe4') },
    uLow: { value: new THREE.Color('#9bd3f4') },
    uHorizon: { value: new THREE.Color('#e9f4fb') },
    uCloudLit: { value: new THREE.Color('#fffdf8') },
    uCloudShade: { value: new THREE.Color('#a7c2e0') },
    uCloudCover: { value: 0.44 },
    uSunDir: { value: new THREE.Vector3(0.3, 0.56, -0.77).normalize() },
    uSunColor: { value: new THREE.Color('#fff2dc') },
    uSunIntensity: { value: 42 },
    uSunGlow: { value: 1 },
    uGroundNear: { value: new THREE.Color('#6f7763') },
    uGroundFar: { value: new THREE.Color('#39443a') },
    uDay: { value: 1 },
  };
  const scene = new THREE.Scene();
  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: VERT,
    fragmentShader: FRAG,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    fog: false,
    toneMapped: false,
  });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(50, 48, 32), mat);
  dome.frustumCulled = false;
  scene.add(dome);

  const pmrem = new THREE.PMREMGenerator(renderer);
  let rt = null;

  /** Render the current HDR sky into a fresh PMREM cube and return its texture. */
  function bake() {
    const next = pmrem.fromScene(scene, 0, 0.5, 200);
    if (rt) rt.dispose();
    rt = next;
    return rt.texture;
  }

  function dispose() {
    if (rt) rt.dispose();
    pmrem.dispose();
    dome.geometry.dispose();
    mat.dispose();
  }

  return { uniforms, bake, dispose };
}
