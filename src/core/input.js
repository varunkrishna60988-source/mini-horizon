// Keyboard + on-screen touch input with smoothed analogue-style steering for
// beginner-friendly driving. Keyboard controls behave exactly as before; touch buttons
// simply set virtual "held" flags on the same actions, so the car physics never needs to
// know where an input came from.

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

const TOUCH_ACTIONS = ['throttle', 'brake', 'left', 'right', 'handbrake', 'horn', 'refuel'];

const PREVENT = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space']);

export class Input {
  constructor(target = window) {
    this.down = new Set();
    this.queue = new Set();
    this.touch = Object.fromEntries(TOUCH_ACTIONS.map((name) => [name, false]));
    this.steer = 0; // smoothed -1..1 (+ = left)
    this.thr = 0; // smoothed throttle pedal 0..1
    this.brk = 0; // smoothed brake pedal 0..1
    this.enabled = false; // only true while actually driving
    this._touchSteer = false; // touch steering uses snappier easing than the keyboard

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

  _keyHeld(name) {
    return HELD[name].some((c) => this.down.has(c));
  }

  _held(name) {
    return this._keyHeld(name) || this.touch[name] === true;
  }

  /**
   * Virtual touch button state. Pressing sets the action, releasing clears it at once;
   * releasing throttle or brake also drops the pedal value immediately (no coast-down),
   * while steering still eases back to centre through the usual smoothing.
   */
  setTouch(name, active) {
    if (!(name in this.touch)) return;
    const on = !!active;
    if (this.touch[name] === on) return;
    this.touch[name] = on;
    if (name === 'left' || name === 'right') this._touchSteer = true;
    if (!on) {
      if (name === 'throttle' && !this._keyHeld('throttle')) this.thr = 0;
      if (name === 'brake' && !this._keyHeld('brake')) this.brk = 0;
    }
  }

  /** Queue a one-shot action from a touch button (pause, camera, weather, tow...). */
  trigger(name) {
    if (this.enabled && name in PRESSED) this.queue.add(name);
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
    // Keyboard steering keeps its original progressive rates. Touch steering snaps in and
    // re-centres noticeably faster so the on-screen wheel feels immediate under a thumb.
    const touchSteer = this._touchSteer && !this._keyHeld('left') && !this._keyHeld('right');
    let rate;
    if (touchSteer) rate = target === 0 ? 10 : Math.sign(target) !== Math.sign(this.steer) && this.steer !== 0 ? 12 : 7.5;
    else rate = target === 0 ? 7 : Math.sign(target) !== Math.sign(this.steer) && this.steer !== 0 ? 10 : 4.5;
    this.steer += (target - this.steer) * Math.min(1, rate * dt);
    if (Math.abs(this.steer) < 0.001) {
      this.steer = 0;
      if (!this.touch.left && !this.touch.right) this._touchSteer = false;
    }
    // pedals ease in and out instead of snapping, which makes the car feel progressive;
    // a touch pedal ramps up noticeably quicker so buttons feel responsive under a thumb.
    const touchThrottle = this.touch.throttle && !this._keyHeld('throttle');
    const touchBrake = this.touch.brake && !this._keyHeld('brake');
    const wantT = this.enabled && this._held('throttle') ? 1 : 0;
    const wantB = this.enabled && this._held('brake') ? 1 : 0;
    const attackT = touchThrottle ? 12 : 3.2;
    const attackB = touchBrake ? 9 : 6;
    this.thr += (wantT - this.thr) * Math.min(1, (wantT > this.thr ? attackT : 7) * dt);
    this.brk += (wantB - this.brk) * Math.min(1, (wantB > this.brk ? attackB : 10) * dt);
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
    for (const name of TOUCH_ACTIONS) this.touch[name] = false;
    this.steer = 0;
    this.thr = 0;
    this.brk = 0;
    this._touchSteer = false;
  }
}
