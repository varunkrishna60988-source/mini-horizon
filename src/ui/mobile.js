// Mobile-only experience layer:
//   MobileShell  - detects phones/tablets, asks for fullscreen + landscape orientation when the
//                  browser allows it, and shows the "Rotate your phone to play" gate when the
//                  viewport is still portrait. Works with in-app browsers (Instagram, WhatsApp,
//                  Facebook...) where fullscreen / orientation lock are often unavailable.
//   TouchControls - on-screen steering / pedals + small utility buttons, bound with Pointer
//                  Events so several fingers can hold different buttons at the same time.

import { detectMobile, readMobileEnv, isLandscapeViewport, shouldShowRotateScreen } from '../core/mobile.js';

export class MobileShell {
  constructor(game) {
    this.game = game;
    this.env = readMobileEnv();
    this.isMobile = detectMobile(this.env);
    this.active = this.isMobile;
    this.dismissed = false; // "Play in portrait" chosen
    this.autoPaused = false; // overlay appeared mid-drive, remember to resume afterwards
    this._lastShow = false;
    this._gestureAttempts = 0;
    this._locked = false;
    this._locking = false;

    this.overlay = document.getElementById('rotate-screen');
    this.fsBtn = document.getElementById('rotate-fullscreen-btn');
    this.continueBtn = document.getElementById('rotate-continue-btn');

    if (!this.isMobile) {
      document.body.classList.remove('is-mobile');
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

    if (this.fsBtn) {
      if (!this._canFullscreen && !this._canLock) this.fsBtn.classList.add('hidden');
      else this.fsBtn.textContent = this._canFullscreen ? 'Enter fullscreen' : 'Lock landscape';
      this.fsBtn.addEventListener('click', (e) => {
        e.preventDefault();
        this.tryImmersive(true);
      });
    }
    if (this.continueBtn) {
      this.continueBtn.addEventListener('click', (e) => {
        e.preventDefault();
        this.dismissed = true;
        this._update();
      });
    }

    this._onLayout = () => this._update();
    window.addEventListener('resize', this._onLayout);
    window.addEventListener('orientationchange', this._onLayout);
    if (window.visualViewport) window.visualViewport.addEventListener('resize', this._onLayout);
    if (screen.orientation && screen.orientation.addEventListener) {
      screen.orientation.addEventListener('change', this._onLayout);
    }
    const onFullscreenChange = () => {
      if (this._isFullscreen()) this._lockLandscape();
      else this._locked = false; // leaving fullscreen releases the orientation lock
      this._update();
    };
    document.addEventListener('fullscreenchange', onFullscreenChange);
    document.addEventListener('webkitfullscreenchange', onFullscreenChange);

    // Fullscreen and orientation lock require a user gesture on most mobile browsers.
    // A trusted "click" is accepted as a user gesture everywhere (pointerdown is not on
    // several Android browsers), so the first real tap (usually "Start Journey") retries.
    // Taps inside the rotate gate are ignored: its own buttons handle fullscreen / portrait.
    this._onFirstGesture = (e) => {
      const t = e.target;
      if (t && typeof t.closest === 'function' && t.closest('#rotate-screen')) return;
      this.tryImmersive(false);
    };
    this._gestureEvents = ['click'];
    for (const ev of this._gestureEvents) {
      window.addEventListener(ev, this._onFirstGesture, { capture: true, passive: true });
    }

    this._update(true);
    // Best-effort attempt as soon as the game opens. Browsers that require a gesture reject
    // it silently; the gesture listeners above retry on the first tap.
    try { this.tryImmersive(false); } catch { /* ignore */ }
  }

  _isFullscreen() {
    return !!(document.fullscreenElement || document.webkitFullscreenElement || document.mozFullScreenElement || document.msFullscreenElement);
  }

  /** Remove the first-gesture retry listeners once immersive mode succeeded or gave up. */
  _removeGestureListeners() {
    if (!this._gestureEvents) return;
    for (const ev of this._gestureEvents) {
      window.removeEventListener(ev, this._onFirstGesture, { capture: true });
    }
    this._gestureEvents = null;
  }

  /**
   * Ask for fullscreen and a landscape orientation lock. Safe to call from a load or a tap:
   * every unsupported / rejected path is swallowed and the CSS fallback takes over.
   */
  tryImmersive(fromButton = false) {
    if (!this.isMobile) return;
    this._gestureAttempts++;
    try {
      if (!this._isFullscreen()) {
        const root = document.documentElement;
        const req = root.requestFullscreen || root.webkitRequestFullscreen || root.mozRequestFullScreen || root.msRequestFullscreen;
        if (req) {
          let res = null;
          try { res = req.call(root); } catch { res = null; }
          if (res && typeof res.then === 'function') {
            res.then(() => {
              this._lockLandscape();
              this._removeGestureListeners();
              this._update();
            }, () => { /* rejected (no gesture / blocked by in-app browser): fallback stays */ });
          } else {
            this._lockLandscape();
            this._removeGestureListeners();
            this._update();
          }
        } else {
          // No fullscreen API (e.g. iPhone Safari): orientation lock may still be present.
          this._lockLandscape();
        }
      } else {
        this._lockLandscape();
      }
    } catch { /* never let immersive requests break the game */ }
    if (fromButton) this._removeGestureListeners();
    else if (this._gestureAttempts >= 4) this._removeGestureListeners();
  }

  _lockLandscape() {
    if (!this.isMobile || this._locking || this._locked) return;
    this._locking = true;
    const succeed = () => {
      this._locking = false;
      this._locked = true;
      this.dismissed = false;
      this._removeGestureListeners();
      this._update();
    };
    const fail = () => { this._locking = false; };
    try {
      const so = typeof screen !== 'undefined' ? screen.orientation : null;
      if (so && typeof so.lock === 'function') {
        const p = so.lock('landscape');
        if (p && typeof p.then === 'function') {
          p.then(succeed, fail); // rejection: overlay / portrait fallback stays in charge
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
    } catch { fail(); /* unsupported: CSS rotate gate is the fallback */ }
  }

  _update(initial = false) {
    if (!this.isMobile) return;
    const w = window.innerWidth || document.documentElement.clientWidth || 0;
    const h = window.innerHeight || document.documentElement.clientHeight || 0;
    const landscape = isLandscapeViewport(w, h);
    const show = shouldShowRotateScreen({ isMobile: true, width: w, height: h, dismissed: this.dismissed });
    if (this.overlay) {
      this.overlay.classList.toggle('show', show);
      this.overlay.setAttribute('aria-hidden', show ? 'false' : 'true');
    }
    document.body.classList.toggle('needs-rotate', show);
    // "Play in portrait" fallback: controls stay usable in a tall viewport.
    document.body.classList.toggle('portrait-mode', !show && !landscape);

    const changed = show !== this._lastShow;
    if (changed || initial) {
      if (show) {
        // Rotating to portrait mid-drive parks the game until the player turns back.
        if (this.game.mode === 'playing') {
          this.autoPaused = true;
          this.game.pause();
        }
      } else if (this.autoPaused) {
        this.autoPaused = false;
        if (this.game.mode === 'paused') this.game.resume();
      }
      if (this.game.renderer) this.game._resize();
    }
    this._lastShow = show;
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
