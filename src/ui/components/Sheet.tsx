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
      className="dv-sheet text-fg m-0 mt-auto max-h-[88dvh] w-full max-w-none rounded-t-xl p-0 backdrop:bg-[var(--dv-scrim)] lg:mt-0 lg:mr-0 lg:ml-auto lg:h-dvh lg:max-h-none lg:w-[440px] lg:rounded-t-none lg:rounded-l-xl"
    >
      <div className="flex max-h-[88dvh] flex-col pb-[var(--dv-safe-bottom)] lg:h-dvh lg:max-h-none">
        <div className="mx-auto mt-2 h-1.5 w-10 shrink-0 rounded-full bg-[var(--dv-border-strong)] lg:hidden" />
        <header className="flex shrink-0 items-start justify-between gap-4 px-5 pt-4 pb-3">
          <div>
            <h2 id={titleId} className="text-fg text-xl font-bold">
              {title}
            </h2>
            {description && <p className="text-fg-secondary mt-1 text-base">{description}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="bg-surface-2 text-fg hover:bg-surface-3 flex size-12 shrink-0 items-center justify-center rounded-full border border-[var(--dv-border)] text-2xl leading-none"
            aria-label={`Close ${title}`}
          >
            <span aria-hidden="true">×</span>
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-6">{children}</div>
      </div>
    </dialog>
  );
}
