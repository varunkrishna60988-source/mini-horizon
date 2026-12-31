// Game economy: fuel, wallet, refuelling, discovery rewards and (de)serialisation.
// Pure logic - no DOM or Three.js - so it can be unit-tested.

import {
  TANK_CAPACITY,
  START_FUEL,
  START_WALLET,
  FUEL_PRICE,
  REFUEL_RATE,
  EMERGENCY_FUEL,
  FUEL_PER_METRE,
  FUEL_IDLE_FACTOR,
  FUEL_THROTTLE_FACTOR,
  FUEL_IDLE_PER_SECOND,
  DISCOVERY_REWARD,
  DISTANCE_REWARD_STEP,
  DISTANCE_REWARD,
  SAVE_VERSION,
} from '../core/constants.js';
import { WORLD, startPose, clamp } from './terrain.js';

// ---- discoverable regions --------------------------------------------------
// The five landscapes the loop road runs through. They are bands of the world's
// north/south axis (the same zones that drive scenery), so both legs of the loop -
// the outbound drive and the straight return road - pass through the same set of
// locations. A location pays its reward the first time it is entered, and never again.
//   zMin is exclusive, zMax is inclusive:  zMin < z <= zMax
export const LOCATIONS = [
  { id: 'city', name: 'Harbor City', zMin: -1150, zMax: Infinity },
  { id: 'coastal', name: 'Lakeside Coast', zMin: -1500, zMax: -1150 },
  { id: 'forest', name: 'Pine Forest', zMin: -1800, zMax: -1500 },
  { id: 'mountain', name: 'Mountain Pass', zMin: -3250, zMax: -1800 },
  { id: 'desert', name: 'Sunset Desert', zMin: -Infinity, zMax: -3250 },
];

/** The region a world position (z) belongs to, or null when outside every region. */
export function locationAt(x, z) {
  for (const loc of LOCATIONS) {
    if (z > loc.zMin && z <= loc.zMax) return loc;
  }
  return null;
}

/**
 * First visit to the region at (x, z)? Adds ₹1,000 to the wallet, records the
 * location in state.discovered and returns { id, name, reward, wallet }.
 * Returns null when the region was already discovered (or the point is nowhere).
 */
export function discoverLocation(state, x, z) {
  const loc = locationAt(x, z);
  if (!loc) return null;
  if (!Array.isArray(state.discovered)) state.discovered = [];
  if (state.discovered.includes(loc.id)) return null;
  state.discovered.push(loc.id);
  state.wallet += DISCOVERY_REWARD;
  return { id: loc.id, name: loc.name, reward: DISCOVERY_REWARD, wallet: state.wallet };
}

/**
 * Distance milestones: every completed DISTANCE_REWARD_STEP metres pays
 * DISTANCE_REWARD rupees once. `state.distanceRewards` counts how many
 * milestones have already been paid, so reloading a save can never pay twice.
 * Returns null when no new milestone was reached, otherwise
 * { count, reward, wallet, milestone, km } (count > 1 if several were crossed
 * at once, e.g. after a very large teleport/resume).
 */
export function awardDistanceMilestones(state) {
  const odo = state && Number.isFinite(state.odometer) ? Math.max(0, state.odometer) : 0;
  const target = Math.floor(odo / DISTANCE_REWARD_STEP);
  const claimed = Math.max(0, Math.floor(Number.isFinite(state.distanceRewards) ? state.distanceRewards : 0));
  const count = target - claimed;
  if (count <= 0) {
    state.distanceRewards = target;
    return null;
  }
  state.distanceRewards = target;
  const reward = count * DISTANCE_REWARD;
  state.wallet += reward;
  return {
    count,
    reward,
    wallet: state.wallet,
    milestone: target,
    km: (target * DISTANCE_REWARD_STEP) / 1000,
  };
}

export function newGameState() {
  return {
    fuel: START_FUEL,
    wallet: START_WALLET,
    odometer: 0, // total metres driven across the whole journey
    spent: 0, // total rupees spent on fuel
    cameraMode: null, // filled from settings when a journey starts
    playTime: 0, // seconds
    discovered: [], // ids of regions already rewarded (see LOCATIONS)
    distanceRewards: 0, // number of distance milestones already paid
  };
}

export function startPosition() {
  return startPose();
}

export function engineHasFuel(state) {
  return state.fuel > 0;
}

/** Burn fuel for this frame. Returns true when the tank just ran dry. */
export function consumeFuel(state, distanceMoved, throttle, dt, engineRunning = true) {
  if (!engineRunning || state.fuel <= 0) return false;
  const perMetre = FUEL_PER_METRE * (FUEL_IDLE_FACTOR + FUEL_THROTTLE_FACTOR * clamp(throttle, 0, 1));
  const used = distanceMoved * perMetre + FUEL_IDLE_PER_SECOND * dt;
  const before = state.fuel;
  state.fuel = Math.max(0, state.fuel - used);
  if (state.fuel < 0.0001) state.fuel = 0; // snap crumbs so "empty" is exactly empty
  return before > 0 && state.fuel === 0;
}

/**
 * Pump fuel for `dt` seconds. Stops by itself when the tank is full or the
 * wallet can no longer cover the next litre fraction.
 * Returns { litres, cost, reason } where reason is 'pumping' | 'full' | 'broke'.
 */
export function pumpFuel(state, dt) {
  const room = TANK_CAPACITY - state.fuel;
  if (room <= 0.0001) return { litres: 0, cost: 0, reason: 'full' };
  const affordable = state.wallet / FUEL_PRICE;
  if (affordable <= 0.0001) return { litres: 0, cost: 0, reason: 'broke' };
  const litres = Math.min(REFUEL_RATE * dt, room, affordable);
  const cost = litres * FUEL_PRICE;
  state.fuel = Math.min(TANK_CAPACITY, state.fuel + litres);
  state.wallet = Math.max(0, state.wallet - cost);
  state.spent += cost;
  // snap away floating point crumbs so "full" and "broke" are reachable
  if (TANK_CAPACITY - state.fuel < 1e-6) state.fuel = TANK_CAPACITY;
  if (state.wallet < 1e-6) state.wallet = 0;
  let reason = 'pumping';
  if (state.fuel >= TANK_CAPACITY) reason = 'full';
  else if (state.wallet <= 0) reason = 'broke';
  return { litres, cost, reason };
}

/** Free emergency fuel when stranded with an empty tank. */
export function roadsideRescue(state) {
  if (state.fuel > 0.0001) return false;
  state.fuel = EMERGENCY_FUEL;
  return true;
}

// ---- persistence helpers ---------------------------------------------------
export function makeSnapshot(state, car) {
  return {
    version: SAVE_VERSION,
    savedAt: Date.now(),
    fuel: state.fuel,
    wallet: state.wallet,
    odometer: state.odometer,
    spent: state.spent,
    cameraMode: state.cameraMode,
    playTime: state.playTime,
    discovered: Array.isArray(state.discovered) ? [...state.discovered] : [],
    distanceRewards: Math.max(0, Math.floor(state.distanceRewards || 0)),
    car: { x: car.x, z: car.z, heading: car.heading },
  };
}

/** Validate + sanitise an untrusted snapshot. Returns null if unusable. */
export function parseSnapshot(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const num = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
  const car = raw.car || {};
  const odometer = Math.max(0, num(raw.odometer, 0));
  const completed = Math.floor(odometer / DISTANCE_REWARD_STEP);
  const state = {
    fuel: clamp(num(raw.fuel, START_FUEL), 0, TANK_CAPACITY),
    wallet: Math.max(0, num(raw.wallet, START_WALLET)),
    odometer,
    spent: Math.max(0, num(raw.spent, 0)),
    cameraMode: raw.cameraMode === 'first' || raw.cameraMode === 'third' ? raw.cameraMode : null,
    playTime: Math.max(0, num(raw.playTime, 0)),
    // keep only known region ids, once each, in a stable order
    discovered: Array.isArray(raw.discovered)
      ? LOCATIONS.map((l) => l.id).filter((id) => raw.discovered.includes(id))
      : [],
    // legacy saves (no field) start with no milestone debt: already-driven kilometres
    // are treated as claimed, so loading an old save never triggers a surprise payout.
    distanceRewards: raw.distanceRewards === undefined
      ? completed
      : clamp(Math.floor(num(raw.distanceRewards, 0)), 0, completed),
  };
  const pos = {
    x: clamp(num(car.x, startPosition().x), WORLD.xMin, WORLD.xMax),
    z: clamp(num(car.z, startPosition().z), WORLD.zEnd, WORLD.zStart),
    heading: num(car.heading, startPosition().heading),
  };
  return { state, pos, savedAt: num(raw.savedAt, 0) };
}
