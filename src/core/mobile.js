// Pure helpers for detecting phones and tablets. Mini Horizon is a PC-only game:
// phones/tablets (including Instagram / WhatsApp in-app browsers) get a full-screen
// message instead of loading the 3D game, while desktops and laptops play normally.
// No DOM / browser globals are touched at import time so this module is unit-testable in Node.
//
// Detection is deliberately generous toward real phones and tablets (including in-app
// browsers whose user agents still carry the phone platform tokens) while staying off on
// desktops and mouse/trackpad laptops (even touchscreen ones with a fine pointer and hover).

/** True for a phone/tablet browser that should see the PC-only message instead of the game. */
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

  // Phones: iPhone / iPod, Android phones and tablets, Windows Phone, legacy phones,
  // and iOS/Android in-app browsers (Instagram, Facebook, WhatsApp, TikTok...) which keep
  // iPhone/iPod or "Android ... Mobile" tokens in their UA.
  const iphone = /iPhone|iPod/i.test(ua);
  const android = /Android/i.test(ua);
  const legacyPhone = /Windows Phone|IEMobile|Opera Mini|BlackBerry|BB10|webOS/i.test(ua);
  if (iphone || android || legacyPhone) return true;

  // Tablets are touch-first too and never get the desktop game.
  const ipad = /iPad/i.test(ua) || (/Macintosh/i.test(ua) && touch > 1); // iPadOS 13+ desktop UA
  const otherTablet = /Tablet|PlayBook|Silk/i.test(ua);
  if (ipad || otherTablet) return true;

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
