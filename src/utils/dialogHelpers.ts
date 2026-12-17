let cachedSupportsDisplayTransition: boolean | undefined;

/**
 * Probe whether the browser truly animates `display` discrete transitions
 * (e.g. guarding against Firefox bug 1882408 where `CSS.supports` returns true
 * for `transition-behavior: allow-discrete` but collapses `display` immediately).
 */
export function canTransitionDisplay(): boolean {
  if (cachedSupportsDisplayTransition !== undefined) {
    return cachedSupportsDisplayTransition;
  }
  if (
    typeof window === 'undefined' ||
    typeof document === 'undefined' ||
    !window.CSS?.supports?.('transition-behavior', 'allow-discrete') ||
    !document.body
  ) {
    return false;
  }
  const probe = document.createElement('div');
  probe.style.cssText = 'transition: display 1s allow-discrete !important; display: block;';
  document.body.appendChild(probe);
  getComputedStyle(probe).display;
  probe.style.display = 'none';
  cachedSupportsDisplayTransition = getComputedStyle(probe).display === 'block';
  probe.remove();
  return cachedSupportsDisplayTransition;
}

export function supportsTopLayerExit(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean(window.CSS?.supports?.('overlay', 'auto') && canTransitionDisplay());
}

/**
 * Close a modal `<dialog>`, using the `data-closing` + `getAnimations()` fallback
 * on browsers that lack `overlay` or discrete `display` transition support.
 */
export async function closeTopLayerDialog(
  dialog: HTMLDialogElement | null,
): Promise<void> {
  if (!dialog || !dialog.open) return;

  if (!supportsTopLayerExit()) {
    if (dialog.hasAttribute('data-closing')) return;
    dialog.setAttribute('data-closing', '');
    const animations = dialog.getAnimations({ subtree: true });
    if (animations.length > 0) {
      await Promise.race([
        Promise.allSettled(animations.map((anim) => anim.finished)),
        new Promise((resolve) => window.setTimeout(resolve, 600)),
      ]);
    }
    if (!dialog.hasAttribute('data-closing')) return;
    dialog.removeAttribute('data-closing');
  }

  if (dialog.open) {
    dialog.close();
  }
}

/**
 * Attach shared native `<dialog>` lifecycle listeners:
 * - reset `returnValue` on `close` before forwarding `onClose`
 * - animate `cancel` (`Esc` / `closedby`) when discrete top-layer exit needs fallback
 * - pointerdown+pointerup bounding-box light-dismiss fallback when `closedBy` is unsupported
 */
export function attachDialogBehavior(
  dialog: HTMLDialogElement,
  onClose: () => void,
): () => void {
  const handleClose = () => {
    dialog.returnValue = '';
    dialog.removeAttribute('data-closing');
    onClose();
  };

  const handleCancel = (event: Event) => {
    if (!supportsTopLayerExit()) {
      event.preventDefault();
      void closeTopLayerDialog(dialog);
    }
  };

  dialog.addEventListener('close', handleClose);
  dialog.addEventListener('cancel', handleCancel);

  let cleanupOutsideFallback = () => {};
  if (typeof HTMLDialogElement !== 'undefined' && !('closedBy' in HTMLDialogElement.prototype)) {
    const isOutside = (event: PointerEvent) => {
      const rect = dialog.getBoundingClientRect();
      return (
        event.clientX < rect.left ||
        event.clientX > rect.right ||
        event.clientY < rect.top ||
        event.clientY > rect.bottom
      );
    };

    let pressedOutside = false;
    const handlePointerDown = (event: PointerEvent) => {
      pressedOutside = isOutside(event);
    };
    const handlePointerUp = (event: PointerEvent) => {
      if (pressedOutside && isOutside(event)) {
        void closeTopLayerDialog(dialog);
      }
      pressedOutside = false;
    };

    dialog.addEventListener('pointerdown', handlePointerDown);
    dialog.addEventListener('pointerup', handlePointerUp);
    cleanupOutsideFallback = () => {
      dialog.removeEventListener('pointerdown', handlePointerDown);
      dialog.removeEventListener('pointerup', handlePointerUp);
    };
  }

  return () => {
    dialog.removeEventListener('close', handleClose);
    dialog.removeEventListener('cancel', handleCancel);
    cleanupOutsideFallback();
  };
}
