import * as THREE from 'three';

/**
 * Clean, restrained anime film color grading shader:
 *  - No muddy blue/navy cast on neutral asphalt or shadows
 *  - Soft highlight roll-off (prevents glowing white roofs/walls)
 *  - Gentle natural saturation and vibrance
 *  - Very light unsharp mask for crisp architectural silhouettes
 */
export const StylizedGradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uResolution: { value: new THREE.Vector2(1280, 720) },
    uExposure: { value: 1.0 },
    uContrast: { value: 1.02 },
    uSaturation: { value: 1.04 },
    uVibrance: { value: 0.08 },
    uSharpen: { value: 0.10 },
    uChromatic: { value: 0.00018 },
    uVignette: { value: 0.10 },
    uShadowTint: { value: new THREE.Vector3(0.002, 0.003, 0.004) },
    uMidTint: { value: new THREE.Vector3(0.003, 0.002, -0.001) },
    uHighlightTint: { value: new THREE.Vector3(1.01, 1.00, 0.97) },
    uSkyBoost: { value: 0.04 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform vec2 uResolution;
    uniform float uExposure;
    uniform float uContrast;
    uniform float uSaturation;
    uniform float uVibrance;
    uniform float uSharpen;
    uniform float uChromatic;
    uniform float uVignette;
    uniform vec3 uShadowTint;
    uniform vec3 uMidTint;
    uniform vec3 uHighlightTint;
    uniform float uSkyBoost;
    varying vec2 vUv;

    float lumaOf(vec3 c) {
      return dot(c, vec3(0.2126, 0.7152, 0.0722));
    }

    vec3 sampleScene(vec2 uv) {
      return texture2D(tDiffuse, clamp(uv, 0.001, 0.999)).rgb;
    }

    void main() {
      vec2 center = vUv - 0.5;
      float dist2 = dot(center, center);

      vec2 caOffset = center * uChromatic * (0.25 + dist2 * 1.8);
      vec3 col;
      col.r = sampleScene(vUv + caOffset).r;
      col.g = sampleScene(vUv).g;
      col.b = sampleScene(vUv - caOffset).b;

      if (uSharpen > 0.001) {
        vec2 px = 1.0 / max(uResolution, vec2(1.0));
        vec3 n = sampleScene(vUv + vec2(0.0, px.y));
        vec3 s = sampleScene(vUv - vec2(0.0, px.y));
        vec3 e = sampleScene(vUv + vec2(px.x, 0.0));
        vec3 w = sampleScene(vUv - vec2(px.x, 0.0));
        vec3 blur = (n + s + e + w) * 0.25;
        vec3 detail = clamp(col - blur, vec3(-0.10), vec3(0.10));
        col = max(vec3(0.0), col + detail * uSharpen);
      }

      col *= uExposure;

      // Subtle warm sunlight highlights, neutral-airy shadows
      float l = lumaOf(col);
      float shadowMask = clamp(1.0 - smoothstep(0.0, 0.30, l), 0.0, 1.0);
      float highMask = smoothstep(0.45, 1.05, l);
      float midMask = clamp(1.0 - shadowMask - highMask, 0.0, 1.0);

      col += uShadowTint * shadowMask;
      col += uMidTint * midMask;
      col *= mix(vec3(1.0), uHighlightTint, highMask);

      // Gentle upper-sky clarity
      float blueLead = clamp((col.b - max(col.r, col.g * 0.88)) * 2.0, 0.0, 1.0);
      float skyMask = blueLead * smoothstep(0.36, 0.80, l) * smoothstep(0.36, 0.62, vUv.y);
      col.b += skyMask * uSkyBoost * 0.22;
      col.g += skyMask * uSkyBoost * 0.10;

      // Balanced gentle contrast
      col = max(vec3(0.0), (col - 0.18) * uContrast + 0.18);

      // Restrained natural vibrance
      float l2 = lumaOf(col);
      float cMax = max(col.r, max(col.g, col.b));
      float cMin = min(col.r, min(col.g, col.b));
      float sat = cMax - cMin;
      float vibBoost = 1.0 + uVibrance * (1.0 - clamp(sat * 1.5, 0.0, 1.0));
      col = max(vec3(0.0), mix(vec3(l2), col, uSaturation * vibBoost));

      // Subtle vignette
      float vig = 1.0 - dist2 * uVignette * 1.35;
      col *= clamp(vig, 0.88, 1.0);

      gl_FragColor = vec4(col, 1.0);
    }
  `,
};
