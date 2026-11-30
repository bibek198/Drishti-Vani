import type { ToastMessage } from '../types';

export interface ToastProps {
  toast: ToastMessage | null;
  onDismiss: () => void;
}

/** Status dot per tone (decorative; the text carries the meaning). */
const DOT: Record<ToastMessage['tone'], string> = {
  info: 'bg-ink',
  success: 'bg-ok',
  warning: 'bg-ink',
  danger: 'bg-red',
};

/**
 * Bottom-centre raised pill, above the phone action bar. The live region wrapper is always
 * mounted so screen readers announce new messages; the pill slides in via @starting-style
 * (zeroed by the global reduced-motion rule).
 */
export function Toast({ toast, onDismiss }: ToastProps) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 bottom-[calc(112px+var(--dv-safe-bottom))] z-50 flex justify-center px-4 lg:bottom-6"
    >
      {toast && (
        <div
          key={toast.id}
          className="dv-card pointer-events-auto flex max-w-[480px] items-center gap-3 rounded-full py-1.5 pr-1.5 pl-5 transition-[opacity,translate] duration-300 ease-dv starting:translate-y-3 starting:opacity-0"
        >
          <span
            aria-hidden="true"
            className={`size-[7px] shrink-0 rounded-full ${DOT[toast.tone]}`}
          />
          <p className="m-0 min-w-0 flex-1 py-2 font-mono text-[12px] tracking-[1.5px] text-ink uppercase">
            {toast.text}
          </p>
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Dismiss notification"
            className="dv-disc dv-t flex size-11 shrink-0 items-center justify-center rounded-full border-0 text-[22px] leading-none text-ink"
          >
            <span aria-hidden="true">×</span>
          </button>
        </div>
      )}
    </div>
  );
}
