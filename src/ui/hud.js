import { TANK_CAPACITY, LOW_FUEL_WARNING } from '../core/constants.js';

const $ = (id) => document.getElementById(id);

/** Real-time heads-up display. Only touches the DOM when a value actually changes. */
export class Hud {
  constructor() {
    this.root = $('hud');
    this.els = {
      station: $('hud-station'),
      wallet: $('hud-wallet'),
      walletBox: document.querySelector('.hud-wallet'),
      fuelText: $('hud-fuel-text'),
      fuelBar: $('hud-fuel-bar'),
      fuelBox: document.querySelector('.hud-fuel'),
      speed: $('hud-speed'),
      unit: $('hud-speed-unit'),
      gear: $('hud-gear'),
      prompt: $('hud-prompt'),
      toast: $('hud-toast'),
    };
    this.cache = {};
    this.toastTimer = 0;
  }

  show() {
    this.root.classList.remove('hidden');
  }

  hide() {
    this.root.classList.add('hidden');
  }

  _set(key, node, value) {
    if (this.cache[key] !== value) {
      this.cache[key] = value;
      node.textContent = value;
    }
  }

  update(v) {
    const e = this.els;
    this._set('station', e.station, v.stationText);
    if (this.cache.stationNear !== v.stationNear) {
      this.cache.stationNear = v.stationNear;
      e.station.classList.toggle('near', v.stationNear);
    }

    // Locale formatting is relatively costly; only rebuild the string when the rupee value changes.
    const walletNum = Math.round(v.wallet);
    if (this.cache.walletNum !== walletNum) {
      this.cache.walletNum = walletNum;
      const wallet = '₹' + walletNum.toLocaleString('en-IN');
      if (this.cache.wallet !== undefined && v.flashWallet) {
        e.walletBox.classList.remove('flash');
        void e.walletBox.offsetWidth; // restart the animation
        e.walletBox.classList.add('flash');
      }
      this.cache.wallet = wallet;
      e.wallet.textContent = wallet;
    }

    this._set('fuelText', e.fuelText, `${v.fuel.toFixed(1)} / ${TANK_CAPACITY} L`);
    const pct = Math.max(0, Math.min(100, (v.fuel / TANK_CAPACITY) * 100)).toFixed(1) + '%';
    if (this.cache.fuelPct !== pct) {
      this.cache.fuelPct = pct;
      e.fuelBar.style.width = pct;
    }
    const low = v.fuel <= LOW_FUEL_WARNING && v.fuel > 0.0001;
    const empty = v.fuel <= 0.0001;
    if (this.cache.low !== low || this.cache.empty !== empty) {
      this.cache.low = low;
      this.cache.empty = empty;
      e.fuelBox.classList.toggle('low', low);
      e.fuelBox.classList.toggle('empty', empty);
    }

    const speed = v.units === 'mph' ? v.speedMs * 2.23694 : v.speedMs * 3.6;
    this._set('speed', e.speed, String(Math.round(speed)));
    this._set('unit', e.unit, v.units === 'mph' ? 'mph' : 'km/h');
    this._set('gear', e.gear, v.gear);

    // contextual prompt (refuel, empty tank...)
    const prompt = v.prompt || '';
    if (this.cache.prompt !== prompt) {
      this.cache.prompt = prompt;
      e.prompt.classList.toggle('hidden', !prompt);
      e.prompt.innerHTML = prompt; // only our own strings with <b> key names ever reach here
    }
  }

  /** Show a temporary message; an optional kicker (e.g. the region name) sits above it. */
  toast(message, ms = 3200, kicker = '') {
    const t = this.els.toast;
    t.textContent = '';
    t.classList.toggle('discover', !!kicker);
    if (kicker) {
      const k = document.createElement('span');
      k.className = 'toast-kicker';
      k.textContent = kicker;
      t.appendChild(k);
    }
    const m = document.createElement('span');
    m.textContent = message;
    t.appendChild(m);
    t.classList.remove('hidden');
    t.style.animation = 'none';
    void t.offsetWidth;
    t.style.animation = '';
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => t.classList.add('hidden'), ms);
  }
}
