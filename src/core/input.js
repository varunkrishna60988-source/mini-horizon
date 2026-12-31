// Keyboard input with smoothed analogue-style steering for beginner-friendly driving.

const HELD = {
  throttle: ['KeyW', 'ArrowUp'],
  brake: ['KeyS', 'ArrowDown'],
  left: ['KeyA', 'ArrowLeft'],
  right: ['KeyD', 'ArrowRight'],
  handbrake: ['Space'],
  horn: ['KeyH'],
  refuel: ['KeyE'],
};

const PRESSED = {
  toggleCamera: ['KeyC'],
  pause: ['Escape', 'KeyP'],
  rescue: ['KeyR'],
  cycleWeather: ['KeyV'],
};

const PREVENT = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space']);

export class Input {
  constructor(target = window) {
    this.down = new Set();
    this.queue = new Set();
    this.steer = 0; // smoothed -1..1 (+ = left)
    this.thr = 0; // smoothed throttle pedal 0..1
    this.brk = 0; // smoothed brake pedal 0..1
    this.enabled = false; // only true while actually driving

    this._onDown = (e) => {
      if (e.target && ['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName) && e.code !== 'Escape') return;
      if (PREVENT.has(e.code) && this.enabled) e.preventDefault();
      if (!e.repeat) {
        for (const [name, codes] of Object.entries(PRESSED)) {
          if (codes.includes(e.code)) this.queue.add(name);
        }
      }
      this.down.add(e.code);
    };
    this._onUp = (e) => this.down.delete(e.code);
    this._onBlur = () => this.reset();

    target.addEventListener('keydown', this._onDown);
    target.addEventListener('keyup', this._onUp);
    window.addEventListener('blur', this._onBlur);
  }

  _held(name) {
    return HELD[name].some((c) => this.down.has(c));
  }

  get throttle() {
    return this.enabled ? this.thr : 0;
  }
  get brake() {
    return this.enabled ? this.brk : 0;
  }
  get handbrake() {
    return this.enabled && this._held('handbrake');
  }
  get horn() {
    return this.enabled && this._held('horn');
  }
  get refuel() {
    return this.enabled && this._held('refuel');
  }

  /** Call once per frame to ease the steering wheel. */
  update(dt) {
    const target = this.enabled ? (this._held('left') ? 1 : 0) - (this._held('right') ? 1 : 0) : 0;
    const rate = target === 0 ? 7 : Math.sign(target) !== Math.sign(this.steer) && this.steer !== 0 ? 10 : 4.5;
    this.steer += (target - this.steer) * Math.min(1, rate * dt);
    if (Math.abs(this.steer) < 0.001) this.steer = 0;
    // pedals ease in and out instead of snapping, which makes the car feel progressive
    const wantT = this.enabled && this._held('throttle') ? 1 : 0;
    const wantB = this.enabled && this._held('brake') ? 1 : 0;
    this.thr += (wantT - this.thr) * Math.min(1, (wantT > this.thr ? 3.2 : 7) * dt);
    this.brk += (wantB - this.brk) * Math.min(1, (wantB > this.brk ? 6 : 10) * dt);
    if (this.thr < 0.002) this.thr = 0;
    if (this.brk < 0.002) this.brk = 0;
  }

  /** True once per key press (edge-triggered, consumed on read). */
  wasPressed(name) {
    if (this.queue.has(name)) {
      this.queue.delete(name);
      return true;
    }
    return false;
  }

  clearQueue() {
    this.queue.clear();
  }

  reset() {
    this.down.clear();
    this.queue.clear();
    this.steer = 0;
    this.thr = 0;
    this.brk = 0;
  }
}
