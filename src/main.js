import './styles.css';
import { detectMobile, readMobileEnv } from './core/mobile.js';

// The game is PC-only. Phones/tablets (including Instagram / WhatsApp in-app browsers) see a
// full-screen message straight away; the 3D game module is loaded dynamically below so none
// of its code or Three.js is fetched or executed on those devices.
const pcOnly = typeof window !== 'undefined'
  && (window.__miniHorizonPcOnly === true || detectMobile(readMobileEnv()));

function showPcOnly() {
  document.documentElement.classList.add('pc-only-device');
  document.getElementById('loading')?.remove();
  const gate = document.getElementById('pc-only');
  if (gate) gate.removeAttribute('hidden');
}

function showFatal(message) {
  const loading = document.getElementById('loading');
  if (loading) loading.remove();
  const box = document.createElement('div');
  box.className = 'loading';
  box.style.zIndex = 99;
  box.innerHTML = `<div style="max-width:420px;line-height:1.7;letter-spacing:.05em;text-transform:none;font-size:15px">
    <b style="letter-spacing:.3em;text-transform:uppercase;color:#E8A45B">Mini Horizon</b><br><br>${message}</div>`;
  document.body.appendChild(box);
}

function webglAvailable() {
  try {
    const c = document.createElement('canvas');
    return !!(window.WebGLRenderingContext && (c.getContext('webgl2') || c.getContext('webgl')));
  } catch {
    return false;
  }
}

async function boot() {
  if (pcOnly) {
    showPcOnly();
    return;
  }
  if (!webglAvailable()) {
    showFatal('This game needs WebGL, which your browser or device has disabled. Please try a recent desktop version of Chrome, Edge, Firefox or Safari.');
    return;
  }
  try {
    // Kept as a dynamic import: Vite emits the game + Three.js as a separate chunk that is only
    // requested on desktop/laptop, keeping mobile page loads tiny.
    const { Game } = await import('./game/game.js');
    window.__miniHorizon = new Game();
  } catch (err) {
    console.error(err);
    showFatal('Something went wrong while starting the game. Please reload the page.<br><small>' + String(err.message || err) + '</small>');
  }
}

boot();
