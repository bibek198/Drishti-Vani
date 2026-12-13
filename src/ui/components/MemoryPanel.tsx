import { useCallback, useEffect, useId, useState } from 'react';
import type {
  MemoryItemView,
  MemorySnapshot,
  MemorySystem,
} from '../../engine/memory/memorySystem';
import { ARROW, describeItem, formatAge } from '../memoryFormat';

export interface MemoryPanelProps {
  /** The runtime's memory, or null before it starts. */
  getMemory: () => MemorySystem | null;
  curtainEnabled: boolean;
  /** Snapshot refresh period; directions change as the user turns. */
  refreshMs?: number;
}

const MONO_LABEL = 'font-mono text-[11px] tracking-[2px] text-ink-2';

/**
 * The memory box under the answer: what Drishti remembers, where each thing is relative to
 * the user right now, what it was next to, and when it was seen. Each item can be forgotten.
 * Updates once a second (directions follow the compass); nothing is announced, so screen
 * readers are not interrupted while the list changes.
 */
export function MemoryPanel({ getMemory, curtainEnabled, refreshMs = 1000 }: MemoryPanelProps) {
  const uid = useId();
  const titleId = `${uid}-memory`;
  const listId = `${uid}-memory-list`;
  const [open, setOpen] = useState(true);
  const [snapshot, setSnapshot] = useState<MemorySnapshot | null>(null);
  const [confirmAll, setConfirmAll] = useState(false);

  const refresh = useCallback(() => {
    setSnapshot(getMemory()?.snapshot() ?? null);
  }, [getMemory]);

  useEffect(() => {
    if (!open) return;
    const first = window.setTimeout(refresh, 0);
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') refresh();
    }, refreshMs);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, [open, refresh, refreshMs]);

  useEffect(() => {
    if (!confirmAll) return;
    const timer = window.setTimeout(() => {
      setConfirmAll(false);
    }, 4000);
    return () => {
      window.clearTimeout(timer);
    };
  }, [confirmAll]);

  const forget = (item: MemoryItemView): void => {
    const memory = getMemory();
    if (!memory || !item.forget) return;
    void memory.forgetItem(item.forget.kind, item.forget.id).then(refresh);
  };

  const forgetAll = (): void => {
    if (!confirmAll) {
      setConfirmAll(true);
      return;
    }
    setConfirmAll(false);
    void getMemory()?.forgetAll().then(refresh);
  };

  const items = snapshot?.items ?? [];
  const where = snapshot?.placeName ?? snapshot?.roomType?.replace('_', ' ') ?? null;

  return (
    <section aria-labelledby={titleId} className="dv-card flex flex-col gap-3 rounded-[24px] p-4">
      <div className="flex items-center justify-between gap-2">
        <h2 id={titleId} className={`m-0 font-normal ${MONO_LABEL}`}>
          MEMORY{where ? ` · ${where.toUpperCase()}` : ''} · {items.length}
        </h2>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={listId}
          onClick={() => {
            setOpen((v) => !v);
          }}
          className="dv-recess min-h-11 rounded-full px-4 font-mono text-[11px] tracking-[1.5px] text-ink"
        >
          {open ? 'HIDE' : 'SHOW'}
        </button>
      </div>

      {open && (
        <div id={listId} className="flex flex-col gap-2">
          {curtainEnabled && (
            <p className="m-0 px-1 text-[14px] text-ink-2">
              Parda is on: nothing new is remembered.
            </p>
          )}
          {items.length === 0 ? (
            <p className="m-0 px-1 text-[14px] text-ink-2">
              Nothing remembered yet. Things the camera sees appear here, with where they are.
            </p>
          ) : (
            <ul aria-label="Remembered things" className="m-0 flex list-none flex-col gap-1.5 p-0">
              {items.map((item) => (
                <li
                  key={item.key}
                  data-memory-label={item.label}
                  className="dv-recess flex items-center gap-3 rounded-[16px] px-3 py-2"
                >
                  <span aria-hidden="true" className="w-5 text-center text-[18px] text-ink">
                    {item.direction ? ARROW[item.direction] : '·'}
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-[15px] text-ink">
                      {item.taught ? `${item.name} (yours)` : item.name}
                      {item.live ? ' · in view' : ''}
                    </span>
                    <span className="truncate text-[13px] text-ink-2">
                      {[describeItem(item), formatAge(item.ageMs)].filter(Boolean).join(' · ')}
                    </span>
                  </span>
                  {item.forget && (
                    <button
                      type="button"
                      onClick={() => {
                        forget(item);
                      }}
                      aria-label={`Forget ${item.name}`}
                      className="min-h-11 rounded-full px-3 font-mono text-[11px] tracking-[1.5px] text-ink-2 underline underline-offset-4"
                    >
                      FORGET
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {items.length > 0 && (
            <button
              type="button"
              onClick={forgetAll}
              className="dv-recess min-h-11 self-start rounded-full px-4 font-mono text-[11px] tracking-[1.5px] text-ink"
            >
              {confirmAll ? 'TAP AGAIN TO FORGET EVERYTHING' : 'FORGET ALL'}
            </button>
          )}
        </div>
      )}
    </section>
  );
}
