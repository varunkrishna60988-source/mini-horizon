// Graphics quality presets and the automatic performance governor.
// Pure data + maths (no DOM / Three.js) so it can be unit-tested in Node.
//
// Performance-first design: every preset renders directly to the canvas with no
// post-processing, no real-time shadows, no ambient occlusion, no bloom and no
// HDR environment map. Presets only scale the settings that stay cheap and
// predictable to adjust: render resolution (with an absolute pixel budget so
// big / 4K windows and screen recording cannot explode the fill rate), sky
// cloud detail, vegetation draw distance / streaming budget and how much of the
// living world is kept on screen.
//
// The default `auto` setting starts from a conservative hardware guess and then
// scales resolution and, if needed, the preset itself to hold ~60 FPS.

export const GRAPHICS_TIERS = ['low', 'medium', 'high', 'ultra'];
export const QUALITY_SETTINGS = ['auto', ...GRAPHICS_TIERS];

export function validQuality(value) {
  return QUALITY_SETTINGS.includes(value) ? value : 'auto';
}

// `pixelRatio` is a cap in device pixels per CSS pixel (never above the
// display's own DPR); `maxPixels` caps the absolute framebuffer size so the
// renderer stays fast on large displays and while recording. `msaa`, `shadows`,
// `ao` and `bloom` are kept as explicit fields (always off) so the presets stay
// self-documenting and the test suite can lock the performance contract in.
export const GRAPHICS_PRESETS = {
  low: {
    label: 'Low',
    pixelRatio: 0.7, maxPixels: 360000, msaa: 0, shadows: false, ao: false, bloom: false,
    skyQuality: 0, // no clouds: painted gradient sky only
    vegBuildMs: 1.2, vegLod0: 0, vegLod1: 110, vegLod2: 340, vegUnload: 500,
    carCull: 130, lampRange: 150, stationRange: 360,
    rainDensity: 0.4, // thin rain streak field on Low (still reads clearly as rain)
  },
  medium: {
    label: 'Medium',
    pixelRatio: 0.9, maxPixels: 600000, msaa: 0, shadows: false, ao: false, bloom: false,
    skyQuality: 2, // 2-octave soft cloud banks
    vegBuildMs: 1.6, vegLod0: 48, vegLod1: 135, vegLod2: 430, vegUnload: 620,
    carCull: 180, lampRange: 200, stationRange: 500,
    rainDensity: 0.65,
  },
  high: {
    label: 'High',
    pixelRatio: 1.25, maxPixels: 950000, msaa: 0, shadows: false, ao: false, bloom: false,
    skyQuality: 3, // 3-octave cloud banks
    vegBuildMs: 2, vegLod0: 72, vegLod1: 170, vegLod2: 540, vegUnload: 740,
    carCull: 240, lampRange: 250, stationRange: 660,
    rainDensity: 1,
  },
  ultra: {
    label: 'Ultra',
    pixelRatio: 1.5, maxPixels: 1300000, msaa: 0, shadows: false, ao: false, bloom: false,
    skyQuality: 4, // full 5-octave clouds + cirrus + lit cloud faces
    vegBuildMs: 2.5, vegLod0: 96, vegLod1: 215, vegLod2: 660, vegUnload: 880,
    carCull: 300, lampRange: 300, stationRange: 820,
    rainDensity: 1,
  },
};

// Mobile presets (phones / tablets only). They keep the same cheap direct-to-canvas
// pipeline as the desktop presets, but they are tuned for smooth 60 FPS play on a phone:
//  - a 2x-cap / ~1.4 M-pixel budget on the default Medium tier: crisp enough to avoid any
//    blur (at least 1x CSS pixels, usually 1.8-2x) without paying for 3x native fill rate;
//  - cheap sky noise, tighter foliage streaming budgets, shorter traffic / lamp ranges and
//    a lower rain density so every frame stays inside a phone's GPU/CPU budget;
//  - High and Ultra stay selectable for powerful phones that want more detail.
// Desktop presets above are untouched, so desktop graphics stay exactly as they were.
export const MOBILE_GRAPHICS_PRESETS = {
  low: {
    label: 'Low', mobile: true,
    pixelRatio: 1.5, maxPixels: 750000, msaa: 0, shadows: false, ao: false, bloom: false,
    skyQuality: 1,
    vegBuildMs: 0.6, vegLod0: 24, vegLod1: 110, vegLod2: 320, vegUnload: 480,
    carCull: 140, lampRange: 165, stationRange: 400,
    rainDensity: 0.45,
  },
  medium: {
    label: 'Medium', mobile: true,
    pixelRatio: 2, maxPixels: 1400000, msaa: 0, shadows: false, ao: false, bloom: false,
    skyQuality: 2,
    vegBuildMs: 1.0, vegLod0: 44, vegLod1: 140, vegLod2: 420, vegUnload: 580,
    carCull: 180, lampRange: 200, stationRange: 500,
    rainDensity: 0.65,
  },
  high: {
    label: 'High', mobile: true,
    pixelRatio: 3, maxPixels: 2400000, msaa: 0, shadows: false, ao: false, bloom: false,
    skyQuality: 3,
    vegBuildMs: 1.5, vegLod0: 72, vegLod1: 180, vegLod2: 540, vegUnload: 720,
    carCull: 240, lampRange: 250, stationRange: 660,
    rainDensity: 0.9,
  },
  ultra: {
    label: 'Ultra', mobile: true,
    pixelRatio: 3, maxPixels: 3600000, msaa: 0, shadows: false, ao: false, bloom: false,
    skyQuality: 4,
    vegBuildMs: 1.8, vegLod0: 96, vegLod1: 215, vegLod2: 660, vegUnload: 880,
    carCull: 300, lampRange: 300, stationRange: 820,
    rainDensity: 1,
  },
};

// Phones start on the clear, performance-balanced Medium tier (sharp ~2x rendering, cheap
// sky/foliage/rain budgets). The auto governor still lowers resolution slightly and then the
// tier if a device cannot hold the frame rate; High/Ultra remain manual options.
export const MOBILE_AUTO_TIER = 'medium';

// Auto-governor tuning for phones: reacts in a shorter window, never drops resolution below
// 0.75x of the preset (which still stays at or above 1x CSS pixels) and never silently climbs
// above the Medium default from headroom alone (High / Ultra are manual choices). Desktop
// keeps AutoQuality's original defaults untouched.
export const MOBILE_GOVERNOR_OPTS = { minScale: 0.75, window: 0.4, maxTier: MOBILE_AUTO_TIER };

export function validTier(tier) {
  return GRAPHICS_TIERS.includes(tier) ? tier : 'medium';
}

/**
 * Resolve a saved quality setting ('auto' | tier) to a concrete preset.
 * Pass `{ mobile: true }` on phones/tablets to get the high-DPI mobile preset table;
 * omitting the option (desktop) keeps the original presets unchanged.
 */
export function qualityProfile(setting, fallbackTier = 'medium', { mobile = false } = {}) {
  const tier = setting === 'auto' ? validTier(fallbackTier) : validTier(setting);
  const table = mobile ? MOBILE_GRAPHICS_PRESETS : GRAPHICS_PRESETS;
  return { tier, ...table[tier] };
}

/**
 * Conservative first guess for `auto` mode. `env` lets tests inject hardware
 * details: { gpu, cores, memory } (memory in GB).
 */
export function detectDefaultTier(env = {}) {
  const gpu = String(env.gpu || '').toLowerCase();
  const cores = Number.isFinite(env.cores) ? env.cores : 4;
  const memory = Number.isFinite(env.memory) ? env.memory : 4;
  if (/swiftshader|llvmpipe|softpipe|software|basic render/.test(gpu)) return 'low';
  if (cores <= 2 || memory <= 2) return 'low';
  if (/intel|uhd|iris|mali|adreno|powervr/.test(gpu)) return 'medium';
  if (cores >= 8 && memory >= 8 && /nvidia|geforce|rtx|gtx|radeon rx|rx \d|arc a/.test(gpu)) return 'high';
  return 'medium';
}

/**
 * Closed-loop governor for auto mode.
 *  - sample(dt) is fed every rendered frame (ignored while paused/hidden).
 *  - If the smoothed FPS drops below `slowFps`, resolution scale steps down
 *    first (to minScale), then the preset drops one tier. A severe drop (below
 *    70 % of slowFps) takes a bigger step so lag is cut within a few frames.
 *  - With sustained headroom (> fastFps for several windows) scale and then
 *    the preset step back up. A tier that had to be abandoned is blocked so
 *    the governor cannot oscillate around its limit.
 */
export class AutoQuality {
  constructor(startTier = 'medium', opts = {}) {
    this.minScale = opts.minScale ?? 0.6;
    this.window = opts.window ?? 0.5;
    this.slowFps = opts.slowFps ?? 54;
    this.fastFps = opts.fastFps ?? 57.5;
    // Optional ceiling for automatic headroom upscaling (null = unlimited, desktop default).
    this.maxTier = opts.maxTier ? validTier(opts.maxTier) : null;
    this.tier = validTier(startTier);
    this.scale = 1;
    this.blockedTier = null;
    this.resetWindow(0.35);
  }

  /** Forget the current measurement window (mode switch, quality change, resize). */
  resetWindow(cooldown = 0.35) {
    this._time = 0;
    this._frames = 0;
    this._cool = cooldown;
    this._fast = 0;
    this._slow = 0;
  }

  /** Manual tier change (keeps the governor's blocked-tier memory clear). */
  setTier(tier) {
    this.tier = validTier(tier);
    this.scale = 1;
    this.blockedTier = null;
    this.resetWindow(0.6);
  }

  /** Feed one rendered frame's delta time. Returns null or { tier, scale, reason, fps }. */
  sample(dt) {
    if (!(dt > 0) || dt > 0.25) return null;
    if (this._cool > 0) {
      this._cool -= dt;
      return null;
    }
    this._time += dt;
    this._frames++;
    if (this._time < this.window) return null;

    const fps = this._frames / this._time;
    this._time = 0;
    this._frames = 0;
    const idx = GRAPHICS_TIERS.indexOf(this.tier);

    if (fps < this.slowFps) {
      this._fast = 0;
      this._slow++;
      let changed = false;
      const step = fps < this.slowFps * 0.7 ? 0.2 : 0.1;
      if (this.scale > this.minScale + 1e-6) {
        this.scale = Math.max(this.minScale, Math.round((this.scale - step) * 100) / 100);
        changed = true;
      } else if (idx > 0) {
        this.blockedTier = this.tier; // don't immediately climb back into the slow tier
        this.tier = GRAPHICS_TIERS[idx - 1];
        this.scale = 1;
        this._slow = 0;
        changed = true;
      }
      if (changed) {
        // scaling alone settles quickly; dropping a tier waits a little longer for the
        // new shaders-free pipeline to prove itself before deciding again
        this._cool = idx > GRAPHICS_TIERS.indexOf(this.tier) ? 1.2 : 0.45;
        return { tier: this.tier, scale: this.scale, reason: 'slow', fps: Math.round(fps * 10) / 10 };
      }
      return null;
    }

    if (fps > this.fastFps) {
      this._slow = 0;
      this._fast++;
      if (this.scale < 1 - 1e-6 && this._fast >= 2) {
        this.scale = Math.min(1, Math.round((this.scale + 0.1) * 100) / 100);
        this._fast = 0;
        this._cool = 0.6;
        return { tier: this.tier, scale: this.scale, reason: 'headroom', fps: Math.round(fps * 10) / 10 };
      }
      const next = GRAPHICS_TIERS[idx + 1];
      const underCeiling = !this.maxTier || (next && GRAPHICS_TIERS.indexOf(next) <= GRAPHICS_TIERS.indexOf(this.maxTier));
      if (this.scale >= 1 - 1e-6 && next && underCeiling && next !== this.blockedTier && this._fast >= 6) {
        this.tier = next;
        this._fast = 0;
        this._cool = 1.0;
        return { tier: this.tier, scale: this.scale, reason: 'headroom', fps: Math.round(fps * 10) / 10 };
      }
      return null;
    }

    this._fast = 0;
    this._slow = 0;
    return null;
  }
}
