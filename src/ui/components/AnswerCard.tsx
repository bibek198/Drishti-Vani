import type { ReactNode } from 'react';
import type { AnswerView } from '../types';
import {
  AlertIcon,
  ClockIcon,
  CloudIcon,
  CpuIcon,
  KeyIcon,
  MicIcon,
  ShieldLockIcon,
} from './icons';

export interface AnswerCardProps {
  view: AnswerView;
}

const EXAMPLES = ['Samne kya hai?', 'Bottle kahan hai?', 'Rasta saaf hai?'] as const;

type StatusKind = 'init' | 'idle' | 'hearing' | 'processing' | 'speaking' | 'emergency' | 'curtain';

function Wave({ fast = false, className }: { fast?: boolean; className: string }) {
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
  if (view.speechEngine === 'WISPR_FLOW_DESKTOP') return 'Ready · dictate with Wispr Flow';
  if (view.mic.listening) return 'Listening hands-free';
  return 'Ready · tap Ask to speak';
}

interface StatusContent {
  visual: ReactNode;
  label: string;
  hint: string | null;
  tone: string;
}

function statusContent(kind: StatusKind, view: AnswerView): StatusContent {
  const soundHint = view.audioUnlocked ? null : 'Tap anywhere once to turn on sound';
  switch (kind) {
    case 'init':
      return {
        visual: <span aria-hidden="true" className="dv-spinner" />,
        label: 'Starting up…',
        hint: soundHint,
        tone: 'text-fg',
      };
    case 'hearing':
      return {
        visual: <Wave fast className="text-accent-text" />,
        label: 'Hearing you…',
        hint: null,
        tone: 'text-fg',
      };
    case 'processing':
      return {
        visual: <Wave className="text-accent-text" />,
        label: 'Thinking…',
        hint: null,
        tone: 'text-fg',
      };
    case 'speaking':
      return {
        visual: (
          <span
            aria-hidden="true"
            className="dv-pulse text-speaking bg-surface-2 flex size-9 items-center justify-center rounded-pill"
          >
            <Wave className="text-speaking" />
          </span>
        ),
        label: 'Speaking',
        hint: 'Speak or tap Ask to interrupt',
        tone: 'text-fg',
      };
    case 'emergency':
      return {
        visual: (
          <span
            aria-hidden="true"
            className="bg-danger-deep flex size-9 items-center justify-center rounded-pill text-white"
          >
            <AlertIcon size={20} />
          </span>
        ),
        label: 'Hazard alert',
        hint: null,
        tone: 'text-danger-text',
      };
    case 'curtain':
      return {
        visual: (
          <span
            aria-hidden="true"
            className="bg-success-soft text-success-text flex size-9 items-center justify-center rounded-pill"
          >
            <ShieldLockIcon size={20} />
          </span>
        ),
        label: 'Parda on · camera hidden · still listening',
        hint: null,
        tone: 'text-fg',
      };
    case 'idle':
      return {
        visual: (
          <span aria-hidden="true" className="flex size-9 items-center justify-center">
            <span className="dv-breathe bg-success block size-3 rounded-pill" />
          </span>
        ),
        label: idleLabel(view),
        hint: soundHint,
        tone: 'text-fg',
      };
  }
}

function inputBadge(view: AnswerView): string | null {
  const { inputMethod, source } = view;
  if (inputMethod === 'DICTATION' || (source === 'WISPR_FLOW_DESKTOP' && inputMethod !== 'TYPED')) {
    return 'via Wispr Flow';
  }
  if (inputMethod === 'TYPED') return 'typed';
  if (inputMethod === 'SPEECH') return 'via microphone';
  if (inputMethod === 'SIMULATOR' || source === 'EVALUATOR_HUD_SIMULATOR') return 'test bench';
  return null;
}

function Notice({
  tone,
  icon,
  children,
}: {
  tone: 'info' | 'accent';
  icon: ReactNode;
  children: ReactNode;
}) {
  const cls =
    tone === 'info'
      ? 'bg-info-soft text-info-text border-info-text/30'
      : 'bg-accent-soft text-accent-text border-accent-border';
  return (
    <div className={`flex items-start gap-3 rounded-lg border px-4 py-3 ${cls}`}>
      <span aria-hidden="true" className="mt-0.5 shrink-0">
        {icon}
      </span>
      <div className="min-w-0 text-[16px] leading-snug">{children}</div>
    </div>
  );
}

function MetricPill({ id, children }: { id: string; children: ReactNode }) {
  return (
    <span
      id={id}
      className="bg-surface-2 border-line text-fg-secondary inline-flex min-h-8 items-center gap-1.5 rounded-pill border px-3 py-1 text-[14px] font-medium"
    >
      {children}
    </span>
  );
}

/**
 * The answer hero: live status, what the user asked, and the spoken reply in large type.
 * The status row is the single polite live region for state changes.
 */
export function AnswerCard({ view }: AnswerCardProps) {
  const kind = statusKind(view);
  const status = statusContent(kind, view);
  const interim = view.interim.trim();
  const hasQuery = view.query.trim() !== '';
  const busy = kind === 'processing' || kind === 'speaking';
  const showRejected = view.rejected !== null && !busy;
  const keyMissing = view.cloudError === 'API_KEY_INVALID' && !view.cloudConfigured;
  const badge = inputBadge(view);
  const wisprBadge = badge === 'via Wispr Flow';

  return (
    <section aria-label="Answer" className="dv-card flex flex-col gap-5 rounded-xl p-5 lg:p-6">
      <div aria-live="polite" aria-atomic="true">
        <div
          id="status-pill"
          role="status"
          data-state={view.systemState}
          className="flex min-h-12 items-center gap-3"
        >
          <span className="flex size-9 shrink-0 items-center justify-center">{status.visual}</span>
          <span className="flex min-w-0 flex-col">
            <span className={`text-[18px] leading-tight font-semibold ${status.tone}`}>
              {status.label}
            </span>
            {status.hint && (
              <span className="text-fg-secondary mt-0.5 text-[16px] leading-snug">
                {status.hint}
              </span>
            )}
          </span>
        </div>
      </div>

      {interim !== '' && (
        <p
          aria-hidden="true"
          className="text-fg-secondary text-[24px] leading-snug break-words italic lg:text-[28px]"
        >
          {interim}
        </p>
      )}

      {showRejected && view.rejected && (
        <Notice tone="info" icon={<MicIcon size={20} />}>
          <p className="font-semibold">
            Heard “{view.rejected.transcript}” — that&apos;s not a question I know.
          </p>
          <p className="mt-1">Try: {EXAMPLES.join(' · ')}</p>
        </Notice>
      )}

      {keyMissing && (
        <Notice tone="accent" icon={<KeyIcon size={20} />}>
          <p className="font-semibold">Gemini key not set — cloud reading is off</p>
        </Notice>
      )}
      {!view.online && (
        <Notice tone="info" icon={<CloudIcon size={20} />}>
          <p className="font-semibold">Offline — cloud reading paused</p>
        </Notice>
      )}

      {hasQuery ? (
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <div className="text-fg-secondary flex flex-wrap items-center gap-2 text-[14px] font-medium">
              <MicIcon size={16} />
              <span>You asked</span>
              {badge && (
                <span
                  className={`inline-flex items-center rounded-pill border px-2.5 py-0.5 text-[14px] font-semibold ${
                    wisprBadge
                      ? 'bg-accent-soft text-accent-text border-accent-border'
                      : 'bg-surface-2 text-fg-secondary border-line'
                  }`}
                >
                  {badge}
                </span>
              )}
            </div>
            <p
              id="transcript-query"
              className="text-accent-text text-[20px] leading-snug font-semibold break-words lg:text-[22px]"
            >
              {view.query}
            </p>
          </div>
          {view.response.trim() !== '' ? (
            <p
              id="transcript-response"
              className="text-fg text-[28px] leading-[1.2] font-bold break-words lg:text-[34px]"
            >
              {view.response}
            </p>
          ) : (
            <p id="transcript-response" className="text-fg-secondary text-[18px] leading-snug">
              {kind === 'processing' ? 'Thinking…' : '(silent acknowledgement)'}
            </p>
          )}
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          <p className="text-fg text-[28px] leading-[1.2] font-bold">
            Ask me what&apos;s around you
          </p>
          <ul aria-label="Example questions" className="flex flex-wrap gap-2">
            {EXAMPLES.map((q) => (
              <li
                key={q}
                className="bg-surface-2 border-line text-fg rounded-pill border px-3.5 py-1.5 text-[16px] font-medium"
              >
                {q}
              </li>
            ))}
          </ul>
          <p className="text-fg-secondary text-[16px] leading-snug">
            {view.speechEngine === 'WISPR_FLOW_DESKTOP'
              ? 'Hold your Wispr Flow key and speak — it types into the Ask field below.'
              : 'Tap Ask and speak, in Hindi, Gujarati or English.'}
          </p>
          <p id="transcript-query" hidden />
          <p id="transcript-response" hidden />
        </div>
      )}

      <div className="border-line flex flex-wrap gap-2 border-t pt-4">
        <MetricPill id="metric-latency">
          <ClockIcon size={16} />
          <span>{Math.round(view.latencyMs)} ms</span>
        </MetricPill>
        <MetricPill id="metric-path">
          {view.path === 'GEMINI_VLM' ? <CloudIcon size={16} /> : <CpuIcon size={16} />}
          <span>
            {view.path === 'GEMINI_VLM'
              ? 'Gemini cloud'
              : view.path === 'SIMULATOR'
                ? 'Test bench → on-device'
                : 'On-device'}
          </span>
          {keyMissing && (
            <span className="bg-accent-soft text-accent-text border-accent-border ml-1 inline-flex items-center gap-1 rounded-pill border px-2 py-0.5 text-[14px] font-semibold">
              <KeyIcon size={14} />
              GEMINI KEY NOT SET
            </span>
          )}
        </MetricPill>
      </div>
    </section>
  );
}
