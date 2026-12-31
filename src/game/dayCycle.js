// Automatic day/night cycle shared by the sky, the sun and hemisphere lights, shadows,
// the HDRI environment, the city's neon/shop windows and the streetlights.
// Pure maths (no Three.js or DOM) so the 10-minute loop and its smooth sunrise/sunset
// ramps can be unit-tested.
//
//   day    = 5 minutes (sun on / above the horizon)
//   night  = 5 minutes (sun below the horizon)
//   cycle  = 10 minutes, starting at 06:00 sunrise (noon 12:00, sunset 18:00, midnight 00:00)
//
// All returned factors are continuous functions of the clock: nothing switches abruptly.

export const DAY_SECONDS = 300; // 5 minutes of daylight
export const NIGHT_SECONDS = 300; // 5 minutes of night
export const CYCLE_SECONDS = DAY_SECONDS + NIGHT_SECONDS; // full cycle: 10 minutes
export const HOURS_PER_SECOND = 24 / CYCLE_SECONDS; // 0.04 h/s -> 24 h every 10 min
export const SUNRISE_HOUR = 6;
export const SUNSET_HOUR = SUNRISE_HOUR + (DAY_SECONDS / CYCLE_SECONDS) * 24; // 18:00
export const PEAK_SUN_ELEVATION = 62; // degrees at noon
export const SUN_AZIMUTH_NOON = 112; // degrees, matches the old fixed afternoon azimuth
export const SUN_AZIMUTH_SWING = 68; // +/- degrees from sunrise to sunset
// Exponent > 1 makes the sun linger near the horizon, which stretches the golden hour
// (roughly 35 s after sunrise and before sunset) while daylight still lasts exactly 5 min.
export const SUN_CURVE = 1.45;

export const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);

/** Hermite ramp from 0 at `edge0` to 1 at `edge1` (works with edge0 > edge1 too). */
export function smooth01(edge0, edge1, x) {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/** Clock hours (0..24, any value) -> cycle phase in [0, 1); 0 = sunrise, 0.5 = sunset. */
export function clockToPhase(time) {
  const p = ((time - SUNRISE_HOUR) / 24) % 1;
  return p < 0 ? p + 1 : p;
}

/** Cycle phase -> clock hours in [0, 24). */
export function phaseToClock(phase) {
  const p = ((phase % 1) + 1) % 1;
  return (SUNRISE_HOUR + p * 24) % 24;
}

/** Sun elevation in degrees at a phase: positive by day (0..0.5), negative by night. */
export function sunElevationAtPhase(phase) {
  const s = Math.sin(phase * Math.PI * 2);
  return (s < 0 ? -1 : 1) * Math.pow(Math.abs(s), SUN_CURVE) * PEAK_SUN_ELEVATION;
}

/** Sun azimuth in degrees: rises on one side of the sky, crosses noon, sets on the other. */
export function sunAzimuthAtPhase(phase) {
  return SUN_AZIMUTH_NOON + SUN_AZIMUTH_SWING * Math.cos(phase * Math.PI * 2);
}

/**
 * Complete description of the sky at one instant.
 *   phase    0..1 cycle phase
 *   clock    hours 0..24
 *   elevation / azimuth  sun position in degrees
 *   day      0..1 daylight factor (sky, sun & ambient light, shadows, fog) - smooth ramp from -8 to +14 deg elevation
 *   night    0..1 artificial-light factor (streetlights, neon, headlights, bloom) - smooth ramp from +8 to -4 deg
 *   dusk     0..1 golden-hour accent around sunrise/sunset (clouds, horizon glow, warm sun) - peaks near +1 deg
 *   moon     0..1 how far the sun is below the horizon (cold moonlight replaces the sun colour)
 *   isDay    true while the sun is on/above the horizon (exactly 5 min of the 10 min cycle)
 */
export function cycleStateAtPhase(phase) {
  const p = ((phase % 1) + 1) % 1;
  const elevation = sunElevationAtPhase(p);
  const day = smooth01(-8, 14, elevation);
  const night = 1 - smooth01(-4, 8, elevation);
  const dusk = smooth01(-7, 1, elevation) * (1 - smooth01(1, 16, elevation));
  const moon = smooth01(2, -8, elevation);
  return {
    phase: p,
    clock: phaseToClock(p),
    elevation,
    azimuth: sunAzimuthAtPhase(p),
    day,
    night,
    dusk,
    moon,
    isDay: elevation >= 0,
  };
}

/** Same as cycleStateAtPhase for a clock time in hours (0..24, wraps automatically). */
export function cycleState(time) {
  return cycleStateAtPhase(clockToPhase(time));
}

/** Seconds into the current 10-minute cycle (0 at sunrise). */
export function cycleSecondAtPhase(phase) {
  return (((phase % 1) + 1) % 1) * CYCLE_SECONDS;
}

/** Seconds until the next occurrence of `targetPhase` (e.g. 0 for sunrise, 0.5 for sunset). */
export function secondsUntilPhase(phase, targetPhase) {
  const a = ((phase % 1) + 1) % 1;
  const b = ((targetPhase % 1) + 1) % 1;
  const d = b - a;
  return (d < 0 ? d + 1 : d) * CYCLE_SECONDS;
}
