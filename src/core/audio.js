// Procedural sound effects with the Web Audio API (no audio files needed).
// Engine, tyre skid, brakes, horn, refuelling pump and a few UI blips.

export class GameAudio {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.volume = 0.7;
    this.muted = false;
    this.engineOn = false;
    this._pumpOn = false;
    this._hornOn = false;
  }

  /** Must be called from a user gesture (click / key) to satisfy autoplay policies. */
  init() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.connect(ctx.destination);
    this._applyVolume();

    // ---- engine: two detuned saws + a sub, low-passed ----
    this.engineGain = ctx.createGain();
    this.engineGain.gain.value = 0;
    this.engineFilter = ctx.createBiquadFilter();
    this.engineFilter.type = 'lowpass';
    this.engineFilter.frequency.value = 500;
    this.engineFilter.Q.value = 1.2;
    this.osc1 = ctx.createOscillator();
    this.osc1.type = 'sawtooth';
    this.osc2 = ctx.createOscillator();
    this.osc2.type = 'sawtooth';
    this.osc3 = ctx.createOscillator();
    this.osc3.type = 'triangle';
    const g1 = ctx.createGain();
    g1.gain.value = 0.5;
    const g2 = ctx.createGain();
    g2.gain.value = 0.35;
    const g3 = ctx.createGain();
    g3.gain.value = 0.6;
    this.osc1.connect(g1).connect(this.engineFilter);
    this.osc2.connect(g2).connect(this.engineFilter);
    this.osc3.connect(g3).connect(this.engineFilter);
    this.engineFilter.connect(this.engineGain).connect(this.master);
    this.osc1.start();
    this.osc2.start();
    this.osc3.start();

    // shared noise buffer for skid / wind / pump / bumps
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    this.noiseBuffer = buf;
    const noise = () => {
      const s = ctx.createBufferSource();
      s.buffer = buf;
      s.loop = true;
      s.start(0, Math.random());
      return s;
    };

    // ---- tyre skid: band-passed noise ----
    this.skidGain = ctx.createGain();
    this.skidGain.gain.value = 0;
    this.skidFilter = ctx.createBiquadFilter();
    this.skidFilter.type = 'bandpass';
    this.skidFilter.frequency.value = 1700;
    this.skidFilter.Q.value = 3.5;
    noise().connect(this.skidFilter).connect(this.skidGain).connect(this.master);

    // ---- wind / road rumble ----
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;
    const windFilter = ctx.createBiquadFilter();
    windFilter.type = 'lowpass';
    windFilter.frequency.value = 600;
    noise().connect(windFilter).connect(this.windGain).connect(this.master);

    // ---- rain on the roof and glass: band-limited hiss ----
    this.rainGain = ctx.createGain();
    this.rainGain.gain.value = 0;
    const rainHP = ctx.createBiquadFilter();
    rainHP.type = 'highpass';
    rainHP.frequency.value = 900;
    const rainLP = ctx.createBiquadFilter();
    rainLP.type = 'lowpass';
    rainLP.frequency.value = 7500;
    noise().connect(rainHP).connect(rainLP).connect(this.rainGain).connect(this.master);

    // ---- refuelling pump: low hum + soft hiss ----
    this.pumpGain = ctx.createGain();
    this.pumpGain.gain.value = 0;
    const pumpFilter = ctx.createBiquadFilter();
    pumpFilter.type = 'bandpass';
    pumpFilter.frequency.value = 900;
    pumpFilter.Q.value = 0.8;
    noise().connect(pumpFilter).connect(this.pumpGain).connect(this.master);
    this.pumpOsc = ctx.createOscillator();
    this.pumpOsc.type = 'triangle';
    this.pumpOsc.frequency.value = 95;
    const pumpOscGain = ctx.createGain();
    pumpOscGain.gain.value = 0.5;
    this.pumpOsc.connect(pumpOscGain).connect(this.pumpGain);
    this.pumpOsc.start();

    // ---- horn: two square oscillators a third apart ----
    this.hornGain = ctx.createGain();
    this.hornGain.gain.value = 0;
    const hornFilter = ctx.createBiquadFilter();
    hornFilter.type = 'lowpass';
    hornFilter.frequency.value = 1500;
    for (const f of [392, 494]) {
      const o = ctx.createOscillator();
      o.type = 'square';
      o.frequency.value = f;
      const g = ctx.createGain();
      g.gain.value = 0.5;
      o.connect(g).connect(hornFilter);
      o.start();
    }
    hornFilter.connect(this.hornGain).connect(this.master);
  }

  _applyVolume() {
    if (!this.master) return;
    this.master.gain.setTargetAtTime(this.muted ? 0 : this.volume, this.ctx.currentTime, 0.03);
  }

  setVolume(v) {
    this.volume = Math.min(1, Math.max(0, v));
    this._applyVolume();
  }

  setMuted(m) {
    this.muted = m;
    this._applyVolume();
  }

  _ramp(param, value, t = 0.06) {
    param.setTargetAtTime(value, this.ctx.currentTime, t);
  }

  /** Per-frame update from the driving state. */
  update(car, throttle, active, running = true) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const on = active && running;
    const speed = car.speed;
    // fake a 5-speed gearbox so the pitch rises and falls like a real engine
    const gearTop = [7, 13, 19, 26, 36];
    let gear = 0;
    while (gear < 4 && speed > gearTop[gear]) gear++;
    const lo = gear === 0 ? 0 : gearTop[gear - 1];
    const gearT = Math.min(1, (speed - lo) / (gearTop[gear] - lo));
    const rpm = 0.12 + gearT * 0.55 + throttle * 0.25 + (gear === 0 ? 0 : 0.05);
    const base = 42 + rpm * 150;
    this.osc1.frequency.setTargetAtTime(base, t, 0.05);
    this.osc2.frequency.setTargetAtTime(base * 1.008, t, 0.05);
    this.osc3.frequency.setTargetAtTime(base * 0.5, t, 0.05);
    this.engineFilter.frequency.setTargetAtTime(260 + rpm * 900 + throttle * 500, t, 0.08);
    this._ramp(this.engineGain.gain, on ? 0.14 + throttle * 0.1 + rpm * 0.05 : 0, 0.1);

    const skidding = on && car.skid > 0.25 && car.speed > 3;
    this._ramp(this.skidGain.gain, skidding ? Math.min(0.22, car.skid * 0.28) : 0, 0.05);
    this.skidFilter.frequency.setTargetAtTime(1300 + car.skid * 900, t, 0.1);

    const roadNoise = car.onRoad ? 0.04 : 0.09;
    this._ramp(this.windGain.gain, active ? Math.min(0.16, (speed / 34) * 0.14 + (speed > 1 ? roadNoise * (speed / 34) : 0)) : 0, 0.1);

    this._ramp(this.hornGain.gain, this._hornOn && active ? 0.12 : 0, 0.015);
    this._ramp(this.pumpGain.gain, this._pumpOn && active ? 0.11 : 0, 0.08);
  }

  setHorn(on) {
    this._hornOn = on;
  }

  /** Rain ambience level 0..1, driven by the weather system each frame. */
  setRain(amount) {
    if (!this.ctx || !this.rainGain) return;
    const a = amount < 0 ? 0 : amount > 1 ? 1 : amount;
    this._ramp(this.rainGain.gain, a * a * 0.34, 0.5);
  }

  setPump(on) {
    this._pumpOn = on;
  }

  silenceAll() {
    this._hornOn = false;
    this._pumpOn = false;
    if (!this.ctx) return;
    for (const g of [this.engineGain, this.skidGain, this.windGain, this.pumpGain, this.hornGain, this.rainGain]) {
      this._ramp(g.gain, 0, 0.04);
    }
  }

  // ---- one-shots ----
  _tone(freq, dur, type = 'sine', vol = 0.15, when = 0, slideTo = null) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime + when;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  click() {
    this._tone(620, 0.07, 'triangle', 0.1);
  }

  confirm() {
    this._tone(520, 0.1, 'sine', 0.13);
    this._tone(780, 0.16, 'sine', 0.13, 0.08);
  }

  chime() {
    this._tone(660, 0.18, 'sine', 0.12);
    this._tone(880, 0.18, 'sine', 0.12, 0.1);
    this._tone(1320, 0.3, 'sine', 0.1, 0.2);
  }

  warning() {
    this._tone(440, 0.16, 'triangle', 0.14);
    this._tone(330, 0.24, 'triangle', 0.14, 0.18);
  }

  startEngine() {
    this._tone(70, 0.5, 'sawtooth', 0.08, 0, 130);
  }

  /** Short thump for collisions. strength ~ m/s of impact. */
  bump(strength) {
    if (!this.ctx) return;
    const v = Math.min(0.4, 0.06 + strength * 0.025);
    this._tone(120, 0.18, 'sine', v, 0, 45);
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 700;
    const g = ctx.createGain();
    const t = ctx.currentTime;
    g.gain.setValueAtTime(v, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
    src.connect(f).connect(g).connect(this.master);
    src.start(t);
    src.stop(t + 0.25);
  }

  /** Pump handle "clunk" when a refuel finishes. */
  clunk() {
    this._tone(180, 0.12, 'square', 0.08, 0, 90);
    this._tone(900, 0.06, 'triangle', 0.08, 0.05);
  }
}
