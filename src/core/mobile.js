// Pure helpers for mobile detection and the mobile landscape stage.
// No DOM / browser globals are touched at import time so this module is unit-testable in Node.
//
// Detection is deliberately generous toward real phones and tablets (including in-app
// browsers such as Instagram / Facebook / WhatsApp webviews, whose user agents still carry
// the phone platform tokens) while staying off on desktops and mouse/trackpad laptops.

/** True for a phone/tablet browser that should get touch controls and landscape handling. */
export function detectMobile({
  userAgent = '',
  maxTouchPoints = 0,
  coarsePointer = false,
  finePointer = false,
  noHover = false,
  screenWidth = 0,
  screenHeight = 0,
  width = 0,
  height = 0,
} = {}) {
  const ua = String(userAgent);
  const touch = Number(maxTouchPoints) || 0;

  // Phones: iPhone / iPod, Android phones (Android + Mobile), Windows Phone, legacy phones,
  // and iOS in-app browsers (Instagram, Facebook, WhatsApp, TikTok...) which keep iPhone/iPod
  // and "Mobile/..." tokens in their UA.
  const iphone = /iPhone|iPod/i.test(ua);
  const androidPhone = /Android/i.test(ua) && /Mobile/i.test(ua);
  const legacyPhone = /Windows Phone|IEMobile|Opera Mini|BlackBerry|BB10|webOS/i.test(ua);
  if (iphone || androidPhone || legacyPhone) return true;

  // Tablets are touch-first too and get the same on-screen controls / landscape stage.
  const ipad = /iPad/i.test(ua) || (/Macintosh/i.test(ua) && touch > 1); // iPadOS 13+ desktop UA
  const androidTablet = /Android/i.test(ua); // Android without "Mobile"
  const otherTablet = /Tablet|PlayBook|Silk/i.test(ua);
  if (ipad || androidTablet || otherTablet) return true;

  // Generic / reduced user agent (some webviews strip platform tokens): trust the media
  // queries + touch support. Touch laptops keep a fine pointer and hover, so they stay desktop.
  const shortSide = Math.min(
    screenWidth > 0 ? screenWidth : Infinity,
    screenHeight > 0 ? screenHeight : Infinity,
    width > 0 ? width : Infinity,
    height > 0 ? height : Infinity,
  );
  if (coarsePointer && noHover && !finePointer && touch > 0 && shortSide <= 1366) return true;
  return false;
}

/** Collect the detection environment from the current browser window. */
export function readMobileEnv() {
  if (typeof window === 'undefined') return {};
  const mm = (q) => {
    try { return !!(window.matchMedia && window.matchMedia(q).matches); } catch { return false; }
  };
  const nav = typeof navigator !== 'undefined' ? navigator : {};
  return {
    userAgent: nav.userAgent || '',
    maxTouchPoints: nav.maxTouchPoints || 0,
    coarsePointer: mm('(pointer: coarse)'),
    finePointer: mm('(pointer: fine)'),
    noHover: mm('(hover: none)'),
    screenWidth: (window.screen && window.screen.width) || 0,
    screenHeight: (window.screen && window.screen.height) || 0,
    width: window.innerWidth || 0,
    height: window.innerHeight || 0,
  };
}

/** Landscape means the live viewport is wider than it is tall. */
export function isLandscapeViewport(width, height) {
  const w = Number(width) || 0;
  const h = Number(height) || 0;
  return w > 0 && h > 0 && w > h;
}

/**
 * Logical stage geometry for the game surface.
 *
 * Phones/tablets always play in a landscape stage. When the browser will not rotate the
 * viewport (auto-rotate off, orientation lock blocked by an in-app browser, desktop-sized
 * portrait tablet...) the stage is laid out sideways by CSS, so the game fills the screen with
 * a true landscape aspect ratio and no popup or blocker. Rotating the phone physically then
 * shows the stage upright; once the browser reports a landscape viewport the rotation is
 * removed automatically. Desktop and already-landscape viewports are returned untouched.
 */
export function mobileStage({ isMobile = false, width = 0, height = 0 } = {}) {
  const w = Number(width) || 0;
  const h = Number(height) || 0;
  if (!isMobile || !(w > 0) || !(h > 0)) return { width: w, height: h, rotated: false };
  if (isLandscapeViewport(w, h)) return { width: w, height: h, rotated: false };
  return { width: h, height: w, rotated: true };
}
