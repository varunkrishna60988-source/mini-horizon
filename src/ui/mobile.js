// Mobile-only experience layer:
//   MobileShell  - detects phones/tablets, quietly asks for fullscreen + landscape orientation
//                  whenever the browser allows it, and lays the game out as a sideways
//                  landscape stage when the viewport is still portrait. No blocking popup:
//                  auto-rotation off, Instagram / WhatsApp in-app browsers and phones without
//                  fullscreen or orientation-lock APIs all keep playing in a full-screen
//                  landscape layout.
//   TouchControls - large on-screen steering / pedals + utility buttons, bound with Pointer
//                  Events so several fingers can hold different buttons at the same time.

import { detectMobile, readMobileEnv, mobileStage } from '../core/mobile.js';

export class MobileShell {
  constructor(game) {
    this.game = game;
    this.env = readMobileEnv();
    this.isMobile = detectMobile(this.env);
    this.active = this.isMobile;
    this.stage = { width: 0, height: 0, rotated: false };
    this._locked = false; // orientation lock is active
    this._locking = false; // an orientation lock request is in flight

    if (!this.isMobile) {
      document.body.classList.remove('is-mobile', 'ml-rot');
      document.documentElement.classList.remove('is-mobile', 'ml-rot');
      return;
    }
    document.body.classList.add('is-mobile');
    document.documentElement.classList.add('is-mobile');

    this._canFullscreen = !!(document.documentElement.requestFullscreen
      || document.documentElement.webkitRequestFullscreen
      || document.documentElement.mozRequestFullScreen
      || document.documentElement.msRequestFullscreen);
    this._canLock = !!((typeof screen !== 'undefined' && screen.orientation && typeof screen.orientation.lock === 'function')
      || (typeof screen !== 'undefined' && (screen.lockOrientation || screen.mozLockOrientation || screen.msLockOrientation)));

    this._onLayout = () => this._update();
    window.addEventListener('resize', this._onLayout);
    window.addEventListener('orientationchange', () => {
      // Some mobile browsers report the old viewport size during the event: re-measure now
      // and once more after the rotation animation settles.
      this._onLayout();
      setTimeout(this._onLayout, 150);
    });
    if (window.visualViewport) window.visualViewport.addEventListener('resize', this._onLayout);
    if (typeof screen !== 'undefined' && screen.orientation && screen.orientation.addEventListener) {
      screen.orientation.addEventListener('change', this._onLayout);
    }
    const onFullscreenChange = () => {
      if (this._isFullscreen()) this._lockLandscape();
      else this._locked = false; // leaving fullscreen releases the orientation lock
      this._update();
    };
    document.addEventListener('fullscreenchange', onFullscreenChange);
    document.addEventListener('webkitfullscreenchange', onFullscreenChange);

    this._update(true);
    // Browsers reject fullscreen requests made outside a user gesture (and log a warning),
    // so only attempt the automatic immersive request when an activation is already present.
    // Real taps on Play / Continue / Resume always retry through onPlayGesture().
    try {
      if (typeof navigator !== 'undefined' && navigator.userActivation && navigator.userActivation.isActive) {
        this.tryImmersive();
      }
    } catch { /* ignore */ }
  }

  _isFullscreen() {
    return !!(document.fullscreenElement || document.webkitFullscreenElement || document.mozFullScreenElement || document.msFullscreenElement);
  }

  /**
   * Called synchronously from the Play / Continue / Resume button click, so the browser sees
   * a real user gesture. Enters fullscreen (if not already) and locks landscape where supported.
   * Every unsupported / rejected path is swallowed; the layout fallback keeps working.
   */
  onPlayGesture() {
    this.tryImmersive();
  }

  tryImmersive() {
    if (!this.isMobile) return;
    try {
      // Programmatic calls (automation, timers) have no user activation: skip the fullscreen
      // request so the browser does not log a rejected-promise warning. A real tap still is
      // an activating gesture, so mobile fullscreen + landscape lock happen as before.
      const ua = typeof navigator !== 'undefined' ? navigator.userActivation : null;
      const canFullscreen = !ua || ua.isActive;
      if (canFullscreen && !this._isFullscreen()) {
        const root = document.documentElement;
        const req = root.requestFullscreen || root.webkitRequestFullscreen || root.mozRequestFullScreen || root.msRequestFullscreen;
        if (req) {
          let res = null;
          try { res = req.call(root); } catch { res = null; }
          if (res && typeof res.then === 'function') {
            res.then(() => {
              this._update();
              this._lockLandscape();
            }, () => {
              // Fullscreen rejected (e.g. in-app browser): try the orientation lock anyway,
              // then rely on the sideways landscape stage.
              this._lockLandscape();
            });
            return;
          }
        }
      }
      this._lockLandscape();
    } catch { /* never let immersive requests break the game */ }
  }

  _lockLandscape() {
    if (!this.isMobile || this._locking || this._locked) return;
    this._locking = true;
    const succeed = () => {
      this._locking = false;
      this._locked = true;
      this._update();
    };
    const fail = () => { this._locking = false; };
    try {
      const so = typeof screen !== 'undefined' ? screen.orientation : null;
      if (so && typeof so.lock === 'function') {
        const p = so.lock('landscape');
        if (p && typeof p.then === 'function') {
          p.then(succeed, fail); // rejection: the forced-landscape stage takes over
        } else {
          succeed();
        }
        return;
      }
      const legacy = typeof screen !== 'undefined'
        ? (screen.lockOrientation || screen.mozLockOrientation || screen.msLockOrientation)
        : null;
      if (typeof legacy === 'function' && legacy.call(screen, 'landscape') !== false) succeed();
      else fail();
    } catch { fail(); /* unsupported: the sideways stage is the fallback */ }
  }

  /**
   * Re-measure the viewport. On phones/tablets a portrait viewport becomes a sideways
   * landscape stage (`ml-rot`); a real landscape viewport (after rotating the phone or an
   * orientation lock) is used as-is. No overlay is ever shown.
   */
  _update(initial = false) {
    if (!this.isMobile) return;
    const w = window.innerWidth || document.documentElement.clientWidth || 0;
    const h = window.innerHeight || document.documentElement.clientHeight || 0;
    const stage = mobileStage({ isMobile: true, width: w, height: h });
    const changed = initial
      || stage.rotated !== this.stage.rotated
      || stage.width !== this.stage.width
      || stage.height !== this.stage.height;
    this.stage = stage;

    const root = document.documentElement;
    root.classList.toggle('ml-rot', stage.rotated);
    document.body.classList.toggle('ml-rot', stage.rotated);
    if (stage.rotated) {
      root.style.setProperty('--ml-sw', `${stage.width}px`);
      root.style.setProperty('--ml-sh', `${stage.height}px`);
    } else {
      root.style.removeProperty('--ml-sw');
      root.style.removeProperty('--ml-sh');
    }
    document.body.classList.remove('needs-rotate', 'portrait-mode');

    if (changed && this.game && this.game._resize) this.game._resize();
  }

  /** Logical game surface size (landscape on mobile, even when the viewport is portrait). */
  stageSize() {
    if (this.isMobile) {
      const s = this.stage;
      if (s.width > 0 && s.height > 0) return s;
      return mobileStage({
        isMobile: true,
        width: window.innerWidth || 0,
        height: window.innerHeight || 0,
      });
    }
    return { width: window.innerWidth || 0, height: window.innerHeight || 0, rotated: false };
  }
}

export class TouchControls {
  constructor(game) {
    this.game = game;
    this.input = game.input;
    this.root = document.getElementById('mobile-controls');
    this.refuelBtn = document.getElementById('mbtn-refuel');
    this.rescueBtn = document.getElementById('mbtn-rescue');
    this.active = !!(game.mobileShell && game.mobileShell.isMobile);
    this._driving = false;
    this._pointers = new Map();
    this._context = { refuel: false, rescue: false };
    if (!this.active || !this.root) return;

    this._onDown = (e) => {
      const btn = e.currentTarget;
      if (!this.input.enabled) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      const action = btn.dataset.touch || btn.dataset.hold || null;
      const tap = btn.dataset.tap || null;
      if (!action && !tap) return;
      if (e.cancelable) e.preventDefault(); // no focus ring, scroll, zoom or synthetic click
      e.stopPropagation();
      if (this._pointers.has(e.pointerId)) this._releasePointer(e.pointerId);
      this._pointers.set(e.pointerId, { action, tap, btn });
      try { btn.setPointerCapture(e.pointerId); } catch { /* best-effort */ }
      btn.classList.add('is-pressed');
      if (action) this.input.setTouch(action, true);
      if (tap) this.input.trigger(tap);
    };
    this._onUp = (e) => this._releasePointer(e.pointerId);
    this._onContext = (e) => e.preventDefault();

    this._buttons = Array.from(this.root.querySelectorAll('[data-touch],[data-hold],[data-tap]'));
    for (const btn of this._buttons) {
      btn.addEventListener('pointerdown', this._onDown);
      btn.addEventListener('pointerup', this._onUp);
      btn.addEventListener('pointercancel', this._onUp);
      btn.addEventListener('lostpointercapture', this._onUp);
      btn.addEventListener('contextmenu', this._onContext);
    }
    // Safety net: a finger that slides off a button or loses capture still releases its input.
    this._winUp = (e) => this._releasePointer(e.pointerId);
    window.addEventListener('pointerup', this._winUp, true);
    window.addEventListener('pointercancel', this._winUp, true);
    window.addEventListener('blur', () => this.releaseAll());
    this.root.setAttribute('aria-hidden', 'true');
  }

  _releasePointer(pointerId) {
    const rec = this._pointers.get(pointerId);
    if (!rec) return;
    this._pointers.delete(pointerId);
    if (rec.action) {
      let stillHeld = false;
      for (const other of this._pointers.values()) {
        if (other.action === rec.action) { stillHeld = true; break; }
      }
      if (!stillHeld) this.input.setTouch(rec.action, false);
    }
    let btnHeld = false;
    for (const other of this._pointers.values()) {
      if (other.btn === rec.btn) { btnHeld = true; break; }
    }
    if (!btnHeld) rec.btn.classList.remove('is-pressed');
  }

  _releaseForButton(btn) {
    for (const [id, rec] of Array.from(this._pointers.entries())) {
      if (rec.btn === btn) this._releasePointer(id);
    }
  }

  /** Show / hide the driving controls with the playing state (also drops stuck touches). */
  setDriving(on) {
    if (!this.active || !this.root) return;
    const next = !!on;
    if (this._driving === next) return;
    this._driving = next;
    this.root.classList.toggle('active', next);
    this.root.setAttribute('aria-hidden', next ? 'false' : 'true');
    if (!next) this.releaseAll();
  }

  /** Contextual buttons: hold REFUEL at a pump, tap TOW when out of fuel. */
  updateContext({ refuel = false, rescue = false } = {}) {
    if (!this.active) return;
    const r = !!refuel;
    const t = !!rescue;
    if (r === this._context.refuel && t === this._context.rescue) return;
    this._context.refuel = r;
    this._context.rescue = t;
    if (this.refuelBtn) {
      this.refuelBtn.classList.toggle('hidden', !r);
      if (!r) this._releaseForButton(this.refuelBtn);
    }
    if (this.rescueBtn) {
      this.rescueBtn.classList.toggle('hidden', !t);
      if (!t) this._releaseForButton(this.rescueBtn);
    }
  }

  releaseAll() {
    if (!this._pointers) return;
    for (const rec of this._pointers.values()) {
      if (rec.action) this.input.setTouch(rec.action, false);
      rec.btn.classList.remove('is-pressed');
    }
    this._pointers.clear();
  }
}
