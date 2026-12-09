// Toast messages in a polite live region (PLAN P3-05, CA-M10).
//
//   const toasts = createToaster({ container: document.getElementById('toast-container') });
//   toasts.show('Saved', 'success');          // tone: 'info' | 'success' | 'error'
//   toasts.moveInto(dialogElement);           // while a modal <dialog> is open (see below)
//
// The container carries role="status" + aria-live="polite" in index.html, so screen readers
// announce each toast without moving focus. While a modal <dialog> is open everything outside
// it is inert, and inert content is hidden from assistive technology and painted under the
// dialog's top layer, so the shell moves the container into the open dialog and back again.
// Toast text is set with textContent (never markup).

const TONE_CLASSES = {
  success: ['bg-emerald-950/95', 'border-emerald-500/60', 'text-emerald-200'],
  error: ['bg-rose-950/95', 'border-rose-500/60', 'text-rose-200'],
  info: ['bg-[#1C2331]/95', 'border-[#38BDF8]/50', 'text-sky-100'],
};
const BASE_CLASSES = ['toast', 'px-4', 'py-2.5', 'rounded-xl', 'border', 'text-xs', 'sm:text-sm', 'font-semibold', 'shadow-xl', 'animate-slide-up'];

// ux_spec.json mobile_layout.toasts: long enough to read on a phone; errors stay longer.
export const TOAST_DURATION_MS = Object.freeze({ info: 5000, success: 5000, error: 8000 });
export const MAX_TOASTS = 3;

export function createToaster({ container, durationMs = TOAST_DURATION_MS, maxToasts = MAX_TOASTS, home = null }) {
  if (!container) throw new TypeError('createToaster needs a container element');
  const homeParent = home || container.parentNode;
  const homeNext = container.nextSibling;

  return {
    container,
    show(message, tone = 'info') {
      const el = container.ownerDocument.createElement('div');
      el.classList.add(...BASE_CLASSES, ...(TONE_CLASSES[tone] || TONE_CLASSES.info));
      el.dataset.tone = TONE_CLASSES[tone] ? tone : 'info';
      el.textContent = String(message);
      container.appendChild(el);
      while (container.children.length > maxToasts) container.firstElementChild.remove();   // oldest first
      const ms = typeof durationMs === 'number' ? durationMs : (durationMs[el.dataset.tone] ?? TOAST_DURATION_MS.info);
      setTimeout(() => el.remove(), ms);
      return el;
    },
    /** Re-parent the live region (into an open modal dialog, or home with null). */
    moveInto(parent) {
      const target = parent || homeParent;
      if (!target || container.parentNode === target) return;
      if (parent) target.appendChild(container);
      else target.insertBefore(container, homeNext && homeNext.parentNode === target ? homeNext : null);
    },
  };
}
