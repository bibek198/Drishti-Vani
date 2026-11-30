import { useEffect, useState } from 'react';
import type { MicStatus, SystemState } from '../../contracts';
import type { SpeechMode } from '../../engine/runtime';

export interface MicMeterProps {
  systemState: SystemState;
  /** Live partial words (non-empty = the user is speaking / Wispr Flow is typing). */
  interim: string;
  mic: MicStatus;
  speechEngine: SpeechMode;
  curtainEnabled: boolean;
}

type MeterMode = 'alert' | 'speaking' | 'hearing' | 'listening' | 'idle';

const COLUMNS = 28;
const ROWS = 5;
/** Frame interval from the design (≈ 9 fps). Alert flashes every 2 ticks: ≈ 2.3 Hz (< 3/s). */
const TICK_MS = 110;

const RED = '#D71921';
const DOT_ON = '#EDEDED';
const DOT_BASE = '#3a3a3a';
const DOT_OFF = '#222';

function usePrefersReducedMotion(): boolean {
  const query = '(prefers-reduced-motion: reduce)';
  const [reduced, setReduced] = useState(
    () => typeof window !== 'undefined' && window.matchMedia(query).matches,
  );
  useEffect(() => {
    const mql = window.matchMedia(query);
    const onChange = (): void => {
      setReduced(mql.matches);
    };
    onChange();
    mql.addEventListener('change', onChange);
    return () => {
      mql.removeEventListener('change', onChange);
    };
  }, []);
  return reduced;
}

function wave(i: number, t: number, speed: number): number {
  return Math.max(
    1,
    Math.round(
      2.6 + 2.4 * Math.sin(i * 0.62 + t * 0.85 * speed) * Math.cos(i * 0.21 - t * 0.33 * speed),
    ),
  );
}

/** Lit dots (0–5) for column `i` at tick `t`. */
function columnLevel(mode: MeterMode, i: number, t: number): number {
  switch (mode) {
    case 'alert':
      return t % 4 < 2 ? ROWS : 0;
    case 'speaking':
      return wave(i, t, 1);
    case 'hearing':
      return Math.min(4, wave(i, t, 1.7));
    case 'listening':
      return Math.sin(i * 1.37 + t * 0.45) > 0.55 ? 2 : 1;
    case 'idle':
      return 0;
  }
}

/**
 * The design's mic card: a dark inset bar with a 28 × 5 dot-matrix level meter and the live
 * speech state. Animates only while something is happening; static under reduced motion.
 */
export function MicMeter({
  systemState,
  interim,
  mic,
  speechEngine,
  curtainEnabled,
}: MicMeterProps) {
  const reducedMotion = usePrefersReducedMotion();

  let mode: MeterMode;
  let label: string;
  if (systemState === 'STATE_EMERGENCY') {
    mode = 'alert';
    label = 'ALERT · 880 HZ';
  } else if (systemState === 'STATE_SPEAKING') {
    mode = 'speaking';
    label = 'SPEAKING';
  } else if (interim.trim() !== '') {
    mode = 'hearing';
    label = 'HEARING';
  } else if (mic.listening) {
    mode = 'listening';
    label = 'LISTENING';
  } else if (mic.error) {
    mode = 'idle';
    label = 'MIC BLOCKED';
  } else if (curtainEnabled) {
    mode = 'idle';
    label = 'PARDA · MIC ON';
  } else {
    mode = 'idle';
    label = speechEngine === 'WISPR_FLOW_DESKTOP' ? 'WISPR · READY' : 'WEB SPEECH · READY';
  }

  const animating = mode !== 'idle' && !reducedMotion;
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!animating) return;
    const id = window.setInterval(() => {
      setTick((t) => (t + 1) % 10000);
    }, TICK_MS);
    return () => {
      window.clearInterval(id);
    };
  }, [animating]);

  // Reduced motion: a fixed frame (alert shows steady full red rather than flashing).
  const t = animating ? tick : 0;
  const alert = mode === 'alert';

  return (
    <div className="dv-card flex items-center gap-3.5 rounded-[28px] p-[10px]">
      <div className="flex min-w-0 flex-1 items-center gap-3 rounded-[20px] bg-[#0E0E0E] px-4 py-3.5 text-screen-text shadow-[inset_0_2px_8px_rgba(0,0,0,.6)] sm:gap-4 sm:px-5">
        <div className="font-mono text-[11px] tracking-[1.5px] whitespace-nowrap text-screen-muted">
          MIC
        </div>
        <div
          aria-hidden="true"
          className="flex h-[41px] min-w-0 flex-1 items-end justify-between overflow-hidden"
        >
          {Array.from({ length: COLUMNS }, (_, i) => {
            const level = columnLevel(mode, i, t);
            return (
              <div key={i} className="flex flex-none flex-col-reverse gap-1">
                {Array.from({ length: ROWS }, (_, r) => {
                  const on = r < level;
                  const base = !on && r === 0 && mode === 'idle';
                  const style = {
                    background: on ? (alert ? RED : DOT_ON) : base ? DOT_BASE : DOT_OFF,
                    boxShadow: on
                      ? alert
                        ? `0 0 6px ${RED}`
                        : '0 0 5px rgba(255,255,255,.45)'
                      : 'none',
                  };
                  return <span key={r} className="block size-[5px] rounded-full" style={style} />;
                })}
              </div>
            );
          })}
        </div>
        <div className="min-w-[128px] text-right font-mono text-[11px] tracking-[1.5px] whitespace-nowrap text-screen-text">
          {label}
        </div>
      </div>
    </div>
  );
}
