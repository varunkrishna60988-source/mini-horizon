// Shared tuning values and the colour palette for MINI HORIZON.

export const PALETTE = {
  background: '#F4F1EA',
  road: '#55585C',
  primaryGreen: '#91A88B',
  mountainGreen: '#A9BDA0',
  desertBeige: '#D8B98A',
  skyBlue: '#BFD7E5',
  white: '#FFFFFF',
  darkText: '#292D32',
  orange: '#E8A45B',
};

// ---- Economy & fuel -------------------------------------------------------
export const TANK_CAPACITY = 50; // litres
export const START_FUEL = 30; // litres
export const START_WALLET = 1000; // rupees
export const FUEL_PRICE = 100; // rupees per litre
export const REFUEL_RATE = 4; // litres per second while the pump runs
export const LOW_FUEL_WARNING = 8; // litres
export const EMERGENCY_FUEL = 5; // litres given by the roadside tow
export const DISCOVERY_REWARD = 1000; // rupees for the first visit to each region
export const DISTANCE_REWARD_STEP = 1000; // metres between distance milestones (every 1 km)
export const DISTANCE_REWARD = 250; // rupees paid for every distance milestone reached

// Fuel burn: litres per metre = BASE * (IDLE_FACTOR + THROTTLE_FACTOR * throttle)
// Driving and idle burn are 30% of the original rates (70% slower).
export const FUEL_PER_METRE = 0.0027;
export const FUEL_IDLE_FACTOR = 0.6;
export const FUEL_THROTTLE_FACTOR = 0.8;
export const FUEL_IDLE_PER_SECOND = 0.0006; // litres/s with engine running at rest

// ---- Storage keys ---------------------------------------------------------
export const SAVE_KEY = 'miniHorizon.save.v2';
export const SETTINGS_KEY = 'miniHorizon.settings.v1';
export const SAVE_VERSION = 2;
export const AUTOSAVE_SECONDS = 15;

export const DEFAULT_SETTINGS = {
  masterVolume: 0.7,
  muted: false,
  units: 'kmh', // 'kmh' | 'mph'
  defaultCamera: 'third', // 'third' | 'first'
  quality: 'auto', // 'auto' | 'low' | 'medium' | 'high' | 'ultra'
};
