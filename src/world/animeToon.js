import * as THREE from 'three';

/**
 * Shared anime / cel-shading utilities and cohesive summer-countryside palette.
 * Inspired by Genshin Impact environments and Initial D mountain roads:
 *   - Soft stepped lighting bands (never harsh 1-bit black-and-white)
 *   - Cool sky-blue / periwinkle shadow lift (never pure black shadows)
 *   - Selective, subtle dark-indigo outlines for hero silhouettes
 */

export const ANIME_PALETTE = {
  // Sky & atmosphere (clean, airy Japanese summer daylight)
  skyZenith: '#2a7fd4',
  skyMid: '#58aae8',
  skyLow: '#9ad4f6',
  skyHorizon: '#e4f2fb',
  fogDay: '#cae4f4',
  cloudLight: '#fffdf7',
  cloudShade: '#b5cde8',

  // Lighting
  sunColor: '#fff3de',
  hemiSky: '#b8dcf8',
  hemiGround: '#829472',
  rimColor: '#c8e2ff',

  // Outlines (deep muted slate, never pure black)
  outlineDark: '#263042',
  outlineVehicle: '#1f2a3c',

  // Shadow lift tint (soft airy sky-lavender, subtle so grey tarmac stays neutral)
  shadowTint: new THREE.Color('#9fb5cf'),
};

const _gradientCache = new Map();

/**
 * Generates a smooth painterly 1D ramp texture for MeshToonMaterial.
 * Higher floor prevents harsh dark shadows on architecture and foliage.
 */
export function getToonGradient(kind = 'standard') {
  if (_gradientCache.has(kind)) return _gradientCache.get(kind);

  let stops;
  if (kind === 'soft') {
    stops = [165, 192, 224, 248];
  } else if (kind === 'car') {
    stops = [150, 184, 226, 252];
  } else if (kind === 'architecture') {
    stops = [168, 200, 232, 250];
  } else {
    stops = [160, 195, 230, 250];
  }

  const width = stops.length;
  const data = new Uint8Array(width * 4);
  for (let i = 0; i < width; i++) {
    const v = stops[i];
    data[i * 4 + 0] = v;
    data[i * 4 + 1] = v;
    data[i * 4 + 2] = v;
    data[i * 4 + 3] = 255;
  }

  const tex = new THREE.DataTexture(data, width, 1, THREE.RGBAFormat);
  tex.colorSpace = THREE.NoColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;

  _gradientCache.set(kind, tex);
  return tex;
}

/**
 * Creates a subtle inverted-hull outline mesh (BackSide extrusion along vertex
 * normals) for hero silhouettes such as the player vehicle.
 * Keep thickness small (0.012–0.025) so lines stay crisp and illustrated.
 */
export function createToonOutlineMesh(geometry, { thickness = 0.018, color = ANIME_PALETTE.outlineVehicle, opacity = 0.72 } = {}) {
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    transparent: opacity < 1,
    depthWrite: true,
    uniforms: {
      uThickness: { value: thickness },
      uColor: { value: new THREE.Color(color) },
      uOpacity: { value: opacity },
    },
    vertexShader: /* glsl */ `
      uniform float uThickness;
      void main() {
        vec3 n = normalize(normal);
        vec3 displaced = position + n * uThickness;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(displaced, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uOpacity;
      void main() {
        gl_FragColor = vec4(uColor, uOpacity);
      }
    `,
  });
  const mesh = new THREE.Mesh(geometry, mat);
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.renderOrder = 0;
  return mesh;
}

/**
 * Enhances a Three.js MeshStandardMaterial or MeshPhysicalMaterial with subtle
 * anime cel-shading cues:
 *   - Gentle stepped shadow floor + cool sky-blue tint in dark areas
 *   - Subtle warm-tinted sunlit rim lift
 *   - Optional aerial blue-haze tint with distance (for terrain/mountains)
 *
 * Preserves existing maps, normalMaps, vertexColors, shadows, and fog.
 */
export function applyAnimeShading(material, {
  shadowLift = 0.08,
  rimStrength = 0.05,
  stepStrength = 0.14,
  aerialStrength = 0.0,
  aerialColor = '#b4d8f2',
  shadowTint = '#b4c6dc',
  cacheKey = 'anime-std',
} = {}) {
  material.customProgramCacheKey = () => `${cacheKey}-${shadowLift}-${rimStrength}-${stepStrength}-${aerialStrength}-${shadowTint}`;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uAnimeShadowTint = { value: new THREE.Color(shadowTint) };
    shader.uniforms.uAnimeShadowLift = { value: shadowLift };
    shader.uniforms.uAnimeRimStrength = { value: rimStrength };
    shader.uniforms.uAnimeStepStrength = { value: stepStrength };
    shader.uniforms.uAnimeAerialStrength = { value: aerialStrength };
    shader.uniforms.uAnimeAerialColor = { value: new THREE.Color(aerialColor) };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `
        #include <common>
        varying float vAnimeDist;
        varying vec3 vAnimeWorldNormal;
        `
      )
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `
        #include <begin_vertex>
        vec4 _aWorldPos = modelMatrix * vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          _aWorldPos = modelMatrix * instanceMatrix * vec4(transformed, 1.0);
        #endif
        vAnimeDist = length(cameraPosition - _aWorldPos.xyz);
        mat3 _aNormMat = mat3(modelMatrix);
        #ifdef USE_INSTANCING
          _aNormMat = _aNormMat * mat3(instanceMatrix);
        #endif
        vAnimeWorldNormal = normalize(_aNormMat * objectNormal);
        `
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `
        #include <common>
        uniform vec3 uAnimeShadowTint;
        uniform float uAnimeShadowLift;
        uniform float uAnimeRimStrength;
        uniform float uAnimeStepStrength;
        uniform float uAnimeAerialStrength;
        uniform vec3 uAnimeAerialColor;
        varying float vAnimeDist;
        varying vec3 vAnimeWorldNormal;
        `
      )
      .replace(
        '#include <dithering_fragment>',
        /* glsl */ `
        {
          // Painterly highlight roll-off + gentle sunlit/shadow separation (never crushes darks or blows out whites)
          float _lum = dot(gl_FragColor.rgb, vec3(0.2126, 0.7152, 0.0722));
          float _band = smoothstep(0.06, 0.38, _lum) * 0.55 + smoothstep(0.42, 0.85, _lum) * 0.45;
          float _shadeFactor = mix(1.0, (0.90 + _band * 0.14), clamp(uAnimeStepStrength, 0.0, 1.0) * 0.55);
          gl_FragColor.rgb *= _shadeFactor;

          // Soft neutral-cool shadow lift to keep shadows open and airy
          float _shadowMask = 1.0 - smoothstep(0.02, 0.28, _lum);
          gl_FragColor.rgb += uAnimeShadowTint * (_shadowMask * uAnimeShadowLift * 0.11);

          // Restrained sky rim along upward-facing silhouettes only
          if (uAnimeRimStrength > 0.001) {
            vec3 _vDir = normalize(vViewPosition);
            float _rim = pow(1.0 - clamp(abs(dot(normalize(normal), _vDir)), 0.0, 1.0), 3.6);
            float _upMask = clamp(vAnimeWorldNormal.y * 0.5 + 0.5, 0.0, 1.0);
            gl_FragColor.rgb += vec3(0.88, 0.94, 1.0) * _rim * _upMask * min(uAnimeRimStrength, 0.14);
          }

          // Gentle atmospheric perspective on distant terrain & mountains
          if (uAnimeAerialStrength > 0.001) {
            float _aerial = smoothstep(260.0, 2200.0, vAnimeDist) * uAnimeAerialStrength;
            gl_FragColor.rgb = mix(gl_FragColor.rgb, uAnimeAerialColor * (0.90 + _lum * 0.12), clamp(_aerial, 0.0, 0.65));
          }

          // Softly compress extreme bright peaks so roofs/walls never bloom into harsh white slabs
          float _over = max(0.0, _lum - 0.92);
          if (_over > 0.0) {
            gl_FragColor.rgb *= (0.92 + _over / (1.0 + _over * 1.4)) / max(_lum, 1e-4);
          }
        }
        #include <dithering_fragment>
        `
      );
  };
  material.needsUpdate = true;
  return material;
}

/**
 * Creates a clean MeshToonMaterial that respects our anime color ramp.
 */
export function makeToonMaterial(opts = {}, rampKind = 'soft') {
  return new THREE.MeshToonMaterial({
    gradientMap: getToonGradient(rampKind),
    ...opts,
  });
}
