import { useEffect, useRef } from 'react';

const overlayStack = [];
let listenerBound = false;
let scrollLockCount = 0;
let savedBodyOverflow = '';

function onGlobalKeyDown(e) {
  if (e.key !== 'Escape' || overlayStack.length === 0) return;
  const top = overlayStack[overlayStack.length - 1];
  if (!top) return;
  e.preventDefault();
  e.stopPropagation();
  if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
  top.onCloseRef.current?.();
}

function bindGlobalEscape() {
  if (listenerBound || typeof window === 'undefined') return;
  window.addEventListener('keydown', onGlobalKeyDown, true);
  listenerBound = true;
}

function unbindGlobalEscapeIfEmpty() {
  if (!listenerBound || overlayStack.length > 0 || typeof window === 'undefined') return;
  window.removeEventListener('keydown', onGlobalKeyDown, true);
  listenerBound = false;
}

function acquireBodyScrollLock() {
  if (typeof document === 'undefined') return () => {};
  if (scrollLockCount === 0) {
    savedBodyOverflow = document.body.style.overflow || '';
    document.body.style.overflow = 'hidden';
  }
  scrollLockCount += 1;
  let released = false;
  return () => {
    if (released || typeof document === 'undefined') return;
    released = true;
    scrollLockCount = Math.max(0, scrollLockCount - 1);
    if (scrollLockCount === 0) {
      document.body.style.overflow = savedBodyOverflow;
    }
  };
}

/**
 * FE-BUG-11: LIFO katman yığını. Escape tuşuna basıldığında yalnız en üstteki
 * açık katmanı kapatır ve modallarda body scroll/odak kilidini sızıntısız temizler.
 */
export function useOverlayStack(active, onClose, { lockScroll = false } = {}) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!active) return undefined;
    const prevFocus = typeof document !== 'undefined' ? document.activeElement : null;
    const entry = { id: Symbol('overlay'), onCloseRef };
    overlayStack.push(entry);
    bindGlobalEscape();
    const releaseScroll = lockScroll ? acquireBodyScrollLock() : null;

    return () => {
      const idx = overlayStack.indexOf(entry);
      if (idx !== -1) overlayStack.splice(idx, 1);
      unbindGlobalEscapeIfEmpty();
      if (releaseScroll) releaseScroll();
      if (prevFocus && typeof prevFocus.focus === 'function' && document.contains(prevFocus)) {
        try {
          prevFocus.focus({ preventScroll: true });
        } catch {
          /* focus restore optional */
        }
      }
    };
  }, [active, lockScroll]);
}

export default useOverlayStack;
