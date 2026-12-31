// Automatic weather schedule and transition timings.
// Pure data + maths (no DOM / Three.js) so the 5-minute clock can be unit-tested in Node.
//
// Active gameplay advances the clock by WEATHER_PERIOD_SECONDS before the target condition
// changes. The sequence alternates dry and wet conditions:
//
//   clear -> light rain -> cloudy -> heavy rain -> clear -> ...
//
// so rain starts at least every 10 minutes and a dry spell never lasts longer than one
// 5-minute period. Every change is blended separately by the weather system over
// WEATHER_TRANSITION_SECONDS (12 s, inside the 10-15 s window).

export const WEATHER_PERIOD_SECONDS = 300; // 5 minutes of active gameplay per condition
export const WEATHER_TRANSITION_SECONDS = 12; // smooth blend between conditions (10-15 s)
export const WEATHER_SEQUENCE = Object.freeze(['clear', 'lightRain', 'cloudy', 'heavyRain']);
export const WEATHER_LABELS = Object.freeze({
  clear: 'Clear',
  cloudy: 'Cloudy',
  lightRain: 'Light rain',
  heavyRain: 'Heavy rain',
});

// Older names from the manual five-state weather system still resolve sensibly.
const ALIASES = Object.freeze({
  rain: 'lightRain',
  thunderstorm: 'heavyRain',
  fog: 'cloudy',
});

export function resolveWeatherName(name) {
  const key = ALIASES[name] || name;
  return WEATHER_SEQUENCE.includes(key) ? key : null;
}

export function isRainWeather(name) {
  const key = resolveWeatherName(name);
  return key === 'lightRain' || key === 'heavyRain';
}

export function weatherLabel(name) {
  return WEATHER_LABELS[resolveWeatherName(name)] || WEATHER_LABELS.clear;
}

/** Condition at a given amount of elapsed active gameplay (seconds). */
export function weatherAtElapsed(elapsed) {
  const e = Number.isFinite(elapsed) && elapsed > 0 ? elapsed : 0;
  const n = WEATHER_SEQUENCE.length;
  return WEATHER_SEQUENCE[Math.floor(e / WEATHER_PERIOD_SECONDS) % n];
}

/** Next condition in the automatic cycle (also used by the manual V key). */
export function nextWeather(name) {
  const key = resolveWeatherName(name) || 'clear';
  const n = WEATHER_SEQUENCE.length;
  return WEATHER_SEQUENCE[(WEATHER_SEQUENCE.indexOf(key) + 1) % n];
}

/**
 * Longest continuous stretch (seconds) without any rain across the repeating cycle.
 * The alternating sequence keeps this at one 5-minute period: rain occurs at least once
 * every 5 minutes in the sense that no dry gap exceeds WEATHER_PERIOD_SECONDS.
 */
export function longestDryRunSeconds() {
  const n = WEATHER_SEQUENCE.length;
  let best = 0;
  let run = 0;
  for (let i = 0; i < n * 2; i++) {
    if (isRainWeather(WEATHER_SEQUENCE[i % n])) {
      run = 0;
    } else {
      run += WEATHER_PERIOD_SECONDS;
      if (run > best) best = run;
    }
  }
  return Math.min(best, n * WEATHER_PERIOD_SECONDS);
}

/**
 * The automatic weather timer for active gameplay. Calling `tick` is the only thing that
 * advances it, so a paused game (or the menu) simply does not tick and the countdown freezes
 * exactly where it was.
 */
export class WeatherClock {
  constructor({ index = 0, timer = 0 } = {}) {
    const n = WEATHER_SEQUENCE.length;
    this.index = ((Math.trunc(index) % n) + n) % n;
    this.timer = Math.max(0, Number.isFinite(timer) ? timer : 0);
    this.changed = false;
  }

  get state() { return WEATHER_SEQUENCE[this.index]; }
  get remaining() { return Math.max(0, WEATHER_PERIOD_SECONDS - this.timer); }

  /** Jump to a condition without moving the countdown unless `resetTimer` is set. */
  setState(name, resetTimer = false) {
    const key = resolveWeatherName(name);
    if (key) this.index = WEATHER_SEQUENCE.indexOf(key);
    if (resetTimer) this.timer = 0;
  }

  /**
   * Advance by `dt` seconds of active gameplay. Returns how many condition changes happened
   * (0 most frames, 1 at a 5-minute boundary). `this.changed` mirrors `changes > 0`.
   */
  tick(dt) {
    this.changed = false;
    if (!(dt > 0) || !Number.isFinite(dt)) return 0;
    this.timer += dt;
    let changes = 0;
    const n = WEATHER_SEQUENCE.length;
    // A guard keeps a pathological dt from spinning forever.
    while (this.timer >= WEATHER_PERIOD_SECONDS - 1e-9 && changes < 1000) {
      this.timer -= WEATHER_PERIOD_SECONDS;
      this.index = (this.index + 1) % n;
      changes++;
    }
    if (changes > 0) {
      this.changed = true;
      if (this.timer < 0) this.timer = 0;
    }
    return changes;
  }
}
