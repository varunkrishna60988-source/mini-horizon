import * as THREE from 'three';
import { cycleState, HOURS_PER_SECOND } from '../game/dayCycle.js';
import {
  WeatherClock,
  WEATHER_TRANSITION_SECONDS,
  resolveWeatherName,
  isRainWeather,
} from '../game/weatherCycle.js';

// ============================================================================
// Weather system: clear, cloudy, light rain and heavy rain.
//
// The automatic clock lives in game/weatherCycle.js and only runs while gameplay is
// active: the game calls update(dt, focus, true) while driving and
// update(dt, focus, false) in the menu and while paused, so the 5-minute countdown
// freezes exactly where it was. The day/night clock is completely independent and
// keeps advancing with dt.
//
// Every condition change is blended over 12 seconds (position-independent scalar and
// colour interpolation), and the sky shader reads the blended overcast / cloud fields,
// so nothing snaps. The whole system is cheap: one no-shadow hemisphere light, one
// directional key light (already part of the base scene) and at most 640 short line
// segments of rain in a single draw call. Low lowers that to 40%, Medium to 65%.
// ============================================================================

const c01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

export const WEATHER_STATES = {
  clear: {
    fogDensity: 0.00028, fogColor: '#cae4f4',
    sunIntensity: 1.75, sunColor: '#fff3de', hemiIntensity: 1.05, hemiSky: '#b8dcf8',
    skyOvercast: 0, cloudCover: 0.42,
    cloudLight: '#fffdf8', cloudMid: '#e3eef9', cloudShade: '#a7c2e0',
    rainAmount: 0, wetRoad: 0, headlightIntensity: 0,
  },
  cloudy: {
    fogDensity: 0.00042, fogColor: '#bcc8d3',
    sunIntensity: 1.62, sunColor: '#edf0f2', hemiIntensity: 0.95, hemiSky: '#c7d3df',
    skyOvercast: 0.42, cloudCover: 0.68,
    cloudLight: '#e6e9ec', cloudMid: '#cbd5df', cloudShade: '#97a8ba',
    rainAmount: 0, wetRoad: 0.08, headlightIntensity: 0.15,
  },
  lightRain: {
    fogDensity: 0.00056, fogColor: '#a9b5c1',
    sunIntensity: 1.38, sunColor: '#d5dde4', hemiIntensity: 0.88, hemiSky: '#aab9c8',
    skyOvercast: 0.64, cloudCover: 0.84,
    cloudLight: '#c4ccd4', cloudMid: '#a7b4c2', cloudShade: '#7e8ea0',
    rainAmount: 0.42, wetRoad: 0.72, headlightIntensity: 0.45,
  },
  heavyRain: {
    fogDensity: 0.00070, fogColor: '#98a5b2',
    sunIntensity: 1.15, sunColor: '#c2ccd6', hemiIntensity: 0.80, hemiSky: '#95a6b8',
    skyOvercast: 0.84, cloudCover: 0.93,
    cloudLight: '#b4bec9', cloudMid: '#98a6b5', cloudShade: '#728294',
    rainAmount: 1.0, wetRoad: 1.0, headlightIntensity: 0.68,
  },
};

const MOONLIGHT = new THREE.Color('#8fa8d8'); // cold blue fill once the sun is down
const MOON_GROUND = new THREE.Color('#141b29'); // night ground bounce for the hemisphere light
const SUN_LOW = new THREE.Color('#ff9a55'); // golden-hour tint on the key light
const FOG_DUSK = new THREE.Color('#ffb27a');
const MOON_ELEVATION = 38; // degrees: the moon rides high while the sun is down

// Lightweight rain volume: short line segments in a single draw call, around the player.
const MAX_RAIN_DROPS = 640;
const RAIN_HALF_SPAN = 32;
const RAIN_SPAN = RAIN_HALF_SPAN * 2;
const RAIN_HEIGHT = 38;

// per-frame scratch colours (no allocations in the hot path)
const _sunCol = new THREE.Color();
const _fogDusk = new THREE.Color();
const _mixB = new THREE.Color();

export class WeatherSystem {
  constructor(scene, sun, hemi, renderer, environment = null) {
    this.scene = scene;
    this.sun = sun;
    this.hemi = hemi;
    this.renderer = renderer;
    this.environment = environment;

    this.clock = new WeatherClock();
    this.currentState = 'clear';
    this.targetState = 'clear';
    this.blend = 1; // 1 = fully at the current target condition
    this.prevState = { ...WEATHER_STATES.clear };
    this.nextState = { ...WEATHER_STATES.clear };
    this.autoVersion = 0; // increments at each automatic condition change
    this.rainDensity = 1; // preset rain scale (Low = 0.45)
    this.mobile = false; // mobile presets integrate the rain streaks at ~30 Hz
    this._rainAccum = 0;

    this.time = 7; // clock in hours 0..24: the world starts at 07:00, a bright morning
    this.daySpeed = HOURS_PER_SECOND; // 0.04 h/s -> 24 h per 10 min (5 min day + 5 min night)
    this.cycle = cycleState(this.time);
    this.dayAmount = this.cycle.day;
    this.nightAmount = this.cycle.night;
    this.duskAmount = this.cycle.dusk;
    this.moonAmount = this.cycle.moon;
    this.isNight = !this.cycle.isDay;

    this.rainParticles = null;
    this.rainVelocities = null;
    this.rainLengths = null;
    this._rainActive = 0;
    this.wetRoad = 0;
    this.rainAmount = 0;
    this.overcast = 0;
    this.cloudCover = WEATHER_STATES.clear.cloudCover;
    this.focusX = 0;
    this.focusY = 0;
    this.focusZ = 0;

    // Reused blend buffer + colour scratch: the per-frame path must not allocate objects
    // (garbage collection shows up as periodic frame spikes, especially while recording).
    this._v = {
      fogDensity: 0, fogColor: new THREE.Color(),
      sunIntensity: 0, sunColor: new THREE.Color(),
      hemiIntensity: 0, hemiSky: new THREE.Color(),
      skyOvercast: 0, cloudCover: 0,
      cloudLight: new THREE.Color(), cloudMid: new THREE.Color(), cloudShade: new THREE.Color(),
      rainAmount: 0, wetRoad: 0, headlightIntensity: 0,
    };
    this._hemiGroundDay = hemi && hemi.groundColor ? hemi.groundColor.clone() : null;

    // outputs read by environment.applyWeather / the game / audio
    this.currentCloudColor = this._v.cloudLight.set(WEATHER_STATES.clear.cloudLight);
    this.currentCloudMid = this._v.cloudMid.set(WEATHER_STATES.clear.cloudMid);
    this.currentCloudShade = this._v.cloudShade.set(WEATHER_STATES.clear.cloudShade);
    this.currentSunColor = this._v.sunColor.set(WEATHER_STATES.clear.sunColor);
    this.currentHeadlightIntensity = 0;

    this._initRain();
  }

  // ------------------------------------------------------------------ rain
  _initRain() {
    // Wind-driven rain streaks: two vertices per drop, updated on the CPU and drawn as one
    // LineSegments call. Only the active drops are updated and submitted (drawRange).
    const count = MAX_RAIN_DROPS;
    const geo = new THREE.BufferGeometry();
    const positions = new Float32Array(count * 6);
    const velocities = new Float32Array(count);
    const lengths = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      velocities[i] = 24 + Math.random() * 15;
      lengths[i] = 0.55 + Math.random() * 0.85;
    }
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setDrawRange(0, 0);
    const mat = new THREE.LineBasicMaterial({
      color: '#c6d5e4', transparent: true, opacity: 0, depthWrite: false, fog: true,
    });
    this.rainParticles = new THREE.LineSegments(geo, mat);
    this.rainParticles.name = 'rain-streaks';
    this.rainParticles.frustumCulled = false;
    this.rainParticles.visible = false;
    this.rainParticles.renderOrder = 4;
    this.rainParticles.userData.noAO = true;
    this.scene.add(this.rainParticles);
    this.rainVelocities = velocities;
    this.rainLengths = lengths;
    this.rainWindX = -2.1;
    this.rainWindZ = -0.65;
  }

  _writeDrop(i, x, y, z) {
    const arr = this.rainParticles.geometry.attributes.position.array;
    const o = i * 6;
    const v = this.rainVelocities[i];
    const len = this.rainLengths[i];
    const t = len / v;
    arr[o] = x; arr[o + 1] = y; arr[o + 2] = z;
    arr[o + 3] = x - this.rainWindX * t;
    arr[o + 4] = y + len;
    arr[o + 5] = z - this.rainWindZ * t;
  }

  /** Fill drops [from, to) around the focus. `uniformY` spreads them through the volume. */
  _seedRain(from, to, uniformY) {
    const fx = this.focusX, fy = this.focusY, fz = this.focusZ;
    for (let i = from; i < to; i++) {
      const x = fx + (Math.random() - 0.5) * RAIN_SPAN;
      const y = uniformY ? fy - 4 + Math.random() * RAIN_HEIGHT : fy + 20 + Math.random() * 14;
      const z = fz + (Math.random() - 0.5) * RAIN_SPAN;
      this._writeDrop(i, x, y, z);
    }
  }

  _updateRain(dt, amount) {
    const p = this.rainParticles;
    if (!p) return;
    if (this.mobile) {
      // Phones update the CPU rain streak field at 30 Hz (still drawn every frame): half the
      // buffer writes and only the per-drop opacity/visibility work is skipped between ticks.
      this._rainAccum += dt;
      if (this._rainAccum < 1 / 30) return;
      dt = this._rainAccum;
      this._rainAccum = 0;
    }
    const a = c01(amount);
    const target = a > 0.015
      ? Math.max(1, Math.min(MAX_RAIN_DROPS, Math.round(MAX_RAIN_DROPS * this.rainDensity * Math.pow(a, 0.85))))
      : 0;
    const prev = this._rainActive;
    const vis = target > 0;
    if (vis !== p.visible) p.visible = vis;
    if (!vis) {
      p.material.opacity = 0;
      p.geometry.setDrawRange(0, 0);
      p.material.visible = true;
      this._rainActive = 0;
      this.currentRainDrops = 0;
      return;
    }

    // entering rain (or getting heavier): fill the newly submitted streaks around the player
    if (target > prev) this._seedRain(prev, target, true);
    p.geometry.setDrawRange(0, target * 2);
    p.material.opacity = Math.min(0.56, 0.10 + a * 0.44);

    const positions = p.geometry.attributes.position;
    const arr = positions.array;
    const vel = this.rainVelocities;
    const len = this.rainLengths;
    const windX = this.rainWindX, windZ = this.rainWindZ;
    const fx = this.focusX, fy = this.focusY, fz = this.focusZ;
    const R = RAIN_HALF_SPAN, R2 = RAIN_SPAN;
    for (let i = 0; i < target; i++) {
      const o = i * 6;
      let x = arr[o] + windX * dt;
      let y = arr[o + 1] - vel[i] * dt;
      let z = arr[o + 2] + windZ * dt;
      if (y < fy - 5) {
        // respawn at the top of the local volume around the player
        x = fx + (Math.random() - 0.5) * R2;
        y = fy + 20 + Math.random() * 14;
        z = fz + (Math.random() - 0.5) * R2;
      } else {
        // keep the streak volume centred on the player while driving
        if (x - fx > R) x -= R2; else if (x - fx < -R) x += R2;
        if (z - fz > R) z -= R2; else if (z - fz < -R) z += R2;
      }
      const t = len[i] / vel[i];
      arr[o] = x; arr[o + 1] = y; arr[o + 2] = z;
      arr[o + 3] = x - windX * t; arr[o + 4] = y + len[i]; arr[o + 5] = z - windZ * t;
    }
    positions.needsUpdate = true;
    this._rainActive = target;
    this.currentRainDrops = target;
  }

  // --------------------------------------------------------------- weather
  _snapshotCurrent() {
    const cur = this._currentValues();
    return {
      fogDensity: cur.fogDensity, fogColor: cur.fogColor.getHex(),
      sunIntensity: cur.sunIntensity, sunColor: cur.sunColor.getHex(),
      hemiIntensity: cur.hemiIntensity, hemiSky: cur.hemiSky.getHex(),
      skyOvercast: cur.skyOvercast, cloudCover: cur.cloudCover,
      cloudLight: cur.cloudLight.getHex(), cloudMid: cur.cloudMid.getHex(), cloudShade: cur.cloudShade.getHex(),
      rainAmount: cur.rainAmount, wetRoad: cur.wetRoad, headlightIntensity: cur.headlightIntensity,
    };
  }

  _beginBlend(key) {
    this.prevState = this._snapshotCurrent();
    this.nextState = { ...WEATHER_STATES[key] };
    this.blend = 0;
    this.currentState = key;
    this.targetState = key;
  }

  /**
   * Change the target condition. `instant` snaps (used for tests, screenshots and resets);
   * otherwise the system blends from whatever is on screen right now over 12 seconds.
   * `resetAutoTimer` restarts the 5-minute countdown (manual V key / fresh journey).
   */
  setWeather(state, instant = false, resetAutoTimer = false) {
    const key = resolveWeatherName(state);
    if (!key) return false;
    this.clock.setState(key, resetAutoTimer);
    if (instant) {
      this.blend = 1;
      this.prevState = { ...WEATHER_STATES[key] };
      this.nextState = { ...WEATHER_STATES[key] };
      this.currentState = key;
      this.targetState = key;
    } else {
      this._beginBlend(key);
    }
    return true;
  }

  /** Fresh journey: clear skies and a full 5-minute countdown. */
  resetAuto(instant = true) {
    this.clock.index = 0;
    this.clock.timer = 0;
    this.clock.changed = false;
    this.autoVersion = 0;
    return this.setWeather('clear', instant);
  }

  _currentValues() {
    const a = this.prevState, b = this.nextState, v = this._v;
    // smoothstep: eases into and out of each 12-second blend
    const raw = c01(this.blend);
    const t = raw * raw * (3 - 2 * raw);
    const lerp = (x, y) => x + (y - x) * t;
    v.fogDensity = lerp(a.fogDensity, b.fogDensity);
    v.fogColor.set(a.fogColor).lerp(_mixB.set(b.fogColor), t);
    v.sunIntensity = lerp(a.sunIntensity, b.sunIntensity);
    v.sunColor.set(a.sunColor).lerp(_mixB.set(b.sunColor), t);
    v.hemiIntensity = lerp(a.hemiIntensity, b.hemiIntensity);
    v.hemiSky.set(a.hemiSky).lerp(_mixB.set(b.hemiSky), t);
    v.skyOvercast = lerp(a.skyOvercast, b.skyOvercast);
    v.cloudCover = lerp(a.cloudCover, b.cloudCover);
    v.cloudLight.set(a.cloudLight).lerp(_mixB.set(b.cloudLight), t);
    v.cloudMid.set(a.cloudMid).lerp(_mixB.set(b.cloudMid), t);
    v.cloudShade.set(a.cloudShade).lerp(_mixB.set(b.cloudShade), t);
    v.rainAmount = lerp(a.rainAmount, b.rainAmount);
    v.wetRoad = lerp(a.wetRoad, b.wetRoad);
    v.headlightIntensity = lerp(a.headlightIntensity, b.headlightIntensity);
    return v;
  }

  /**
   * Advance the world clock and weather. `autoActive` is true only during active gameplay:
   * when false (menu / paused) the automatic 5-minute countdown does not move, but the
   * independent day/night clock and any in-flight blend still progress with dt.
   */
  update(dt, focus = null, autoActive = true) {
    if (focus) {
      this.focusX = focus.x || 0;
      this.focusY = focus.y || 0;
      this.focusZ = focus.z || 0;
    }

    // ---- independent automatic day/night cycle ----
    this.time = (this.time + this.daySpeed * dt) % 24;
    if (this.time < 0) this.time += 24;
    const cyc = cycleState(this.time);
    this.cycle = cyc;
    const day = cyc.day;
    const night = cyc.night;
    const dusk = cyc.dusk;
    const moon = cyc.moon;
    this.dayAmount = day;
    this.nightAmount = night;
    this.duskAmount = dusk;
    this.moonAmount = moon;
    this.isNight = !cyc.isDay; // the sun is below the horizon

    // ---- automatic weather timer (active gameplay only) ----
    if (autoActive) {
      const changes = this.clock.tick(dt);
      if (changes > 0) {
        const next = this.clock.state;
        if (next !== this.currentState) this._beginBlend(next);
        this.autoVersion += changes;
      }
    }

    // ---- blend progress (12 s, smoothstep-eased) ----
    if (this.blend < 1) {
      this.blend = Math.min(1, this.blend + dt / WEATHER_TRANSITION_SECONDS);
    }

    const v = this._currentValues();

    // Sun path + key light: the sun travels across the sky by day; as it sinks below the
    // horizon the key light morphs continuously into a high moon on the opposite side.
    if (this.environment && this.environment.setSunAngle) {
      this.environment.setSunAngle(cyc.elevation, cyc.azimuth);
      if (this.environment.setKeyLight) {
        this.environment.setKeyLight(cyc.elevation, cyc.azimuth, MOON_ELEVATION, cyc.azimuth + 180, moon);
      }
    }

    // fog: thicker after dark, warmed at the horizon around sunrise/sunset. Kept thin
    // enough in rain that the road and the view ahead stay readable.
    if (this.scene.fog) {
      this.scene.fog.density = v.fogDensity * (1 + night * 1.5);
      this.scene.fog.color.set(v.fogColor).multiplyScalar(0.20 + 0.80 * day);
      if (dusk > 0.001) {
        _fogDusk.copy(FOG_DUSK).multiplyScalar(0.22 + 0.78 * day);
        this.scene.fog.color.lerp(_fogDusk, dusk * 0.45);
      }
    }

    // direct light = warm sun by day + cold fill from below the horizon, blending smoothly
    // into moonlight (dimmed by overcast / rain / cloud) after sunset
    const sunInt = v.sunIntensity * (0.035 + 0.965 * day);
    const moonInt = 0.26 * moon * (0.42 + 0.58 * c01(v.sunIntensity / 1.75));
    this.sun.intensity = sunInt * (1 - moon * 0.55) + moonInt;
    _sunCol.copy(v.sunColor).lerp(SUN_LOW, dusk * 0.78);
    this.sun.color.copy(_sunCol).lerp(MOONLIGHT, moon * 0.88);

    // hemisphere ambient: bright sky bounce by day, dim blue night fill (ground bounce darkens too)
    this.hemi.intensity = v.hemiIntensity * (0.30 + 0.70 * day);
    this.hemi.color.set(v.hemiSky).lerp(MOONLIGHT, moon * 0.72);
    if (this._hemiGroundDay) this.hemi.groundColor.copy(this._hemiGroundDay).lerp(MOON_GROUND, moon * 0.9);

    // cool rim fill opposite the key light: keeps shaded faces readable, fades after dark
    if (this.environment && this.environment.rim) {
      this.environment.rim.intensity = 0.26 * (0.18 + 0.82 * day) * (1 - v.skyOvercast * 0.3);
    }

    // blended weather outputs
    this.wetRoad = v.wetRoad;
    this.rainAmount = v.rainAmount;
    this.overcast = v.skyOvercast;
    this.cloudCover = v.cloudCover;
    this.currentCloudColor = v.cloudLight;
    this.currentCloudMid = v.cloudMid;
    this.currentCloudShade = v.cloudShade;
    this.currentSunColor = v.sunColor;
    this.currentHeadlightIntensity = v.headlightIntensity;
    this._updateRain(dt, v.rainAmount);
  }

  /** 0..1 rain-soaked road for physics grip, audio and wet asphalt shading. */
  get wetness() { return this.wetRoad; }
  get isRainy() { return isRainWeather(this.currentState); }
  get isFoggy() { return false; }
  /** Seconds of active gameplay until the next automatic weather change. */
  get autoRemaining() { return this.clock.remaining; }

  /** Apply the active graphics preset; Low uses a thinner rain field, mobile also throttles CPU rain. */
  setQuality(profile) {
    const d = profile && Number.isFinite(profile.rainDensity) ? profile.rainDensity : 1;
    this.rainDensity = Math.max(0.2, Math.min(1, d));
    this.mobile = !!(profile && profile.mobile);
    this._rainAccum = 0;
  }

  /** Clock speed in game hours per real second (default 24 h / 10 min = 0.04). */
  setDaySpeed(hoursPerSec) { this.daySpeed = hoursPerSec; }

  /** Jump the clock to a given hour (0..24, wraps). Handy for photo mode and tests. */
  setTime(hours) { this.time = ((hours % 24) + 24) % 24; }

  dispose() {
    if (this.rainParticles) {
      this.scene.remove(this.rainParticles);
      this.rainParticles.geometry.dispose();
      this.rainParticles.material.dispose();
      this.rainParticles = null;
    }
  }
}
