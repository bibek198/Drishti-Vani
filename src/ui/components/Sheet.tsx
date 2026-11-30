import { useEffect, useRef, type ReactNode } from 'react';

interface SheetProps {
  open: boolean;
  onClose: () => void;
  /** Accessible title, rendered as the sheet heading. */
  title: string;
  description?: string;
  children: ReactNode;
  /** Optional id so other elements can reference the dialog (aria-controls). */
  id?: string;
}

/**
 * Accessible modal sheet built on <dialog> (native focus trap, Esc to close, inert page).
 * Phones: slides up from the bottom, thumb-reachable. ≥1024px: a right-hand side panel.
 * Retro surface: raised #F4F4F1 card, dot-matrix title, disc close button.
 */
export function Sheet({ open, onClose, title, description, children, id }: SheetProps) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const handleClose = (): void => {
      onClose();
    };
    dialog.addEventListener('close', handleClose);
    return () => {
      dialog.removeEventListener('close', handleClose);
    };
  }, [onClose]);

  const titleId = `${id ?? 'sheet'}-title`;
  return (
    <dialog
      ref={ref}
      id={id}
      aria-labelledby={titleId}
      onClick={(e) => {
        // Click on the backdrop (the dialog element itself) closes the sheet.
        if (e.target === e.currentTarget) onClose();
      }}
      className="dv-card m-0 mt-auto max-h-[88dvh] w-full max-w-none rounded-t-[28px] border-0 p-0 text-ink backdrop:bg-[rgb(17_17_17/0.45)] lg:mt-0 lg:mr-0 lg:ml-auto lg:h-dvh lg:max-h-none lg:w-[440px] lg:rounded-t-none lg:rounded-l-[28px]"
    >
      <div className="flex max-h-[88dvh] flex-col pb-[var(--dv-safe-bottom)] lg:h-dvh lg:max-h-none">
        <div
          aria-hidden="true"
          className="dv-recess mx-auto mt-2.5 h-1.5 w-10 shrink-0 rounded-full lg:hidden"
        />
        <header className="flex shrink-0 items-start justify-between gap-4 px-[22px] pt-5 pb-4">
          <div className="flex min-w-0 flex-col gap-1">
            <h2
              id={titleId}
              className="font-dot m-0 text-[24px] leading-none font-black tracking-[1px] text-ink uppercase"
            >
              {title}
            </h2>
            {description && <p className="m-0 text-[14px] text-ink-2">{description}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="dv-disc dv-t flex size-11 shrink-0 items-center justify-center rounded-full border-0 text-[22px] leading-none text-ink"
            aria-label={`Close ${title}`}
          >
            <span aria-hidden="true">×</span>
          </button>
        </header>
        <div className="dv-scroll min-h-0 flex-1 overflow-y-auto px-[22px] pb-6">{children}</div>
      </div>
    </dialog>
  );
}
