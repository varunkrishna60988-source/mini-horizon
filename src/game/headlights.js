// Automatic headlight logic (pure maths, unit-tested in Node).
//
// The day/night clock already exposes a smooth `night` factor (0 by day, 1 at night, ramping
// through dusk and dawn). Headlights follow it - with a small weather contribution so rainy
// days keep the existing partial lights - and every visible light (emissive lenses, projector
// LEDs, road wash, rear tail lamps) is a continuous function of that factor: nothing snaps.

export const NIGHT_HEADLIGHT_BOOST = 0.9;

const clamp01 = (v) => (Number.isFinite(v) ? (v < 0 ? 0 : v > 1 ? 1 : v) : 0);
const smooth = (t) => t * t * (3 - 2 * t);

/** Master headlight level 0..1: weather base + night boost, capped at 1. */
export function headlightLevel(weatherBase = 0, nightAmount = 0) {
  return clamp01(clamp01(weatherBase) + clamp01(nightAmount) * NIGHT_HEADLIGHT_BOOST);
}

/**
 * Opacity of the additive road wash (0 = off). Eased so the beam fades in and out gently
 * during the dusk/dawn transition and disappears completely in clear daylight.
 */
export function headlightBeamOpacity(level = 0) {
  const l = clamp01(level);
  return Math.pow(smooth(l), 1.25) * 0.6;
}

/** Emissive intensity of the headlamp lens material. */
export function headlampEmissive(level = 0) {
  return clamp01(level) * 2.2;
}

/** RGB multipliers for the projector / daytime-running-light material (dim by day, bright at night). */
export function projectorLedColor(level = 0) {
  const l = clamp01(level);
  return [0.95 + l * 1.25, 0.97 + l * 1.3, 1.0 + l * 1.35];
}

/**
 * Rear taillight emissive intensities. They stay lit day and night, get brighter as night
 * falls (smooth fade through dusk/dawn) and flare when braking.
 */
export function taillightLevels(nightAmount = 0, braking = false) {
  const n = clamp01(nightAmount);
  return braking
    ? { lens: 1.8 + n * 0.7, bar: 2.1 + n * 0.8 }
    : { lens: 0.55 + n * 0.85, bar: 0.92 + n * 1.08 };
}
