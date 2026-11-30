import { AlertIcon } from './icons';

export interface HazardBannerProps {
  active: boolean;
  /** Spoken warning text, e.g. "Rukiye! Samne gaadi aa rahi hai!" */
  message: string | null;
  hazardClass: string | null;
}

/**
 * Emergency banner. Static deep-red fill (white text 8.3:1, AAA at every size), a thick
 * white border so it never relies on colour alone, and a slow breathing icon (no flashing).
 * The separate assertive live region announces the hazard — this is visual only.
 */
export function HazardBanner({ active, message, hazardClass }: HazardBannerProps) {
  if (!active) return null;

  const detected = hazardClass ? hazardClass.charAt(0).toUpperCase() + hazardClass.slice(1) : null;

  return (
    <section
      aria-labelledby="hazard-banner-title"
      className="bg-danger-deep shadow-e3 mt-3 flex items-start gap-4 rounded-xl border-4 border-white px-4 py-4 text-white outline-2 outline-offset-2 outline-[var(--dv-danger)] sm:px-6 sm:py-5"
    >
      <span className="dv-breathe mt-0.5 shrink-0" aria-hidden="true">
        <AlertIcon size={32} strokeWidth={2.25} />
      </span>
      <div className="min-w-0">
        <h2
          id="hazard-banner-title"
          className="text-2xl leading-tight font-bold text-white sm:text-3xl"
        >
          Danger — vehicle approaching
        </h2>
        {message && <p className="mt-1 text-xl font-bold text-white">{message}</p>}
        {detected && (
          <p className="mt-1 text-lg font-semibold text-white">
            <span className="sr-only">Detected: </span>
            {detected}
          </p>
        )}
      </div>
    </section>
  );
}
