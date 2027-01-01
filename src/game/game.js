// The game controller: owns the renderer, the loop, game states and wires all systems.
// States: 'menu' (orbiting the car behind the main menu), 'playing', 'paused'.

import * as THREE from 'three';
import {
  TANK_CAPACITY,
  LOW_FUEL_WARNING,
  AUTOSAVE_SECONDS,
  FUEL_PRICE,
  DISTANCE_REWARD_STEP,
  DISTANCE_REWARD,
} from '../core/constants.js';
import { Input } from '../core/input.js';
import { GameAudio } from '../core/audio.js';
import { loadSettings, saveSettings, saveGame, loadGame, hasSave } from '../core/save.js';
import { buildWorld } from '../world/index.js';
import { createCarModel } from './carModel.js';
import { createWeatherFx } from './weatherFx.js';
import { nextWeather, weatherLabel } from './weatherCycle.js';
import { headlightLevel } from './headlights.js';
import { CameraRig } from './cameras.js';
import { createCar, stepCar } from './physics.js';
import {
  newGameState,
  startPosition,
  engineHasFuel,
  consumeFuel,
  pumpFuel,
  roadsideRescue,
  discoverLocation,
  awardDistanceMilestones,
} from './gamestate.js';
import { STATIONS, nearestStation, stationInRange, journeyProgress, roadRespawnPose, WORLD, ROUTE_LENGTH } from './terrain.js';
import { qualityProfile, detectDefaultTier, AutoQuality, validQuality, MOBILE_AUTO_TIER, MOBILE_GOVERNOR_OPTS } from '../core/graphics.js';
import { Hud } from '../ui/hud.js';
import { Minimap } from '../ui/minimap.js';
import { Menus } from '../ui/menus.js';
import { MobileShell, TouchControls } from '../ui/mobile.js';

export class Game {
  constructor() {
    this.canvas = document.getElementById('game-canvas');
    this.settings = loadSettings();
    this.mode = 'menu';
    this.state = newGameState();
    this.input = new Input();
    this.audio = new GameAudio();
    this.hud = new Hud();
    this.fade = document.getElementById('fade');
    // Mobile phones/tablets: automatic landscape gate (created before the slow world build so
    // the rotate prompt can appear immediately) and the on-screen touch controls (inert on desktop).
    this.mobileShell = new MobileShell(this);
    this.touchControls = new TouchControls(this);

    this._initRenderer();
    this._initQuality();
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(62, 1, 0.1, 10000);
    // Mobile builds lighter procedural textures and a smaller city sign atlas; desktop is unchanged.
    this.world = buildWorld(this.scene, this.renderer, { mobile: this._isMobile });
    this.minimap = new Minimap(document.getElementById('hud-minimap'));
    this.minimap.prebuild();
    this.carModel = createCarModel();
    this.scene.add(this.carModel.root);

    const sp = startPosition();
    this.car = createCar(sp.x, sp.z, sp.heading);
    this.rig = new CameraRig(this.camera, this.carModel);
    // the windscreen overlay is a child of the camera, so the camera must live
    // in the scene graph for it to be rendered
    this.scene.add(this.camera);
    this.weatherFx = createWeatherFx(this.camera, { mobile: this._isMobile });
    this.view = { ...this.car }; // render-time copy of the car, interpolated between physics steps
    this.prev = { x: this.car.x, y: this.car.y, z: this.car.z, heading: this.car.heading };
    this.world.prime(this.car.x, this.car.z, 96);

    this.menus = new Menus(document.getElementById('menu-layer'), () => this.settings, {
      onStart: () => this.startJourney(false),
      onContinue: () => this.startJourney(true),
      onResume: () => this.resume(),
      onSave: () => this.save(true),
      onQuitToMenu: () => this.quitToMenu(),
      onSettingsChange: (s) => this.applySettings(s),
      getQualityInfo: () => this.qualityInfo(),
      onUiClick: () => {
        this.audio.init();
        this.audio.click();
      },
    });

    // runtime bookkeeping
    this.autosaveTimer = 0;
    this.lap = 1;
    this._lastRoadS = null; // set from the first physics step; detects crossing the start line
    this.pumping = false;
    this.pumpedThisVisit = 0;
    this.costThisVisit = 0;
    this.stationState = null; // last pump 'reason' so we only announce once
    this.lowFuelAnnounced = false;
    this.emptyAnnounced = false;
    this.hornPrev = false;
    this._rewardFlash = 0; // seconds of wallet flash left after a discovery reward
    this.last = performance.now();
    this.accumulator = 0;
    // Reusable per-step containers (avoid allocating at the 120 Hz physics rate)
    this._control = { throttle: 0, brake: 0, steer: 0, handbrake: false };
    this._simEnv = { colliders: null, engineOn: true, wetness: 0 };
    this._nearStation = { station: null, distance: 0 };
    this._lastW = 0; this._lastH = 0; this._lastPR = 0;

    window.addEventListener('resize', () => this._resize());
    window.addEventListener('orientationchange', () => {
      // Some mobile browsers report the old viewport size during the event: re-measure now
      // and once more after the rotation animation settles.
      this._resize();
      setTimeout(() => this._resize(), 150);
    });
    if (window.visualViewport) window.visualViewport.addEventListener('resize', () => this._resize());
    if (window.screen && window.screen.orientation && window.screen.orientation.addEventListener) {
      window.screen.orientation.addEventListener('change', () => this._resize());
    }
    // Touch hygiene during gameplay: no page scrolling / pull-to-refresh / pinch-zoom / long-press
    // menus. Menu panels stay scrollable because this only blocks while actually driving.
    document.addEventListener('touchmove', (e) => {
      if (this.mode === 'playing') e.preventDefault();
    }, { passive: false });
    document.addEventListener('gesturestart', (e) => e.preventDefault());
    document.addEventListener('gesturechange', (e) => e.preventDefault());
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.mode === 'playing') this.pause();
    });
    window.addEventListener('beforeunload', () => {
      if (this.mode !== 'menu') this.save(false);
    });
    // a first click anywhere unlocks audio on browsers with strict autoplay rules
    window.addEventListener('pointerdown', () => this.audio.init(), { once: true });

    this._resize();
    this.applySettings(this.settings, false);
    this.audio.setVolume(this.settings.masterVolume);
    this.audio.setMuted(this.settings.muted);

    this._placeMenuScene();
    this.menus.showMain();
    // Compile the scene's shaders once while the loading screen is still up so the first
    // frames of play (and the first appearance of AI traffic) never stall compiling.
    this._warmShaders();
    document.getElementById('loading')?.remove();

    requestAnimationFrame((t) => this._frame(t));
  }

  // ------------------------------------------------------------- set-up
  _initRenderer() {
    // Performance-first pipeline: the scene is drawn straight to the canvas. There is no
    // post-processing chain, no MSAA render target, no shadow map pass and no HDR environment
    // map, so a preset switch never has to rebuild the pipeline or recompile shaders.
    const r = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: false,
      stencil: false,
      powerPreference: 'high-performance',
    });
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.0;
    r.shadowMap.enabled = false;
    this.renderer = r;
  }

  _warmShaders() {
    try {
      this._resize();
      if (this.camera) this.camera.updateMatrixWorld(true);
      this.renderer.compile(this.scene, this.camera);
    } catch { /* compile is an optimisation only */ }
  }

  _detectAutoTier() {
    let gpu = '';
    try {
      const gl = this.renderer.getContext();
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      gpu = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    } catch { /* default guess */ }
    return detectDefaultTier({
      gpu,
      cores: (typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 4,
      memory: (typeof navigator !== 'undefined' && navigator.deviceMemory) || 4,
    });
  }

  _initQuality() {
    this._perf = { fps: 0 };
    this._isMobile = !!(this.mobileShell && this.mobileShell.isMobile);
    this.settings.quality = validQuality(this.settings.quality);
    this._auto = this.settings.quality === 'auto';
    // Phones/tablets start on the clear, 60 FPS-focused mobile Medium preset; desktops keep
    // their existing conservative auto detection and pixel-ratio caps untouched.
    this.autoTier = this._auto ? (this._isMobile ? MOBILE_AUTO_TIER : this._detectAutoTier()) : null;
    // Mobile keeps a higher resolution floor (0.75x of the ~2x preset still renders above
    // 1x CSS pixels) and reacts faster; desktop keeps its original governor settings.
    this._governor = this._auto ? new AutoQuality(this.autoTier, this._isMobile ? MOBILE_GOVERNOR_OPTS : { minScale: 0.55 }) : null;
    this._profile = qualityProfile(
      this._auto ? 'auto' : this.settings.quality,
      this.autoTier || (this._isMobile ? MOBILE_AUTO_TIER : 'medium'),
      { mobile: this._isMobile },
    );
    this._lastQualitySetting = this.settings.quality;
  }

  /** Logical game surface size (landscape on phones even when the viewport is portrait). */
  _stageSize() {
    const s = this.mobileShell && this.mobileShell.stageSize
      ? this.mobileShell.stageSize()
      : { width: window.innerWidth, height: window.innerHeight };
    return { width: Math.max(1, s.width || 0), height: Math.max(1, s.height || 0) };
  }

  _effectivePixelRatio() {
    const p = this._profile;
    const cap = p ? p.pixelRatio : 1;
    const { width: w, height: h } = this._stageSize();
    const budget = p && p.maxPixels ? Math.sqrt(p.maxPixels / (w * h)) : cap;
    const dpr = Math.min((typeof window !== 'undefined' && window.devicePixelRatio) || 1, cap, budget);
    const scale = this._governor ? this._governor.scale : 1;
    // Mobile presets may render up to 3x device pixels for a crisp high-DPI picture;
    // desktop keeps its original 2x ceiling. Mobile also never drops below 1x CSS pixels
    // (no blurry sub-native rendering); desktop keeps its original 0.45 floor.
    const maxDpr = this._isMobile ? 3 : 2;
    const minDpr = this._isMobile ? 1 : 0.45;
    return Math.max(minDpr, Math.min(maxDpr, dpr * scale));
  }

  _setProfile(profile) {
    this._profile = profile;
    this.autoTier = this._governor ? this._governor.tier : null;
    if (this.world) this.world.setQuality(profile);
    this._resize();
  }

  _resize() {
    if (!this.renderer) return;
    const { width: w, height: h } = this._stageSize();
    const pr = this._effectivePixelRatio();
    // Several browser events can fire for one rotation/resize (window, visualViewport,
    // orientation, fullscreen): only touch the renderer when the target surface really changed,
    // otherwise each call reallocates the WebGL drawing buffer and stalls a frame.
    if (w === this._lastW && h === this._lastH && Math.abs(pr - this._lastPR) < 1e-6) return;
    this._lastW = w; this._lastH = h; this._lastPR = pr;
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h, false);
    if (this.camera) {
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
    }
  }

  /** Snapshot of the active graphics state (shown in the settings menu). */
  qualityInfo() {
    const p = this._profile;
    return {
      setting: this.settings.quality,
      tier: p ? p.tier : 'medium',
      label: p ? p.label : 'Medium',
      auto: this.settings.quality === 'auto',
      scale: this._governor ? this._governor.scale : 1,
      pixelRatio: this._effectivePixelRatio(),
      fps: Math.round(this._perf.fps || 0),
    };
  }

  applySettings(next, persist = true) {
    this.settings = { ...this.settings, ...next };
    this.settings.quality = validQuality(this.settings.quality);
    this.audio.setVolume(this.settings.masterVolume);
    this.audio.setMuted(this.settings.muted);
    const q = this.settings.quality;
    const settingChanged = q !== this._lastQualitySetting;
    this._lastQualitySetting = q;
    this._auto = q === 'auto';
    if (this._auto) {
      if (!this._governor) {
        // Switching from a manual preset: phones return to their Medium default, desktop keeps
        // starting the governor from the tier that was already in use.
        const startTier = this._isMobile
          ? MOBILE_AUTO_TIER
          : (this._profile ? this._profile.tier : this._detectAutoTier());
        this._governor = new AutoQuality(
          startTier,
          this._isMobile ? MOBILE_GOVERNOR_OPTS : { minScale: 0.55 },
        );
        this.autoTier = startTier;
      }
      if (settingChanged) this._governor.resetWindow(0.35);
    } else {
      this._governor = null;
      this.autoTier = null;
    }
    this._setProfile(qualityProfile(
      q,
      this.autoTier || (this._isMobile ? MOBILE_AUTO_TIER : (this._profile ? this._profile.tier : 'medium')),
      { mobile: this._isMobile },
    ));
    if (persist) saveSettings(this.settings);
  }

  /** Auto mode: follow the governor's decision (cheap resize for resolution, rebuild for tier). */
  _onAutoChange(change) {
    if (!this._governor) return;
    if (change.tier !== this._profile.tier) {
      this._setProfile(qualityProfile('auto', change.tier, { mobile: this._isMobile }));
    } else {
      this._resize();
    }
  }

  _placeMenuScene() {
    const sp = startPosition();
    Object.assign(this.car, createCar(sp.x, sp.z, sp.heading));
    this.carModel.setFirstPerson(false);
    this.weatherFx.setFirstPerson(false);
    this.prev = { x: this.car.x, y: this.car.y, z: this.car.z, heading: this.car.heading };
    this._syncView(1);
    this.carModel.update(this.view, 0);
    this.rig.setMode('orbit', true);
  }

  // ------------------------------------------------------------- flow
  _fadeThen(fn) {
    this.fade.classList.add('on');
    setTimeout(() => {
      fn();
      requestAnimationFrame(() => this.fade.classList.remove('on'));
    }, 450);
  }

  startJourney(continueSave) {
    // Runs inside the Play button click: the one reliable user gesture for browsers that
    // require a tap before allowing fullscreen / landscape lock.
    this.mobileShell?.onPlayGesture();
    this.audio.init();
    this.audio.confirm();
    const saved = continueSave ? loadGame() : null;
    this._fadeThen(() => {
      this.menus.hide();
      if (saved) {
        this.state = saved.state;
        this.car = createCar(saved.pos.x, saved.pos.z, saved.pos.heading);
      } else {
        this.state = newGameState();
        const sp = startPosition();
        this.car = createCar(sp.x, sp.z, sp.heading);
      }
      this.car.odometer = 0;
      const cam = this.state.cameraMode || this.settings.defaultCamera;
      this._setCamera(cam, true);
      this.state.cameraMode = cam;
      this.autosaveTimer = 0;
      this._lastRoadS = null;
      this.pumping = false;
      this.stationState = null;
      this._rewardFlash = 0;
      this.lowFuelAnnounced = this.state.fuel <= LOW_FUEL_WARNING;
      this.emptyAnnounced = !engineHasFuel(this.state);
      this.prev = { x: this.car.x, y: this.car.y, z: this.car.z, heading: this.car.heading };
      // Only the closest chunks are built synchronously (hidden by the fade); the rest stream
      // in a couple of milliseconds per frame instead of blocking a long loading pause.
      this.world.prime(this.car.x, this.car.z, 96);
      this._mapAccum = 1;
      this._clearPumpDisplays();
      this.input.reset();
      this.input.enabled = true;
      // Every journey begins under clear skies with a full 5-minute automatic weather countdown.
      this.world.weather.resetAuto(true);
      this.mode = 'playing';
      this.hud.show();
      this.touchControls?.setDriving(true);
      this.audio.startEngine();
      this.hud.toast(saved ? 'Welcome back. Drive safe.' : 'Your journey begins. Enjoy the road.', 3800);
      if (!saved) this.save(false); // create the first save so Continue is available
    });
  }

  pause() {
    if (this.mode !== 'playing') return;
    this.mode = 'paused';
    this.touchControls?.setDriving(false);
    this.input.enabled = false;
    this.input.reset();
    this.audio.silenceAll();
    this.save(false);
    this.menus.showPause(this._pauseInfo());
  }

  resume() {
    if (this.mode !== 'paused') return;
    this.mobileShell?.onPlayGesture();
    this.menus.hide();
    this.input.reset();
    this.input.enabled = true;
    this.mode = 'playing';
    this.touchControls?.setDriving(true);
    this.last = performance.now();
  }

  quitToMenu() {
    this.save(false);
    this._fadeThen(() => {
      this.touchControls?.setDriving(false);
      this.hud.hide();
      this.input.enabled = false;
      this.mode = 'menu';
      this.audio.silenceAll();
      this._placeMenuScene();
      this.menus.showMain();
    });
  }

  _pauseInfo() {
    const s = this.state;
    const stepKm = DISTANCE_REWARD_STEP / 1000;
    const nextKm = (Math.floor(s.odometer / DISTANCE_REWARD_STEP) + 1) * stepKm;
    return {
      wallet: s.wallet,
      fuel: s.fuel,
      odometer: s.odometer,
      spent: s.spent,
      progress: journeyProgress(this.car.roadS || 0),
      playTime: s.playTime,
      nextRewardKm: nextKm,
      distanceReward: DISTANCE_REWARD,
    };
  }

  save(announce) {
    const ok = saveGame(this.state, this.car);
    if (announce && ok && this.mode === 'playing') this.hud.toast('Journey saved');
    return ok;
  }

  /**
   * Headlight level 0..1: automatically on at night / in bad weather, off in clear daylight.
   * The day/night 0..1 night factor is a smooth ramp through dusk and dawn, so the lights
   * fade in and out with the transition instead of snapping on or off.
   */
  _headlightLevel() {
    const w = this.world.weather;
    if (!w) return 0;
    // weather system already folds storm / rain into currentHeadlightIntensity
    const base = w.currentHeadlightIntensity || 0;
    const night = w.nightAmount !== undefined ? w.nightAmount : w.isNight ? 1 : 0;
    return headlightLevel(base, night);
  }

  /** Current 0..1 night factor for rear running lights (same smooth ramp as the headlights). */
  _nightLevel() {
    const w = this.world.weather;
    if (!w) return 0;
    return w.nightAmount !== undefined ? w.nightAmount : w.isNight ? 1 : 0;
  }

  /**
   * The player can never be stranded: if the car has fallen out of the world, or
   * is wedged somewhere off-road and still trying to drive, it is placed back on
   * the nearest piece of tarmac.
   */
  _checkRecovery(dt) {
    const car = this.car;
    const outOfWorld = car.y < -150
      || car.x < WORLD.xMin - 4 || car.x > WORLD.xMax + 4
      || car.z < WORLD.zEnd - 4 || car.z > WORLD.zStart + 4;
    if (outOfWorld) {
      this._respawn('Recovered: back on the road');
      return;
    }
    if (!car.onRoad && car.speed < 0.6 && this.input.thr > 0.2) {
      this.stuckTimer = (this.stuckTimer || 0) + dt;
      if (this.stuckTimer > 6) {
        this.stuckTimer = 0;
        this._respawn('Stuck off-road: towed back to the tarmac');
      }
    } else {
      this.stuckTimer = 0;
    }
  }

  _respawn(message) {
    const pose = roadRespawnPose(this.car.x, this.car.z);
    Object.assign(this.car, createCar(pose.x, pose.z, pose.heading));
    this.prev.x = pose.x;
    this.prev.y = this.car.y;
    this.prev.z = pose.z;
    this.prev.heading = pose.heading;
    this._syncView(1);
    // put the chase camera straight behind the car's new heading (no swing-through)
    this.rig.snap();
    this._lastRoadS = null;
    this.hud.toast(message, 2600);
    this.audio.chime();
  }

  _setCamera(mode, snap = false) {
    this.state.cameraMode = mode;
    this.carModel.setFirstPerson(mode === 'first');
    this.weatherFx.setFirstPerson(mode === 'first');
    this.rig.setMode(mode, snap);
  }

  // ------------------------------------------------------------ main loop
  _frame(now) {
    requestAnimationFrame((t) => this._frame(t));
    let dt = (now - this.last) / 1000;
    this.last = now;
    const rawDt = dt;
    if (!(dt > 0) || dt > 0.25) dt = 1 / 60; // tab switches, first frame

    // ---- frame-time monitor + automatic quality governor ----
    if (rawDt > 0 && rawDt < 0.25) {
      const inst = 1 / rawDt;
      this._perf.fps = this._perf.fps ? this._perf.fps * 0.9 + inst * 0.1 : inst;
      if (this._governor && this.mode !== 'paused' && !document.hidden) {
        const change = this._governor.sample(rawDt);
        if (change) this._onAutoChange(change);
      }
    }

    if (this.mode === 'playing') {
      // fixed 1/120 s physics steps keep driving identical on slow and fast machines
      this.accumulator += dt;
      let steps = 0;
      while (this.accumulator >= 1 / 120 && steps < 12) {
        this._simulate(1 / 120);
        this.accumulator -= 1 / 120;
        steps++;
      }
      if (steps === 12) this.accumulator = 0;
      this._syncView(this.accumulator * 120);
      this._playingFrame(dt);
    } else if (this.mode === 'menu') {
      this.input.clearQueue();
      this._syncView(1);
      this.carModel.update(this.view, dt, this._headlightLevel(), this._nightLevel());
      this.rig.update(dt, this.view);
      this.world.environment.update(dt, this.car);
      this.world.updateWeather(dt, this.car, false); // menu: automatic weather timer stays frozen
      this.world.update(this.camera, this._profile.vegBuildMs, dt, this.car);
    } else {
      // paused: Esc / P resumes (or backs out of a sub-menu to the pause screen)
      if (this.input.wasPressed('pause')) {
        if (this.menus.current === 'pause') this.resume();
        else this.menus.showPause(this._pauseInfo());
      }
      // freeze the world but keep the camera still
      this.world.environment.update(dt * 0.2, this.car);
      this.world.updateWeather(dt * 0.2, this.car, false); // paused: weather countdown is frozen
    }
    // windscreen rain + wipers (first person only; no-ops otherwise)
    if (this.weatherFx) this.weatherFx.update(dt, this.world.weather.rainAmount || 0);

    // One direct draw to the canvas: no HDR target, no post-processing passes.
    this.renderer.render(this.scene, this.camera);
  }

  _simulate(dt) {
    const s = this.state;
    const inp = this.input;
    inp.update(dt);
    const hasFuel = engineHasFuel(s);
    const refuelling = this.pumping;
    const c0 = this.car;
    this.prev.x = c0.x; this.prev.y = c0.y; this.prev.z = c0.z; this.prev.heading = c0.heading;

    const control = this._control;
    control.throttle = refuelling ? 0 : inp.throttle;
    control.brake = refuelling ? 0 : inp.brake; // handbrake holds the car; braking at rest would select reverse
    control.steer = refuelling ? 0 : inp.steer;
    control.handbrake = refuelling ? true : inp.handbrake;
    const env = this._simEnv;
    env.colliders = this.world.colliders;
    env.engineOn = hasFuel;
    env.wetness = this.world.weather ? this.world.weather.wetness : 0;
    stepCar(this.car, control, dt, env);

    const dry = consumeFuel(s, this.car.stepDistance, control.throttle, dt, hasFuel);
    s.odometer += this.car.stepDistance;
    s.playTime += dt;
    if (dry) this.emptyAnnounced = false; // announce below
  }

  _playingFrame(dt) {
    const s = this.state;
    const car = this.car;
    const inp = this.input;
    const mobile = !!(this.mobileShell && this.mobileShell.isMobile);

    // ---- one-key actions ----
    if (inp.wasPressed('pause')) {
      this.pause();
      return;
    }
    if (inp.wasPressed('toggleCamera')) {
      this._setCamera(this.rig.mode === 'first' ? 'third' : 'first');
      this.audio.click();
    }
    if (inp.wasPressed('cycleWeather')) {
      // V skips ahead through the same 4-condition cycle; the 5-minute automatic countdown
      // restarts from the chosen condition.
      const next = nextWeather(this.world.weather.currentState);
      this.world.setWeather(next, false, true);
      this.hud.toast(`Weather: ${weatherLabel(next)}`, 2000);
      this.audio.click();
    }
    if (inp.wasPressed('rescue')) {
      if (roadsideRescue(s)) {
        this.hud.toast(`Roadside tow arrived: ${s.fuel} L of emergency fuel`);
        this.audio.chime();
        this.emptyAnnounced = false;
        this.lowFuelAnnounced = true;
      }
    }

    // never let the player stay stuck or stranded outside the world
    this._checkRecovery(dt);

    // ---- location discovery: the first visit to each region pays ₹1,000 ----
    const found = discoverLocation(s, car.x, car.z);
    if (found) {
      this._rewardFlash = 1.2;
      this.hud.toast(`New Location Discovered! +₹${found.reward.toLocaleString('en-IN')}`, 4500, found.name);
      this.audio.chime();
      this.save(false); // persist the reward and the discovered region straight away
    }

    // ---- distance rewards: every completed kilometre pays ₹250 (once per milestone) ----
    const distReward = awardDistanceMilestones(s);
    if (distReward) {
      this._rewardFlash = 1.2;
      const rupees = distReward.reward.toLocaleString('en-IN');
      const km = Number.isInteger(distReward.km) ? distReward.km : distReward.km.toFixed(1);
      const msg = distReward.count > 1
        ? `${distReward.count} distance milestones passed! +₹${rupees}`
        : `Distance milestone · ${km} km · +₹${rupees}`;
      this.hud.toast(msg, 4200, 'Distance reward');
      this.audio.chime();
      this.save(false); // persist the milestone and wallet straight away
    }

    // ---- refuelling ----
    const station = stationInRange(car.x, car.z);
    const stopped = car.speed < 1.2;
    let prompt = '';
    if (station && car.speed >= 1.2 && !this.pumping) {
      prompt = `<b>${station.name}</b> · slow down to refuel`;
    }
    if (station && stopped) {
      if (s.fuel >= TANK_CAPACITY - 0.0001) {
        prompt = 'Tank is full';
      } else if (s.wallet < 0.5) {
        prompt = 'Wallet empty - no fuel can be bought';
      } else if (inp.refuel) {
        const r = pumpFuel(s, dt);
        if (r.litres > 0) {
          if (!this.pumping) {
            this.pumping = true;
            this.pumpedThisVisit = 0;
            this.costThisVisit = 0;
          }
          this.pumpedThisVisit += r.litres;
          this.costThisVisit += r.cost;
          this.audio.setPump(true);
        }
        prompt = `Refuelling · ${this.pumpedThisVisit.toFixed(1)} L · ₹${Math.round(this.costThisVisit)}`;
        if (r.reason === 'full') this._finishPump('Tank full');
        else if (r.reason === 'broke') this._finishPump('Out of money');
      } else {
        if (this.pumping) this._finishPump(null);
        prompt = mobile
          ? `Hold <b>REFUEL</b> to refuel · ₹${FUEL_PRICE} per litre`
          : `Hold <b>E</b> to refuel · ₹${FUEL_PRICE} per litre`;
      }
    }
    if (this.pumping && (!station || !inp.refuel)) this._finishPump(null);

    if (!engineHasFuel(s) && !this.pumping) {
      if (station && s.wallet >= 0.5) prompt = mobile ? 'Out of fuel · hold <b>REFUEL</b> to refuel' : 'Out of fuel · hold <b>E</b> to refuel';
      else prompt = mobile ? 'Out of fuel · tap <b>TOW</b> for a roadside tow' : 'Out of fuel · press <b>R</b> for a roadside tow';
    }

    // Mobile-only contextual buttons: REFUEL (hold) at a pump, TOW (tap) when empty.
    this.touchControls?.updateContext({
      refuel: !!(station && stopped && s.fuel < TANK_CAPACITY - 0.0001 && s.wallet >= 0.5),
      rescue: !engineHasFuel(s),
    });

    // ---- fuel warnings ----
    if (s.fuel <= LOW_FUEL_WARNING && s.fuel > 0.0001 && !this.lowFuelAnnounced) {
      this.lowFuelAnnounced = true;
      this.hud.toast('Fuel is low. Find a petrol station.');
      this.audio.warning();
    } else if (s.fuel > LOW_FUEL_WARNING + 2) {
      this.lowFuelAnnounced = false;
    }
    if (!engineHasFuel(s) && !this.emptyAnnounced) {
      this.emptyAnnounced = true;
      this.hud.toast(mobile
        ? 'Out of fuel! Coast to a station, or tap TOW for a tow.'
        : 'Out of fuel! Coast to a station, or press R for a tow.', 5000);
      this.audio.warning();
    } else if (engineHasFuel(s)) {
      this.emptyAnnounced = false;
    }

    // ---- audio ----
    if (car.impact > 2.5) this.audio.bump(car.impact);
    if (inp.horn !== this.hornPrev) {
      this.hornPrev = inp.horn;
      this.audio.setHorn(inp.horn);
    }
    this.audio.update(car, inp.throttle, true, engineHasFuel(s));
    this.audio.setRain(this.world.weather.rainAmount || 0);

    // ---- visuals ----
    const v = this.view;
    this.carModel.update(v, dt, this._headlightLevel(), this._nightLevel());
    this.rig.update(dt, v);
    this.world.environment.update(dt, v);
    const weatherBefore = this.world.weather.autoVersion;
    this.world.updateWeather(dt, v, true); // active gameplay: advances the 5-minute weather clock
    if (this.world.weather.autoVersion !== weatherBefore) {
      this.hud.toast(`Weather: ${weatherLabel(this.world.weather.targetState)}`, 2600);
    }
    this.world.update(this.camera, this._profile.vegBuildMs, dt, v);
    // The circular minimap is a 2D canvas layer: 20 Hz is plenty smooth on desktop (15 Hz on
    // phones) and leaves the browser compositor free while recording.
    this._mapAccum = (this._mapAccum || 0) + dt;
    if (this._mapAccum >= (mobile ? 0.066 : 0.05)) {
      this._mapAccum = 0;
      this.minimap.update(v);
    }
    if (this.pumping && station) {
      this.world.stations.setLive(station.id, { litres: this.pumpedThisVisit, amount: this.costThisVisit, x: car.x, z: car.z });
    }

    // ---- endless loop: crossing the start/finish line begins another lap ----
    const roadS = car.roadS || 0;
    if (this._lastRoadS === null) {
      this._lastRoadS = roadS;
    } else {
      if (this._lastRoadS > ROUTE_LENGTH * 0.75 && roadS < ROUTE_LENGTH * 0.25) {
        this.lap += 1;
        this.hud.toast(`Lap ${this.lap} · the road goes on`, 3000);
        this.audio.chime();
      }
      this._lastRoadS = roadS;
    }

    // ---- autosave ----
    this.autosaveTimer += dt;
    if (this.autosaveTimer >= AUTOSAVE_SECONDS) {
      this.autosaveTimer = 0;
      this.save(false);
    }

    // ---- HUD ----
    const near = nearestStation(car.x, car.z, this._nearStation);
    let stationText;
    if (near.distance < 14 && station) stationText = near.station.name;
    else stationText = `Nearest fuel · ${near.station.name} · ${Math.round(near.distance)} m`;
    if (this._rewardFlash > 0) this._rewardFlash = Math.max(0, this._rewardFlash - dt);
    this.hud.update({
      stationText,
      stationNear: !!station,
      wallet: s.wallet,
      flashWallet: this.pumping || this._rewardFlash > 0,
      fuel: s.fuel,
      units: this.settings.units,
      speedMs: car.speed,
      gear: car.reversing || car.forwardSpeed < -0.5 ? 'R' : car.speed < 0.5 ? 'N' : 'D',
      prompt,
    });
  }

  _syncView(alpha) {
    // physics runs at a fixed rate; draw the car between the last two steps so motion stays smooth
    const a = Math.max(0, Math.min(1, alpha));
    const c = this.car, p = this.prev, v = this.view;
    Object.assign(v, c);
    v.x = p.x + (c.x - p.x) * a;
    v.y = p.y + (c.y - p.y) * a;
    v.z = p.z + (c.z - p.z) * a;
    let dh = c.heading - p.heading;
    dh = Math.atan2(Math.sin(dh), Math.cos(dh));
    v.heading = p.heading + dh * a;
  }

  _clearPumpDisplays() {
    for (const st of STATIONS) this.world.stations.setLive(st.id, null);
  }

  _finishPump(reasonText) {
    if (!this.pumping) return;
    this.pumping = false;
    this._clearPumpDisplays();
    this.audio.setPump(false);
    this.audio.clunk();
    if (this.pumpedThisVisit > 0.05) {
      const msg = `${reasonText ? reasonText + ' · ' : ''}Bought ${this.pumpedThisVisit.toFixed(1)} L for ₹${Math.round(this.costThisVisit)}`;
      this.hud.toast(msg, 4200);
      this.save(false);
    }
    this.pumpedThisVisit = 0;
    this.costThisVisit = 0;
  }
}
