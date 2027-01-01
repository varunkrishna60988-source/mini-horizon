// Menu screens: main menu, how to play, settings, pause. Plain DOM, no framework.

import { hasSave, loadGame } from '../core/save.js';

const el = (html) => {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
};

function fmtMoney(n) {
  return '₹' + Math.round(n).toLocaleString('en-IN');
}

function fmtTime(sec) {
  const m = Math.floor(sec / 60);
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`;
}

export class Menus {
  /**
   * handlers: { onStart, onContinue, onResume, onSave, onQuitToMenu,
   *             onSettingsChange(settings) }
   */
  constructor(root, getSettings, handlers) {
    this.root = root;
    this.getSettings = getSettings;
    this.h = handlers;
    this.current = null;
    this.returnTo = 'main';
  }

  hide() {
    this._stopQualityTimer();
    this.root.className = 'overlay';
    this.root.replaceChildren();
    this.current = null;
  }

  _stopQualityTimer() {
    if (this._qualityTimer) { clearInterval(this._qualityTimer); this._qualityTimer = null; }
  }

  _mount(node, cls) {
    this._stopQualityTimer();
    this.root.className = 'overlay show ' + cls;
    this.root.replaceChildren(node);
    const first = node.querySelector('.btn:not(:disabled), button');
    if (first) first.focus({ preventScroll: true });
  }

  _btn(label, onClick, { primary = false, small = '', disabled = false } = {}) {
    const b = el(`<button class="btn ${primary ? 'primary' : ''}"><span></span><small></small></button>`);
    b.firstElementChild.textContent = label;
    b.lastElementChild.textContent = small;
    b.disabled = disabled;
    b.addEventListener('click', () => {
      this.h.onUiClick?.();
      onClick();
    });
    return b;
  }

  // ------------------------------------------------------------------ main
  showMain() {
    this.current = 'main';
    const save = hasSave() ? loadGame() : null;
    const wrap = el(`
      <div class="title-block">
        <div class="title-sun"></div>
        <h1 class="title">Mini <b>Horizon</b></h1>
        <p class="subtitle">A peaceful journey awaits</p>
        <div class="menu"></div>
      </div>`);
    const menu = wrap.querySelector('.menu');
    const fresh = this._btn('Start Journey', () => {
      if (save && !confirmNew()) return;
      this.h.onStart();
    }, { primary: !save });
    const cont = this._btn('Continue Journey', () => this.h.onContinue(), {
      primary: !!save,
      disabled: !save,
      small: save ? `${fmtMoney(save.state.wallet)} · ${save.state.fuel.toFixed(0)} L` : 'no save yet',
    });
    menu.append(
      fresh,
      cont,
      this._btn('Settings', () => this.showSettings('main')),
      this._btn('How to Play', () => this.showHowTo('main'))
    );
    // Continue first when a save exists
    if (save) menu.prepend(cont);
    this._mount(wrap, 'main');
  }

  // --------------------------------------------------------------- how to
  showHowTo(from) {
    this.current = 'howto';
    const mobile = document.body.classList.contains('is-mobile');
    const controls = mobile
      ? `
        <p class="tips mobile-tips">
          On a phone or tablet, use the large round buttons: <b>← →</b> on the bottom-left to steer
          and <b>↑ ↓</b> on the bottom-right to accelerate, brake and reverse. Camera, weather and
          the horn sit in the top-right corner (horn directly below the camera button); pause is
          at the top-centre. Turn your phone sideways — the game rotates itself if the browser
          will not.
        </p>
        <div class="keys">
          <div><kbd>←</kbd><kbd>→</kbd></div><div>Steer left / right (bottom-left)</div>
          <div><kbd>↑</kbd></div><div>Accelerate (hold, bottom-right)</div>
          <div><kbd>↓</kbd></div><div>Brake, then reverse (hold, bottom-right)</div>
          <div><kbd>Camera</kbd></div><div>Switch camera (top-right)</div>
          <div><kbd>Weather</kbd></div><div>Change weather (top-right)</div>
          <div><kbd>Horn</kbd></div><div>Sound the horn (hold, top-right below camera)</div>
          <div><kbd>Refuel</kbd></div><div>Hold beside a pump to fill up</div>
          <div><kbd>Tow</kbd></div><div>Call a tow when the tank is empty</div>
          <div><kbd>Pause</kbd></div><div>Pause menu (top-centre)</div>
        </div>`
      : `
        <div class="keys">
          <div><kbd>W</kbd><kbd>↑</kbd></div><div>Accelerate</div>
          <div><kbd>S</kbd><kbd>↓</kbd></div><div>Brake, then reverse</div>
          <div><kbd>A</kbd><kbd>D</kbd></div><div>Steer left / right (or the arrow keys)</div>
          <div><kbd>Space</kbd></div><div>Handbrake - hold it in a turn to drift</div>
          <div><kbd>C</kbd></div><div>Switch first / third person camera</div>
          <div><kbd>V</kbd></div><div>Skip to the next weather: clear, light rain, cloudy, heavy rain (weather also changes itself every 5 minutes)</div>
          <div><kbd>H</kbd></div><div>Horn</div>
          <div><kbd>E</kbd></div><div>Hold at a petrol station to refuel</div>
          <div><kbd>R</kbd></div><div>Call a tow when the tank is empty</div>
          <div><kbd>Esc</kbd></div><div>Pause menu</div>
        </div>`;
    const refuelKey = mobile ? 'REFUEL' : 'E';
    const panel = el(`
      <div class="panel">
        <h2>How to play</h2>
        ${controls}
        <p class="tips">
          You start with <b>30 L</b> of fuel in a <b>50 L</b> tank and <b>₹1,000</b> in your wallet.
          Fuel costs <b>₹100 per litre</b>. The road runs from the city through the countryside, over the mountain pass and across the bridge to the plains.
          There are three petrol stations beside it. Park beside a pump, stop, and hold <b>${refuelKey}</b> to fill up.
          Every kilometre you drive pays a <b>₹250 distance reward</b> automatically.
          The minimap shows the road and the stations. The game saves automatically.
        </p>
      </div>`);
    panel.append(this._btn('Back', () => this._back(from)));
    this._mount(panel, 'panelbg');
  }

  // ------------------------------------------------------------- settings
  showSettings(from) {
    this.current = 'settings';
    const s = { ...this.getSettings() };
    const panel = el(`
      <div class="panel">
        <h2>Settings</h2>
        <div class="setting"><span>Master volume</span><input type="range" min="0" max="100" id="s-vol"></div>
        <div class="setting"><span>Sound</span><div class="seg" id="s-mute"></div></div>
        <div class="setting"><span>Speed units</span><div class="seg" id="s-units"></div></div>
        <div class="setting"><span>Default camera</span><div class="seg" id="s-cam"></div></div>
        <div class="setting"><span>Graphics quality</span><div class="seg" id="s-quality"></div></div>
        <div class="quality-note" id="s-quality-note"></div>
      </div>`);
    const commit = () => this.h.onSettingsChange({ ...s });
    const vol = panel.querySelector('#s-vol');
    vol.value = Math.round(s.masterVolume * 100);
    vol.addEventListener('input', () => {
      s.masterVolume = vol.value / 100;
      commit();
    });
    const seg = (id, options, key, map = (v) => v, after = null) => {
      const box = panel.querySelector(id);
      const render = () => {
        box.replaceChildren();
        for (const [label, value] of options) {
          const b = document.createElement('button');
          b.textContent = label;
          if (s[key] === value) b.classList.add('on');
          b.addEventListener('click', () => {
            this.h.onUiClick?.();
            s[key] = map(value);
            commit();
            render();
            after?.();
          });
          box.append(b);
        }
      };
      render();
    };
    const qNote = panel.querySelector('#s-quality-note');
    const refreshQualityNote = () => {
      const info = this.h.getQualityInfo?.();
      if (!info) { qNote.textContent = ''; return; }
      qNote.textContent = info.auto
        ? `Auto · currently ${info.label} · ${info.scale.toFixed(2)}× resolution · ${info.fps} FPS — scales automatically to hold 60 FPS`
        : `${info.label} preset · ${info.pixelRatio.toFixed(2)}× pixel ratio · ${info.fps} FPS`;
    };
    seg('#s-mute', [['On', false], ['Muted', true]], 'muted');
    seg('#s-units', [['km/h', 'kmh'], ['mph', 'mph']], 'units');
    seg('#s-cam', [['Third person', 'third'], ['First person', 'first']], 'defaultCamera');
    seg('#s-quality', [['Auto', 'auto'], ['Low', 'low'], ['Medium', 'medium'], ['High', 'high'], ['Ultra', 'ultra']], 'quality', (v) => v, refreshQualityNote);
    refreshQualityNote();
    // live note while the settings screen is open (auto mode may step tiers/resolution)
    this._qualityTimer = setInterval(() => {
      if (this.current !== 'settings' || !qNote.isConnected) { this._stopQualityTimer(); return; }
      refreshQualityNote();
    }, 500);
    panel.append(this._btn('Back', () => this._back(from)));
    this._mount(panel, 'panelbg');
  }

  _back(from) {
    if (from === 'pause') this.showPause(this._pauseInfo);
    else this.showMain();
  }

  // ---------------------------------------------------------------- pause
  showPause(info) {
    this.current = 'pause';
    this._pauseInfo = info;
    const panel = el(`
      <div class="panel pause-panel">
        <h2>Paused</h2>
        <div class="pause-stats">
          <div class="stat"><span>Wallet</span><b>${fmtMoney(info.wallet)}</b></div>
          <div class="stat"><span>Fuel</span><b>${info.fuel.toFixed(1)} L</b></div>
          <div class="stat"><span>Distance</span><b>${(info.odometer / 1000).toFixed(1)} km</b></div>
          <div class="stat"><span>Journey</span><b>${Math.round(info.progress * 100)}%</b></div>
          <div class="stat"><span>Fuel spent</span><b>${fmtMoney(info.spent)}</b></div>
          <div class="stat"><span>Play time</span><b>${fmtTime(info.playTime)}</b></div>
          <div class="stat"><span>Next distance reward</span><b>${info.nextRewardKm} km · ${fmtMoney(info.distanceReward)}</b></div>
        </div>
        <div class="save-note" id="save-note"></div>
      </div>`);
    const note = panel.querySelector('#save-note');
    panel.append(
      this._btn('Resume', () => this.h.onResume(), { primary: true }),
      this._btn('Save Game', () => {
        const ok = this.h.onSave();
        note.textContent = ok ? 'Journey saved ✓' : 'Could not save (browser storage blocked)';
      }),
      this._btn('Settings', () => this.showSettings('pause')),
      this._btn('How to Play', () => this.showHowTo('pause')),
      this._btn('Save & Quit to Menu', () => this.h.onQuitToMenu())
    );
    this._mount(panel, 'pause');
  }
}

function confirmNew() {
  return window.confirm('Starting a new journey replaces your saved journey. Continue?');
}
