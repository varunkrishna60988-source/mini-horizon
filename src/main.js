import './styles.css';
import { Game } from './game/game.js';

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

if (!webglAvailable()) {
  showFatal('This game needs WebGL, which your browser or device has disabled. Please try a recent desktop version of Chrome, Edge, Firefox or Safari.');
} else {
  try {
    window.__miniHorizon = new Game();
  } catch (err) {
    console.error(err);
    showFatal('Something went wrong while starting the game. Please reload the page.<br><small>' + String(err.message || err) + '</small>');
  }
}
