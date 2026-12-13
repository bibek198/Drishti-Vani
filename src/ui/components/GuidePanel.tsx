import { useEffect, useId, useRef, useState } from 'react';
import type { GuideState } from '../../engine/navigation/guideController';
import type { ArDepthState, DrishtiRuntime } from '../../engine/runtime';
import { describeGuide, guideArrow } from '../guideFormat';

export interface GuidePanelProps {
  /** The running runtime, or null before it starts. */
  getRuntime: () => DrishtiRuntime | null;
  curtainEnabled: boolean;
}

const OFF: GuideState = {
  active: false,
  target: null,
  pathState: null,
  pan: 0,
  aheadM: Infinity,
  targetM: null,
};

/**
 * Guide mode card: a start/stop button and one live line showing where the audio cue points.
 * The cue itself is sound (panned ticks), so this card never announces anything; the button
 * label is enough for screen readers.
 */
export function GuidePanel({ getRuntime, curtainEnabled }: GuidePanelProps) {
  const titleId = `${useId()}-guide`;
  const [state, setState] = useState<GuideState>(OFF);
  const [arDepth, setArDepth] = useState<ArDepthState>('unsupported');
  /** Shown over the camera during an ARCore session (WebXR DOM overlay). */
  const overlayRef = useRef<HTMLDivElement>(null);
  const arOn = arDepth === 'active' || arDepth === 'starting';

  useEffect(() => {
    // The runtime can be replaced (restart), so follow whichever one is current.
    let unsubscribe: (() => void) | null = null;
    let bound: DrishtiRuntime | null = null;
    const bind = (): void => {
      const runtime = getRuntime();
      setArDepth(runtime?.getArDepthState() ?? 'unsupported');
      if (runtime === bound) return;
      unsubscribe?.();
      bound = runtime;
      unsubscribe = runtime ? runtime.guide.subscribe(setState) : null;
      setState(runtime ? runtime.guide.getSnapshot() : OFF);
    };
    const first = window.setTimeout(bind, 0);
    const timer = window.setInterval(bind, 1000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
      unsubscribe?.();
    };
  }, [getRuntime]);

  const toggle = (): void => {
    const runtime = getRuntime();
    if (!runtime) return;
    if (state.active) runtime.stopGuide();
    else runtime.startGuide();
  };

  const toggleArDepth = (): void => {
    const runtime = getRuntime();
    if (!runtime) return;
    if (arDepth === 'active') {
      void runtime.stopArDepth().then(() => {
        setArDepth(runtime.getArDepthState());
      });
      return;
    }
    const overlay = overlayRef.current;
    if (!overlay) return;
    setArDepth('starting');
    void runtime.startArDepth(overlay).then(() => {
      setArDepth(runtime.getArDepthState());
    });
  };

  return (
    <>
      {/*
      ARCore session layer. In WebXR the DOM overlay is shown full screen and cannot scroll,
      so it holds only what is needed while walking: the cue line and two large buttons.
      The camera stays visible behind it.
    */}
      <div
        ref={overlayRef}
        role="dialog"
        aria-modal="true"
        aria-label="ARCore depth"
        hidden={!arOn}
        className="fixed inset-0 z-50 flex flex-col justify-between bg-[rgba(0,0,0,.35)] p-5 text-white"
      >
        <div className="rounded-[20px] bg-[rgba(0,0,0,.7)] p-4">
          <p className="m-0 font-mono text-[12px] tracking-[2px]">
            {arDepth === 'starting' ? 'ARCORE · STARTING…' : 'ARCORE DEPTH · ON'}
          </p>
          <p className="m-0 mt-2 text-[20px] leading-snug">
            {guideArrow(state)} {describeGuide(state)}
          </p>
        </div>
        <div className="flex flex-col gap-3">
          <button
            type="button"
            aria-pressed={state.active}
            onClick={toggle}
            className="min-h-16 rounded-full bg-white font-mono text-[16px] tracking-[2px] text-black"
          >
            {state.active ? 'STOP GUIDE' : 'START GUIDE'}
          </button>
          <button
            type="button"
            onClick={toggleArDepth}
            className="min-h-16 rounded-full border-2 border-white bg-[rgba(0,0,0,.7)] font-mono text-[16px] tracking-[2px] text-white"
          >
            STOP ARCORE
          </button>
        </div>
      </div>
      <section
        aria-labelledby={titleId}
        data-guide-state={state.active ? (state.pathState ?? 'STARTING') : 'OFF'}
        data-depth-source={arDepth === 'active' ? 'ARCORE' : 'CAMERA'}
        className="dv-card flex flex-col gap-3 rounded-[24px] p-4"
      >
        <div className="flex items-center gap-3">
          <span aria-hidden="true" className="w-6 text-center text-[22px] text-ink">
            {guideArrow(state)}
          </span>
          <div className="flex min-w-0 flex-1 flex-col">
            <h2
              id={titleId}
              className="m-0 font-mono text-[11px] font-normal tracking-[2px] text-ink-2"
            >
              GUIDE{state.active ? ' · ON' : ''}
            </h2>
            <p className="m-0 truncate text-[14px] text-ink">
              {curtainEnabled && !state.active
                ? 'Needs the camera: lift the parda first.'
                : describeGuide(state)}
            </p>
          </div>
          <button
            type="button"
            aria-pressed={state.active}
            disabled={curtainEnabled && !state.active}
            onClick={toggle}
            className="dv-recess min-h-11 rounded-full px-4 font-mono text-[11px] tracking-[1.5px] text-ink disabled:opacity-50"
          >
            {state.active ? 'STOP GUIDE' : 'START GUIDE'}
          </button>
        </div>
        <div className="flex items-center justify-between gap-2">
          <p className="m-0 text-[13px] text-ink-2">
            {arDepth === 'active'
              ? 'Distance: ARCore depth (measured) ✓'
              : 'Distance: camera estimate'}
          </p>
          {arDepth !== 'unsupported' && (
            <button
              type="button"
              aria-pressed={arDepth === 'active'}
              disabled={arDepth === 'starting' || (curtainEnabled && arDepth !== 'active')}
              onClick={toggleArDepth}
              className="dv-recess min-h-11 rounded-full px-4 font-mono text-[11px] tracking-[1.5px] text-ink disabled:opacity-50"
            >
              {arDepth === 'active'
                ? 'STOP ARCORE'
                : arDepth === 'starting'
                  ? 'STARTING…'
                  : 'USE ARCORE DEPTH'}
            </button>
          )}
        </div>
      </section>
    </>
  );
}
