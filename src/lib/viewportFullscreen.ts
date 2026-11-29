interface FullscreenDoc extends Document {
  webkitFullscreenElement?: Element | null;
  msFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
  msExitFullscreen?: () => Promise<void> | void;
}

interface FullscreenEl extends HTMLElement {
  webkitRequestFullscreen?: () => Promise<void> | void;
  msRequestFullscreen?: () => Promise<void> | void;
}

type LockableOrientation = {
  lock?: (orientation: 'landscape' | 'landscape-primary' | 'any') => Promise<void>;
};

export function isMobileOrTouchDevice(): boolean {
  if (typeof window === 'undefined') return false;
  const coarse = Boolean(window.matchMedia?.('(pointer: coarse)').matches);
  const mobileUa = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '');
  return coarse || mobileUa;
}

export function isFullscreenActive(): boolean {
  if (typeof document === 'undefined') return false;
  const doc = document as FullscreenDoc;
  return Boolean(doc.fullscreenElement || doc.webkitFullscreenElement || doc.msFullscreenElement);
}

/**
 * Safely requests fullscreen on the root viewport and locks landscape orientation
 * on mobile devices. Silently ignores browser gesture/sandbox restrictions so no
 * uncaught promise rejections or console errors ever occur.
 */
export async function requestFullscreenAndLandscape(): Promise<boolean> {
  if (typeof document === 'undefined') return false;
  const el = document.documentElement as FullscreenEl;
  let entered = isFullscreenActive();

  if (!entered) {
    try {
      if (typeof el.requestFullscreen === 'function') {
        await el.requestFullscreen({ navigationUI: 'hide' } as FullscreenOptions);
        entered = true;
      } else if (typeof el.webkitRequestFullscreen === 'function') {
        await el.webkitRequestFullscreen();
        entered = true;
      } else if (typeof el.msRequestFullscreen === 'function') {
        await el.msRequestFullscreen();
        entered = true;
      }
    } catch {
      // Browser requires user gesture or iframe lacks fullscreen permission; handled silently
    }
  }

  // On mobile/touch devices, automatically lock to landscape orientation
  if (isMobileOrTouchDevice() && typeof screen !== 'undefined' && screen.orientation) {
    const orient = screen.orientation as LockableOrientation;
    if (typeof orient.lock === 'function') {
      try {
        await orient.lock('landscape');
      } catch {
        try {
          await orient.lock('landscape-primary');
        } catch {
          // Orientation lock unsupported or blocked on this browser (e.g. iOS Safari)
        }
      }
    }
  }

  return entered;
}

export async function toggleFullscreenAndLandscape(): Promise<boolean> {
  if (typeof document === 'undefined') return false;
  const doc = document as FullscreenDoc;

  if (isFullscreenActive()) {
    try {
      if (typeof doc.exitFullscreen === 'function') {
        await doc.exitFullscreen();
      } else if (typeof doc.webkitExitFullscreen === 'function') {
        await doc.webkitExitFullscreen();
      } else if (typeof doc.msExitFullscreen === 'function') {
        await doc.msExitFullscreen();
      }
    } catch {
      // Ignore exit errors
    }
    return false;
  }

  return requestFullscreenAndLandscape();
}

/**
 * Attempts automatic fullscreen + mobile landscape lock immediately on app open,
 * and arms a seamless one-shot first-interaction trigger (pointerdown/touchstart/keydown)
 * so if the browser's user-gesture policy blocks the immediate mount attempt,
 * the very first tap, click, or key press enters fullscreen + mobile landscape automatically.
 */
export function installAutoFullscreenAndLandscape(): () => void {
  if (typeof window === 'undefined') return () => {};

  // 1. Immediate attempt on open (works in standalone PWAs, WebViews, permissive contexts)
  void requestFullscreenAndLandscape();

  let armed = true;
  const onFirstGesture = () => {
    if (!armed) return;
    armed = false;
    cleanupListeners();
    void requestFullscreenAndLandscape();
  };

  const cleanupListeners = () => {
    window.removeEventListener('pointerdown', onFirstGesture, true);
    window.removeEventListener('touchstart', onFirstGesture, true);
    window.removeEventListener('keydown', onFirstGesture, true);
  };

  window.addEventListener('pointerdown', onFirstGesture, { capture: true, passive: true });
  window.addEventListener('touchstart', onFirstGesture, { capture: true, passive: true });
  window.addEventListener('keydown', onFirstGesture, { capture: true, passive: true });

  return cleanupListeners;
}
