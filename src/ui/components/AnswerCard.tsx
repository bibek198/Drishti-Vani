import type { ReactNode } from 'react';
import type { AnswerView } from '../types';
import { CloudIcon, KeyIcon, MicIcon } from './icons';

export interface AnswerCardProps {
  view: AnswerView;
  /** The Wispr Flow dictation field, rendered inside the card (design: recessed input pill). */
  children?: ReactNode;
}

const EXAMPLES = ['Samne kya hai?', 'Bottle kahan hai?', 'Rasta saaf hai?'] as const;

type StatusKind = 'init' | 'idle' | 'hearing' | 'processing' | 'speaking' | 'emergency' | 'curtain';

const MONO_LABEL = 'font-mono text-[11px] tracking-[2px] text-ink-2';
const PILL =
  'dv-recess inline-flex items-center gap-1.5 rounded-full px-3 py-[7px] font-mono text-[11px] tracking-[1.5px] text-ink uppercase';

function Wave({ fast = false, className = '' }: { fast?: boolean; className?: string }) {
  return (
    <span aria-hidden="true" className={`dv-wave ${fast ? 'dv-wave-fast' : ''} ${className}`}>
      <span />
      <span />
      <span />
      <span />
      <span />
    </span>
  );
}

function statusKind(view: AnswerView): StatusKind {
  switch (view.systemState) {
    case 'STATE_INITIALIZING':
      return 'init';
    case 'STATE_EMERGENCY':
      return 'emergency';
    case 'STATE_CURTAIN':
      return 'curtain';
    default:
      break;
  }
  if (view.interim.trim() !== '') return 'hearing';
  if (view.systemState === 'STATE_PROCESSING') return 'processing';
  if (view.systemState === 'STATE_SPEAKING') return 'speaking';
  return 'idle';
}

function idleLabel(view: AnswerView): string {
  if (!view.mic.listening) return 'Press Ask, then speak with Wispr Flow';
  return view.speechEngine === 'WISPR_FLOW_MOBILE'
    ? 'Ready · speak with the Wispr Flow bubble'
    : 'Ready · hold the Wispr Flow hotkey';
}

interface StatusContent {
  word: string;
  dot: string;
  label: string;
}

function statusContent(kind: StatusKind, view: AnswerView): StatusContent {
  switch (kind) {
    case 'init':
      return { word: 'STARTING', dot: 'bg-ink-2', label: 'Starting up…' };
    case 'hearing':
      return { word: 'HEARING', dot: 'bg-ink', label: 'Hearing you…' };
    case 'processing':
      return { word: 'THINKING', dot: 'bg-ink', label: 'Thinking…' };
    case 'speaking':
      return { word: 'SPEAKING', dot: 'bg-ink', label: 'Speaking — speak or tap Ask to interrupt' };
    case 'emergency':
      return { word: 'ALERT', dot: 'bg-red', label: 'Hazard alert' };
    case 'curtain':
      return {
        word: 'PARDA',
        dot: 'bg-[#8a8a87]',
        label: 'Parda on · camera hidden · still listening',
      };
    case 'idle':
      return { word: 'IDLE', dot: 'bg-ink', label: idleLabel(view) };
  }
}

function inputBadge(view: AnswerView): string | null {
  const { inputMethod, source } = view;
  const wisprSource = source === 'WISPR_FLOW_DESKTOP' || source === 'WISPR_FLOW_MOBILE';
  if (inputMethod === 'DICTATION' || (wisprSource && inputMethod !== 'TYPED')) {
    return 'VIA WISPR FLOW';
  }
  if (inputMethod === 'TYPED') return 'TYPED';
  if (inputMethod === 'SIMULATOR' || source === 'EVALUATOR_HUD_SIMULATOR') return 'TEST BENCH';
  return null;
}

function pathLabel(view: AnswerView): string {
  if (view.path === 'GEMINI_VLM') return 'CLOUD · GEMINI';
  if (view.path === 'SIMULATOR') return 'SIMULATOR → EDGE BUFFER';
  return 'EDGE BUFFER';
}

/** The design's 40px disc that leads each transcript row. */
function RowDisc({ dark = false, children }: { dark?: boolean; children: ReactNode }) {
  return (
    <span
      aria-hidden="true"
      className={`${dark ? 'dv-disc-dk' : 'dv-disc text-ink'} flex size-10 flex-none items-center justify-center rounded-full`}
    >
      {children}
    </span>
  );
}

/**
 * The speech transcript card: live status, what the user asked, and the spoken reply in large
 * type, with the Wispr Flow input pill at the bottom. The status line is the single polite live
 * region for state changes.
 */
export function AnswerCard({ view, children }: AnswerCardProps) {
  const kind = statusKind(view);
  const status = statusContent(kind, view);
  const interim = view.interim.trim();
  const hasQuery = view.query.trim() !== '';
  const hasResponse = view.response.trim() !== '';
  const busy = kind === 'processing' || kind === 'speaking';
  const showRejected = view.rejected !== null && !busy;
  const keyMissing = view.cloudError === 'API_KEY_INVALID' && !view.cloudConfigured;
  const hazard = view.systemState === 'STATE_EMERGENCY';
  const cloudAnswer = view.path === 'GEMINI_VLM';
  const badge = inputBadge(view);
  const soundHint = view.audioUnlocked ? null : 'Tap anywhere once to turn on sound';
  const wispr = view.speechEngine === 'WISPR_FLOW_DESKTOP';

  return (
    <section
      aria-label="Speech transcript"
      className={`dv-card dv-t flex flex-col gap-[18px] rounded-[28px] p-[22px] ${
        hazard ? 'outline-[1.5px] -outline-offset-[1.5px] outline-[#D71921] outline-solid' : ''
      }`}
    >
      <div aria-live="polite" aria-atomic="true">
        <div
          id="status-pill"
          role="status"
          data-state={view.systemState}
          className="flex flex-col gap-1"
        >
          <span className={`flex items-center gap-2 ${MONO_LABEL}`}>
            <span
              aria-hidden="true"
              className={`dv-blink size-[7px] flex-none rounded-full ${status.dot}`}
            />
            <span>STATUS · {status.word}</span>
          </span>
          {kind === 'idle' ? (
            <span className="sr-only">{status.label}</span>
          ) : (
            <span
              className={`text-[14px] leading-snug ${kind === 'emergency' ? 'text-red-text font-semibold' : 'text-ink'}`}
            >
              {status.label}
            </span>
          )}
          {soundHint && (kind === 'idle' || kind === 'init') && (
            <span className="text-ink-2 text-[14px] leading-snug">{soundHint}</span>
          )}
        </div>
      </div>

      {interim !== '' && (
        <div aria-hidden="true" className="flex flex-col gap-1.5">
          <span className={`flex items-center gap-2.5 ${MONO_LABEL}`}>
            <Wave fast className="text-ink h-4" />
            HEARING YOU…
          </span>
          <p className="font-dot text-ink-2 text-[28px] leading-[1.1] font-black break-words">
            {interim}
          </p>
        </div>
      )}

      {showRejected && view.rejected && (
        <div className="dv-recess flex flex-col gap-2.5 rounded-[18px] px-4 py-3.5">
          <p className="text-ink font-mono text-[11px] leading-[1.5] tracking-[1.5px]">
            HEARD “<span className="normal-case">{view.rejected.transcript}</span>” — NOT A QUESTION
            I KNOW
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <span className={MONO_LABEL}>TRY</span>
            <ul aria-label="Example questions" className="flex flex-wrap gap-2">
              {EXAMPLES.map((q) => (
                <li
                  key={q}
                  className="bg-card text-ink rounded-full px-3 py-1.5 text-[14px] font-medium shadow-[0_1px_2px_rgba(0,0,0,0.12)]"
                >
                  {q}
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {(keyMissing || !view.online) && (
        <div className="flex flex-wrap gap-2">
          {keyMissing && (
            <span className={PILL}>
              <KeyIcon size={14} />
              CLOUD PROXY OFF · CLOUD READING OFF
            </span>
          )}
          {!view.online && (
            <span className={PILL}>
              <CloudIcon size={14} />
              OFFLINE · CLOUD READING PAUSED
            </span>
          )}
        </div>
      )}

      {hasQuery ? (
        <>
          <div className="flex items-start gap-3.5">
            <RowDisc>
              <MicIcon size={18} strokeWidth={1.7} />
            </RowDisc>
            <div className="flex min-w-0 flex-col gap-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className={MONO_LABEL}>YOU ASKED</span>
                {badge && (
                  <span className="dv-recess text-ink rounded-full px-2.5 py-[3px] font-mono text-[10px] tracking-[1.5px]">
                    {badge}
                  </span>
                )}
              </div>
              <p
                id="transcript-query"
                className="font-dot text-ink text-[28px] leading-[1.1] font-black break-words"
              >
                {view.query}
              </p>
            </div>
          </div>

          <div aria-hidden="true" className="h-0 border-t border-dashed border-[#c9c9c5]" />

          <div className="flex items-start gap-3.5">
            <RowDisc dark>
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                aria-hidden="true"
                className={hazard ? 'text-red' : 'text-screen-text'}
              >
                <path d="M4 10v4M8 7v10M12 4v16M16 7v10M20 10v4" />
              </svg>
            </RowDisc>
            <div className="flex min-w-0 flex-col gap-1.5">
              <span
                className={`font-mono text-[11px] tracking-[2px] ${hazard ? 'text-red-text' : 'text-ink-2'}`}
              >
                {hazard ? '● HAZARD · DRISHTI-VANI' : 'DRISHTI-VANI'}
              </span>
              {hasResponse ? (
                <p
                  id="transcript-response"
                  className={`text-[28px] leading-[1.25] font-medium break-words ${
                    hazard ? 'text-red-strong' : cloudAnswer ? 'text-ink-2' : 'text-ink'
                  }`}
                >
                  {view.response}
                </p>
              ) : (
                <p
                  id="transcript-response"
                  className="text-ink-2 flex items-center gap-2.5 text-[18px] leading-snug"
                >
                  {kind === 'processing' && <Wave className="text-ink h-4" />}
                  {kind === 'processing' ? 'Thinking…' : '(silent acknowledgement)'}
                </p>
              )}
            </div>
          </div>
        </>
      ) : (
        interim === '' && (
          <div className="flex flex-col gap-2.5">
            <p className="font-dot text-ink text-[38px] leading-[1.05] font-black tracking-[1px]">
              SYSTEM SILENT.
            </p>
            <p className="text-ink text-[18px]">Listening for queries…</p>
            <p className="text-ink-2 text-[14px]">
              {wispr
                ? 'Hold your Wispr Flow key and speak — or type below'
                : 'Tap Ask and speak in Hindi, Gujarati or English'}
            </p>
          </div>
        )
      )}

      {!hasQuery && (
        <>
          <p id="transcript-query" hidden />
          <p id="transcript-response" hidden />
        </>
      )}

      <div className={`${hasQuery ? 'flex' : 'hidden'} flex-wrap gap-2 sm:pl-[54px]`}>
        <span id="metric-latency" className={PILL}>
          {Math.round(view.latencyMs)} MS
        </span>
        <span id="metric-path" className={PILL}>
          {pathLabel(view)}
          {keyMissing && ' · CLOUD PROXY OFF'}
        </span>
      </div>

      {children}
    </section>
  );
}
