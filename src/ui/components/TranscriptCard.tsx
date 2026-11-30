import type { ResolutionPath, SystemState } from '../../contracts';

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
  EDGE_BUFFER: 'LOCAL EDGE BUFFER',
  GEMINI_VLM: 'GEMINI FLASH (CLOUD)',
  SIMULATOR: 'SIMULATOR → EDGE BUFFER',
};

/** Dual transcript: user query (yellow), assistant reply (white), latency + path telemetry. */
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
  const errorLabel =
    cloudError === 'API_KEY_INVALID' && !cloudConfigured ? 'GEMINI KEY NOT SET' : cloudError;
  return (
    <section aria-label="Speech Transcript Card" className="shrink-0 px-3 pt-3">
      <div className="bg-surface-alt border-border min-h-[110px] rounded-xl border p-4">
        {hasInteraction ? (
          <>
            <p className="text-muted mb-1 font-mono text-xs tracking-wider uppercase">User query</p>
            <p id="transcript-query" className="text-primary mb-3 text-xl font-bold break-words">
              “{query}”
            </p>
            <p className="text-muted mb-1 font-mono text-xs tracking-wider uppercase">
              Assistant voice response
            </p>
            <p
              id="transcript-response"
              className={`text-text text-[22px] leading-snug break-words ${
                systemState === 'STATE_SPEAKING' ? 'font-extrabold' : 'font-bold'
              }`}
            >
              {response === '' ? (
                <span className="text-muted text-base italic">
                  {systemState === 'STATE_PROCESSING' ? 'Thinking…' : '(silent acknowledgement)'}
                </span>
              ) : (
                `“${response}”`
              )}
            </p>
            <div className="border-border text-muted mt-3 flex flex-wrap justify-between gap-2 border-t pt-2 font-mono text-xs">
              <span id="metric-latency">⏱ LATENCY: {Math.round(latencyMs)}ms</span>
              <span id="metric-path" className="text-primary">
                PATH: {PATH_LABEL[path]}
                {errorLabel ? ` • ${errorLabel}` : ''}
              </span>
            </div>
          </>
        ) : (
          <p className="text-muted text-xl font-bold">System silent. Listening for queries…</p>
        )}
      </div>
    </section>
  );
}
