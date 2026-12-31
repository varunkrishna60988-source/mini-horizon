// Signal timing for the city's mid-block pedestrian crossings. Pure maths, no
// Three.js or DOM, so the cycle can be unit-tested and shared by the signal
// lamps, the traffic AI and the tests.
//
// The street is a two-way single carriageway with no junctions: each crossing
// is controlled by two signal heads, one for traffic travelling forward along
// the route (+s, towards the lake) and one for oncoming traffic (-s, back
// towards the start line). The two directions alternate with an amber warning
// and a short all-red clearance between them.

export const SIGNAL_TIMING = {
  green: 10.0,
  amber: 2.5,
  allRed: 0.75,
};
SIGNAL_TIMING.half = SIGNAL_TIMING.green + SIGNAL_TIMING.amber + SIGNAL_TIMING.allRed;
SIGNAL_TIMING.cycle = SIGNAL_TIMING.half * 2;

/** Wrap any time into [0, cycle) for a signal with the given phase offset. */
export function signalPhase(t, offset = 0) {
  const c = SIGNAL_TIMING.cycle;
  return (((t + offset) % c) + c) % c;
}

/**
 * State of both approaches at time `t` (seconds) for a signal offset by `offset`
 * seconds. Returns { fwd, rev, phase, remaining } where fwd/rev are
 * 'green' | 'amber' | 'red' for the forward (+s) and reverse (-s) approaches.
 */
export function signalStateAt(t, offset = 0) {
  const { green, amber, half, cycle } = SIGNAL_TIMING;
  const p = signalPhase(t, offset);
  let fwd, rev, remaining;
  if (p < green) {
    fwd = 'green'; rev = 'red'; remaining = green - p;
  } else if (p < green + amber) {
    fwd = 'amber'; rev = 'red'; remaining = green + amber - p;
  } else if (p < half) {
    fwd = 'red'; rev = 'red'; remaining = half - p;
  } else if (p < half + green) {
    fwd = 'red'; rev = 'green'; remaining = half + green - p;
  } else if (p < half + green + amber) {
    fwd = 'red'; rev = 'amber'; remaining = half + green + amber - p;
  } else {
    fwd = 'red'; rev = 'red'; remaining = cycle - p;
  }
  return { fwd, rev, phase: p, remaining };
}

/**
 * Highest speed (m/s) a vehicle approaching on `approach` ('fwd' or 'rev') may
 * carry so it can still stop comfortably before a stop line `gap` metres ahead,
 * given the current signal state. `cruise` is the free-flow speed and `decel` the
 * comfortable braking deceleration (m/s^2). Green means no restriction; amber is
 * treated as stop unless the stop line is already too close to brake for it.
 */
export function signalSpeedLimit(state, approach, gap, cruise, decel = 3.2) {
  const aspect = state[approach];
  if (aspect === 'green') return cruise;
  if (!(gap > 0)) return cruise; // already past the stop line (or right on it)
  // amber: only stop when there is still comfortable room; otherwise clear the crossing
  if (aspect === 'amber' && gap < (cruise * cruise) / (2 * decel) * 0.65) return cruise;
  const allowed = Math.sqrt(Math.max(0, 2 * decel * Math.max(0, gap - 0.4)));
  return Math.min(cruise, allowed);
}
