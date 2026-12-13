import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import type { ProximityTier, SpatialSector } from '../../contracts';
import { countWords } from '../../engine/audio/brevity';
import { DotMatrix } from './DotMatrix';
import type { DotMessage } from './DotMatrix';
import { SCENES, answer, languageName } from './demoBrain';
import type { DemoReply, NeedsApp, Scene } from './demoBrain';
import { beep, speak, stopSpeaking } from './voice';

type Phase = 'idle' | 'hearing' | 'speaking' | 'declined' | 'alert' | 'after' | 'ignored';

/** Three starters; anything typed runs through the same real router. */
const SUGGESTIONS = [
  { text: 'Saamne kya hai?', lang: 'hi-Latn' },
  { text: 'முன்னால் என்ன இருக்கு?', lang: 'ta' },
  { text: 'Is the path clear?', lang: 'en' },
] as const;

const NEEDS_APP: Readonly<Record<NeedsApp, string>> = {
  reading: 'Reading notes and medicine needs the camera. Open the app to try it.',
  cloud: 'Naming things the detector does not know needs the camera. Open the app to try it.',
  memory: 'Memory questions use what the app has seen over time. Open the app to try it.',
};

const SOUND_KEY = 'dv.home.sound';
const ALERT = 'Car left, coming fast.';

// ─────────────── 28 × 5 level meter (the app's mic meter, inline) ───────────────

const COLUMNS = 28;
const ROWS = 5;
const TICK_MS = 110; // the alert flashes every 2 ticks ≈ 2.3 Hz, under 3 flashes/s

function level(phase: Phase, i: number, t: number): number {
  const wave = (speed: number) =>
    Math.max(
      1,
      Math.round(
        2.6 + 2.4 * Math.sin(i * 0.62 + t * 0.85 * speed) * Math.cos(i * 0.21 - t * 0.33 * speed),
      ),
    );
  if (phase === 'alert') return t % 4 < 2 ? ROWS : 0;
  if (phase === 'speaking') return wave(1);
  if (phase === 'hearing') return Math.min(4, wave(1.7));
  return 0;
}

function Meter({ phase, motion }: { phase: Phase; motion: boolean }) {
  const [tick, setTick] = useState(0);
  const live = motion && (phase === 'hearing' || phase === 'speaking' || phase === 'alert');
  useEffect(() => {
    if (!live) return;
    const id = window.setInterval(() => {
      setTick((t) => (t + 1) % 10000);
    }, TICK_MS);
    return () => {
      window.clearInterval(id);
    };
  }, [live]);
  const t = live ? tick : 0;
  const red = phase === 'alert';
  return (
    <div aria-hidden="true" className="flex h-[29px] shrink-0 items-end gap-[3px]">
      {Array.from({ length: COLUMNS }, (_, i) => {
        const lit = level(phase, i, t);
        return (
          <div key={i} className="flex flex-col-reverse gap-[3px]">
            {Array.from({ length: ROWS }, (_, r) => (
              <span
                key={r}
                className="block size-[3px] rounded-full"
                style={{
                  background:
                    r < lit ? (red ? '#D71921' : '#EDEDED') : r === 0 ? '#4a4a4a' : '#171717',
                }}
              />
            ))}
          </div>
        );
      })}
    </div>
  );
}

// ─────────────── Device bezel: scene switch, voice, zones ───────────────

const SECTORS: readonly { id: SpatialSector; name: string }[] = [
  { id: 'LEFT', name: 'Left' },
  { id: 'CENTER', name: 'Ahead' },
  { id: 'RIGHT', name: 'Right' },
];
const NEAR: Readonly<Record<ProximityTier, string>> = {
  CLOSE: 'close',
  MID: 'a few steps',
  FAR: 'far',
};

function SpeakerIcon({ on }: { on: boolean }) {
  return (
    <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none">
      <path d="M4 9v6h4l5 4V5L8 9H4z" fill="currentColor" />
      {on ? (
        <path
          d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
        />
      ) : (
        <path
          d="M16 9l5 6M21 9l-5 6"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
        />
      )}
    </svg>
  );
}

/** The bottom edge of the device: the app's three zones and what the example scene holds. */
function Zones({ scene }: { scene: Scene }) {
  return (
    <ul
      aria-label="What the camera sees in this example"
      className="m-0 grid list-none grid-cols-3 p-0"
    >
      {SECTORS.map((sector, i) => {
        const here = scene.objects.filter((o) => o.sector === sector.id);
        return (
          <li
            key={sector.id}
            className={`flex min-w-0 flex-col gap-0.5 px-3 py-3 sm:px-4 ${i > 0 ? 'border-l border-dashed border-[#333]' : ''}`}
          >
            <span className="font-mono text-[11px] text-screen-muted">{sector.name}</span>
            <span className="text-[14px] leading-snug text-screen-text">
              {here.length === 0
                ? 'Nothing'
                : here
                    .map(
                      (o) =>
                        `${o.count ? `${o.count} ${o.name.toLowerCase()}` : o.name}, ${NEAR[o.proximity]}`,
                    )
                    .join(' · ')}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

// ─────────────── The device ───────────────

function readSound(): boolean {
  try {
    return window.localStorage.getItem(SOUND_KEY) !== 'off';
  } catch {
    return true;
  }
}

/**
 * The hero: the app's dot screen running the app's real question pipeline against an example
 * scene. Every control sits on the device itself; below it are only the status, one question
 * box and three suggestions.
 */
export function HeroScreen({ motion }: { motion: boolean }) {
  const [phase, setPhase] = useState<Phase>('idle');
  const [question, setQuestion] = useState('');
  const [reply, setReply] = useState<DemoReply | null>(null);
  const [scene, setScene] = useState<Scene>(SCENES[0] as Scene);
  const [curtain, setCurtain] = useState(false);
  const [sound, setSoundState] = useState(readSound);
  const [draft, setDraft] = useState('');
  const [announce, setAnnounce] = useState('');
  const timers = useRef<number[]>([]);
  const run = useRef(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const clear = useCallback(() => {
    timers.current.forEach((id) => {
      window.clearTimeout(id);
    });
    timers.current = [];
  }, []);
  useEffect(
    () => () => {
      clear();
      stopSpeaking();
    },
    [clear],
  );

  // Alt + A jumps to the question box, the same shortcut as the app's Ask.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyA') {
        e.preventDefault();
        inputRef.current?.focus();
      }
      // Esc silences whatever is speaking.
      if (e.key === 'Escape') stopSpeaking();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  const setSound = (on: boolean): void => {
    setSoundState(on);
    if (!on) stopSpeaking();
    try {
      window.localStorage.setItem(SOUND_KEY, on ? 'on' : 'off');
    } catch {
      // Private mode: lasts for this visit.
    }
  };

  const at = (ms: number, fn: () => void): void => {
    timers.current.push(window.setTimeout(fn, ms));
  };

  /** Finish a turn: silent again, then back to idle. Ignores a superseded turn. */
  const settle = (id: number, then: Phase = 'after'): void => {
    if (id !== run.current) return;
    setPhase(then);
    at(3500, () => {
      if (id === run.current) setPhase('idle');
    });
  };

  const ask = (raw: string): void => {
    const q = raw.trim();
    if (q === '') return;
    clear();
    stopSpeaking();
    const id = ++run.current;
    const r = answer(q, scene, curtain);
    setDraft('');
    setQuestion(q);
    setReply(r);
    setAnnounce('');
    setPhase('hearing');

    at(900, () => {
      if (r.kind === 'silent') {
        settle(id, 'ignored');
        setAnnounce('No reply. Thanks and okays stay silent.');
        return;
      }
      if (r.kind === 'needs-app') {
        setPhase('declined');
        setAnnounce(NEEDS_APP[r.reason]);
        at(4500, () => {
          if (id === run.current) setPhase('idle');
        });
        return;
      }
      if (r.kind === 'curtain') setCurtain(r.curtain);
      setPhase('speaking');
      if (sound) {
        void speak(r.text, r.language).then(() => {
          settle(id);
        });
      } else {
        setAnnounce(r.text);
        at(Math.max(2200, countWords(r.text) * 380), () => {
          settle(id);
        });
      }
    });
  };

  const onSubmit = (e: FormEvent): void => {
    e.preventDefault();
    ask(draft);
  };

  const carComing = (): void => {
    clear();
    stopSpeaking();
    const id = ++run.current;
    setReply(null);
    setPhase('alert');
    setAnnounce(sound ? '' : ALERT);
    if (sound) {
      void beep()
        .then(() => speak(ALERT, 'en-IN'))
        .then(() => {
          settle(id);
        });
    } else {
      at(2600, () => {
        settle(id);
      });
    }
  };

  // What the dot screen shows. Stable objects, so the screen only sweeps on real changes.
  const shown = useMemo<DotMessage>(() => {
    if (phase === 'alert') return { text: 'CAR LEFT, COMING FAST', tone: 'red' };
    if (phase === 'hearing') return { text: question, tone: 'dim' };
    if (phase === 'declined') return { text: 'OPEN THE APP', tone: 'dim' };
    if (phase === 'speaking' && reply && (reply.kind === 'answer' || reply.kind === 'curtain')) {
      return { text: reply.text };
    }
    return { text: 'ASK ME', tone: 'dim' };
  }, [phase, question, reply]);

  const spoken = reply && (reply.kind === 'answer' || reply.kind === 'curtain') ? reply : null;
  let status = 'Silent';
  if (phase === 'hearing' && reply) status = `Heard ${languageName(reply.language)}`;
  if (phase === 'speaking' && spoken) {
    status = `Speaking · ${countWords(spoken.text)} words · ${languageName(spoken.language)}`;
  }
  if (phase === 'declined' && reply?.kind === 'needs-app') status = NEEDS_APP[reply.reason];
  if (phase === 'alert') status = 'Alert · 880 Hz tone · nobody asked';
  if (phase === 'after') status = 'Silent again after 85 ms';
  if (phase === 'ignored') status = 'No reply · thanks and okays stay silent';
  const english =
    phase === 'speaking' && spoken && spoken.language !== 'en-IN' ? spoken.english : '';

  return (
    <div className="flex flex-col gap-5">
      {/* ─── The device ─── */}
      <div className="overflow-hidden rounded-[26px] border border-[#262626] bg-[#0a0a0a]">
        <div className="flex items-center justify-between gap-3 px-2.5 py-2 sm:px-3">
          <div role="radiogroup" aria-label="Example scene" className="flex gap-1">
            {SCENES.map((s) => {
              const on = s.id === scene.id;
              return (
                <button
                  key={s.id}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => {
                    setScene(s);
                  }}
                  className={`min-h-11 rounded-full px-3 text-[14px] whitespace-nowrap transition-colors sm:px-4 ${
                    on
                      ? 'bg-[#1f1f1f] font-medium text-screen-text'
                      : 'text-screen-muted hover:text-screen-text'
                  }`}
                >
                  {s.name}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={sound}
            aria-label="Voice"
            title={sound ? 'Voice on' : 'Voice off'}
            onClick={() => {
              setSound(!sound);
            }}
            className={`flex size-11 shrink-0 items-center justify-center rounded-full transition-colors ${
              sound ? 'text-screen-text hover:bg-[#1f1f1f]' : 'text-[#8a8a8a] hover:bg-[#1f1f1f]'
            }`}
          >
            <SpeakerIcon on={sound} />
          </button>
        </div>

        <div className="relative mx-2.5 overflow-hidden rounded-[18px] border border-[#1f1f1f] shadow-[inset_0_2px_14px_rgba(0,0,0,.8)] sm:mx-3">
          <DotMatrix
            messages={[shown]}
            motion={motion}
            pitch={6}
            compactPitch={4}
            fill={0.74}
            className="h-[clamp(230px,40vh,420px)] w-full bg-[#0E0E0E]"
          />
          <div aria-hidden="true" className="pointer-events-none absolute inset-3.5">
            <span className="absolute top-0 left-0 size-4 border-t-2 border-l-2 border-[#5a5a5a]" />
            <span className="absolute top-0 right-0 size-4 border-t-2 border-r-2 border-[#5a5a5a]" />
            <span className="absolute bottom-0 left-0 size-4 border-b-2 border-l-2 border-[#5a5a5a]" />
            <span className="absolute right-0 bottom-0 size-4 border-r-2 border-b-2 border-[#5a5a5a]" />
          </div>
          {curtain && (
            <div className="dv-stripes absolute inset-0 flex flex-col items-center justify-center gap-3 opacity-95">
              <p className="m-0 rounded-full bg-black/80 px-4 py-2 font-mono text-[13px] text-screen-text">
                Parda on · the camera view is covered
              </p>
              <button
                type="button"
                onClick={() => {
                  setCurtain(false);
                }}
                className="dv-press min-h-11 rounded-full border border-[#5a5a5a] bg-black/80 px-4 text-[15px] text-screen-text hover:border-screen-text"
              >
                Lift the curtain
              </button>
            </div>
          )}
        </div>

        <Zones scene={scene} />
      </div>

      {/* ─── Status ─── */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
        <div className="flex min-w-0 flex-1 items-start gap-4">
          <Meter phase={phase} motion={motion} />
          <div className="flex min-w-0 flex-1 flex-col gap-1 pt-1.5">
            <p className="m-0 font-mono text-[13px] text-screen-muted">{status}</p>
            {english && <p className="m-0 text-[15px] text-screen-text">In English: {english}</p>}
          </div>
        </div>
        <button
          type="button"
          aria-pressed={phase === 'alert'}
          onClick={carComing}
          className={`dv-press inline-flex min-h-11 shrink-0 items-center self-start rounded-full border px-4 text-[15px] transition-colors ${
            phase === 'alert'
              ? 'border-red-strong bg-red-strong text-white'
              : 'border-[#D71921] bg-transparent text-[#FF8A8D] hover:bg-[#D71921]/15'
          }`}
        >
          Bring a car close
          {sound && <span className="sr-only"> (plays a tone)</span>}
        </button>
      </div>

      {/* ─── Ask ─── */}
      <form onSubmit={onSubmit} className="flex flex-col gap-3">
        <label htmlFor="ask-input" className="sr-only">
          Ask a question in any language
        </label>
        <div className="flex items-center gap-2 rounded-full border border-[#3a3a3a] bg-[#161616] p-1.5 pl-5 transition-colors focus-within:border-screen-text">
          <input
            ref={inputRef}
            id="ask-input"
            type="text"
            value={draft}
            maxLength={140}
            autoComplete="off"
            enterKeyHint="send"
            placeholder="Ask anything, in any language"
            onChange={(e) => {
              setDraft(e.target.value);
            }}
            className="min-h-11 min-w-0 flex-1 border-0 bg-transparent text-[17px] text-screen-text outline-none placeholder:text-[#8a8a8a]"
          />
          <kbd className="hidden shrink-0 rounded-[6px] border border-[#3a3a3a] px-1.5 py-0.5 font-mono text-[12px] text-screen-muted [@media(hover:hover)]:inline">
            Alt A
          </kbd>
          <button
            type="submit"
            aria-label="Ask"
            disabled={draft.trim() === ''}
            className="dv-disc dv-press flex size-11 shrink-0 items-center justify-center rounded-full text-ink disabled:opacity-40"
          >
            <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none">
              <path
                d="M5 12h13M13 6l6 6-6 6"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-x-1 pl-2 text-[15px]">
          <span className="pr-2 text-screen-muted">Try</span>
          {SUGGESTIONS.map((s) => (
            <button
              key={s.text}
              type="button"
              lang={s.lang}
              onClick={() => {
                ask(s.text);
              }}
              className="min-h-11 rounded-full px-2.5 text-screen-text underline decoration-[#4a4a4a] underline-offset-4 transition-colors hover:decoration-screen-text"
            >
              {s.text}
            </button>
          ))}
        </div>
      </form>

      <p className="sr-only" aria-live="polite">
        {announce}
      </p>
    </div>
  );
}
