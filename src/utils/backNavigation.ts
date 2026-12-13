import { useEffect, useRef } from 'react';

type BackHandlerEntry = {
  id: number;
  priority: number;
  order: number;
  handler: () => boolean;
};

let nextId = 1;
let nextOrder = 1;
const stack: BackHandlerEntry[] = [];

/**
 * Registers a back-navigation handler. Higher priority runs first;
 * within the same priority, the most recently registered handler runs first.
 * Returning `true` consumes the back event (going strictly ONE state back).
 */
export function registerBackHandler(priority: number, handler: () => boolean): () => void {
  const entry: BackHandlerEntry = {
    id: nextId++,
    priority,
    order: nextOrder++,
    handler,
  };
  stack.push(entry);
  return () => {
    const idx = stack.findIndex((item) => item.id === entry.id);
    if (idx >= 0) stack.splice(idx, 1);
  };
}

/**
 * Dispatches a single back step. Returns true if an overlay/modal/screen consumed it,
 * or false if the app is at its root home screen and should minimize/background.
 */
export function dispatchBackNavigation(): boolean {
  if (stack.length === 0) return false;
  const sorted = [...stack].sort((a, b) => {
    if (b.priority !== a.priority) return b.priority - a.priority;
    return b.order - a.order;
  });

  for (const entry of sorted) {
    try {
      const handled = entry.handler();
      if (handled) return true;
    } catch {
      // Ignore handler errors and continue checking lower layers
    }
  }
  return false;
}

/**
 * React hook to participate in Android hardware/gesture back navigation.
 * Priority conventions:
 * - 100: Fullscreen viewers, image lightbox, call modal, camera
 * - 80:  Modals, dialogs, add-contact sheet, sub-sheets
 * - 60:  Inline drawers / trays (sticker/GIF tray, attachment menu, search bar, viewers sheet)
 * - 40:  Sub-screens (open chat thread, settings sub-panel)
 * - 20:  Non-home root tab -> return to Chats tab
 */
export function useBackHandler(
  active: boolean,
  priority: number,
  handler: () => boolean | void
): void {
  const handlerRef = useRef(handler);
  handlerRef.current = handler;

  useEffect(() => {
    if (!active) return;
    return registerBackHandler(priority, () => {
      const result = handlerRef.current();
      return result !== false;
    });
  }, [active, priority]);
}

declare global {
  interface Window {
    __shushHandleBack?: () => boolean;
  }
}

let initialized = false;

/**
 * Installs the global window.__shushHandleBack bridge for Android OnBackPressedDispatcher
 * as well as browser/PWA popstate gesture interception.
 */
export function initBackNavigationBridge(): void {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;

  window.__shushHandleBack = () => dispatchBackNavigation();

  // Keep a single sentinel history state in mobile web browsers / PWAs so
  // edge-swipe back navigates inside Shush instead of leaving the page.
  const isCapacitorNative =
    Boolean((window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.()) ||
    Boolean((window as unknown as { ShushAndroid?: unknown }).ShushAndroid);

  if (!isCapacitorNative && typeof window.history?.pushState === 'function') {
    try {
      if (!window.history.state || !window.history.state.__shushSentinel) {
        window.history.pushState({ __shushSentinel: true }, '', window.location.href);
      }
      window.addEventListener('popstate', () => {
        const handled = dispatchBackNavigation();
        if (handled) {
          window.history.pushState({ __shushSentinel: true }, '', window.location.href);
        }
      });
    } catch {
      // History API may be restricted in sandboxed iframes
    }
  }
}
