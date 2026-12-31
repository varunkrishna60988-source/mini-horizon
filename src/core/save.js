// LocalStorage persistence for the journey and the player's settings.
// Every access is wrapped so private-mode / blocked storage never crashes the game.

import { SAVE_KEY, SETTINGS_KEY, DEFAULT_SETTINGS } from './constants.js';
import { QUALITY_SETTINGS } from './graphics.js';
import { makeSnapshot, parseSnapshot } from '../game/gamestate.js';

function storage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function hasSave() {
  return loadGame() !== null;
}

/** Returns { state, pos, savedAt } or null. */
export function loadGame() {
  const s = storage();
  if (!s) return null;
  try {
    const text = s.getItem(SAVE_KEY);
    if (!text) return null;
    return parseSnapshot(JSON.parse(text));
  } catch {
    return null;
  }
}

export function saveGame(state, car) {
  const s = storage();
  if (!s) return false;
  try {
    s.setItem(SAVE_KEY, JSON.stringify(makeSnapshot(state, car)));
    return true;
  } catch {
    return false;
  }
}

export function clearSave() {
  const s = storage();
  if (!s) return;
  try {
    s.removeItem(SAVE_KEY);
  } catch {
    /* ignore */
  }
}

export function loadSettings() {
  const s = storage();
  const out = { ...DEFAULT_SETTINGS };
  if (!s) return out;
  try {
    const raw = JSON.parse(s.getItem(SETTINGS_KEY) || '{}');
    if (typeof raw.masterVolume === 'number') out.masterVolume = Math.min(1, Math.max(0, raw.masterVolume));
    if (typeof raw.muted === 'boolean') out.muted = raw.muted;
    if (raw.units === 'kmh' || raw.units === 'mph') out.units = raw.units;
    if (raw.defaultCamera === 'first' || raw.defaultCamera === 'third') out.defaultCamera = raw.defaultCamera;
    if (QUALITY_SETTINGS.includes(raw.quality)) out.quality = raw.quality;
  } catch {
    /* fall back to defaults */
  }
  return out;
}

export function saveSettings(settings) {
  const s = storage();
  if (!s) return;
  try {
    s.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    /* ignore */
  }
}
