import type { ReactNode } from 'react';
import type { ResolutionPath, SystemState } from '../../contracts';
import { ClockIcon, CloudIcon, CpuIcon, KeyIcon, MicIcon, WaveformIcon } from './icons';

interface TranscriptCardProps {
  query: string;
  response: string;
  latencyMs: number;
  path: ResolutionPath;
  systemState: SystemState;
  cloudError: string | null;
  cloudConfigured: boolean;
}

const PATH_LABEL: Record<ResolutionPath, string> = {
  EDGE_BUFFER: 'Local edge buffer',
  GEMINI_VLM: 'Gemini Flash (cloud)',
  SIMULATOR: 'Simulator → edge buffer',
};

const PILL =
  'inline-flex min-h-7 items-center gap-1.5 rounded-pill border border-hairline bg-glass-strong px-2.5 py-1 text-[12.5px] leading-none font-medium';

function SpeakerLabel({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <p className="text-muted mb-1.5 flex items-center gap-1.5 text-[13px] font-medium">
      {icon}
      {children}
    </p>
  );
}

/** Conversation card: what the user asked (yellow), what Drishti-Vani replied (white), telemetry. */
export function TranscriptCard({
  query,
  response,
  latencyMs,
  path,
  systemState,
  cloudError,
  cloudConfigured,
}: TranscriptCardProps) {
  const hasInteraction = query !== '';
  const speaking = systemState === 'STATE_SPEAKING';
  const keyMissing = cloudError === 'API_KEY_INVALID' && !cloudConfigured;
  const otherError = cloudError !== null && !keyMissing ? cloudError : null;
  const PathIcon = path === 'GEMINI_VLM' ? CloudIcon : CpuIcon;

  return (
    <section aria-label="Speech Transcript Card" className="shrink-0 px-3 pt-3 lg:px-0 lg:pt-0">
      <div className="dv-glass rounded-card p-4 sm:p-5">
        {hasInteraction ? (
          <>
            <SpeakerLabel icon={<MicIcon size={14} />}>You asked</SpeakerLabel>
            <p
              id="transcript-query"
              className="text-primary mb-4 text-xl leading-snug font-semibold break-words"
            >
              {query}
            </p>

            <SpeakerLabel icon={<WaveformIcon size={14} />}>Drishti-Vani</SpeakerLabel>
            <div className="relative">
              {speaking && (
                <span
                  aria-hidden="true"
                  className="bg-speaking absolute top-1 bottom-1 -left-3 w-[3px] rounded-pill sm:-left-3.5"
                />
              )}
              <p
                id="transcript-response"
                className={`text-text text-[22px] leading-[1.4] break-words sm:text-2xl ${
                  speaking ? 'font-extrabold' : 'font-semibold'
                }`}
              >
                {response === '' ? (
                  <span className="text-muted text-base font-medium italic">
                    {systemState === 'STATE_PROCESSING' ? 'Thinking…' : '(silent acknowledgement)'}
                  </span>
                ) : (
                  response
                )}
              </p>
            </div>

            <div className="border-hairline mt-4 flex flex-wrap items-center gap-2 border-t pt-3">
              <span id="metric-latency" className={`${PILL} text-text`}>
                <ClockIcon size={13} className="text-muted" />
                <span className="font-mono tabular-nums">{Math.round(latencyMs)} ms</span>
              </span>
              <span id="metric-path" className="flex flex-wrap items-center gap-2">
                <span className={`${PILL} text-text`}>
                  <PathIcon size={13} className="text-muted" />
                  {PATH_LABEL[path]}
                  {otherError ? ` · ${otherError}` : ''}
                </span>
                {keyMissing && (
                  <span className={`${PILL} text-primary border-primary/40 bg-primary-soft`}>
                    <KeyIcon size={13} />
                    <span className="text-[11.5px] tracking-wide">GEMINI KEY NOT SET</span>
                  </span>
                )}
              </span>
            </div>
          </>
        ) : (
          <div className="flex items-center gap-4 py-1">
            <span
              aria-hidden="true"
              className="bg-glass-strong border-hairline text-muted flex size-12 shrink-0 items-center justify-center rounded-full border"
            >
              <WaveformIcon size={22} />
            </span>
            <div className="min-w-0">
              <p className="text-muted text-xl leading-snug font-semibold">
                System silent. Listening for queries…
              </p>
              <p className="text-muted mt-1 text-[13px]">
                Ask “Samne kya hai?” or tap a test below
              </p>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
