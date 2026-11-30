import type { ComponentType } from 'react';
import type { ToastMessage } from '../types';
import { AlertIcon, CheckIcon, SparklesIcon, type IconProps } from './icons';

export interface ToastProps {
  toast: ToastMessage | null;
  onDismiss: () => void;
}

const TONE: Record<ToastMessage['tone'], { Icon: ComponentType<IconProps>; color: string }> = {
  info: { Icon: SparklesIcon, color: 'text-info-text' },
  success: { Icon: CheckIcon, color: 'text-success-text' },
  warning: { Icon: AlertIcon, color: 'text-accent-text' },
  danger: { Icon: AlertIcon, color: 'text-danger-text' },
};

/**
 * Bottom-centre floating toast, above the phone action bar. The live region wrapper is
 * always mounted so screen readers announce new messages; the card fades/slides in via
 * @starting-style (zeroed by the global reduced-motion rule).
 */
export function Toast({ toast, onDismiss }: ToastProps) {
  const tone = toast ? TONE[toast.tone] : null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 bottom-[calc(112px+var(--dv-safe-bottom))] z-50 flex justify-center px-4 lg:bottom-6"
    >
      {toast && tone && (
        <div
          key={toast.id}
          className="dv-sheet pointer-events-auto flex w-full max-w-[440px] items-center gap-3 rounded-lg py-1.5 pr-1.5 pl-4 transition-[opacity,translate] duration-[var(--dv-dur-slow)] ease-dv starting:translate-y-3 starting:opacity-0"
        >
          <span className={`shrink-0 ${tone.color}`}>
            <tone.Icon size={22} />
          </span>
          <p className="text-fg min-w-0 flex-1 py-2 text-base font-medium">{toast.text}</p>
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Dismiss notification"
            className="text-fg hover:bg-surface-2 flex size-12 shrink-0 items-center justify-center rounded-full text-2xl leading-none"
          >
            <span aria-hidden="true">×</span>
          </button>
        </div>
      )}
    </div>
  );
}
