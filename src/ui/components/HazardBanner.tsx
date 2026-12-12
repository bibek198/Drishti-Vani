import type { HazardKind, HazardTier } from '../../contracts';

export interface HazardBannerProps {
  active: boolean;
  /** Spoken warning text, e.g. "Rukiye! Samne gaadi aa rahi hai!" */
  message: string | null;
  hazardClass: string | null;
  /** v2 hazard engine tier (optional; defaults to DANGER wording). */
  tier?: HazardTier | null;
  /** v2 hazard kind (optional; defaults to vehicle wording). */
  kind?: HazardKind | null;
}

const KIND_HEADING: Readonly<Record<HazardKind, string>> = {
  VEHICLE: 'VEHICLE APPROACHING',
  ANIMAL: 'ANIMAL APPROACHING',
  GROUND: 'GROUND HAZARD',
  OBSTACLE: 'OBSTACLE AHEAD',
};

/**
 * Emergency card in the retro language, made alarming: a raised card with a 2px red outline
 * and red glow, a disc holding a glowing red dot (blinks at 0.83 Hz, well under 3 flashes/s),
 * a dot-matrix heading, the spoken warning in dark red, and a solid red "ALERT · 1 KHZ" strip.
 * The separate assertive live region announces the hazard — this is visual only.
 */
export function HazardBanner({ active, message, hazardClass, tier, kind }: HazardBannerProps) {
  if (!active) return null;

  const detected = hazardClass ? hazardClass.toUpperCase() : null;

  return (
    <section
      aria-labelledby="hazard-banner-title"
      className="dv-card overflow-hidden rounded-[28px] outline-2 -outline-offset-2 outline-[#D71921] outline-solid shadow-[0_0_0_2px_rgb(215_25_33/0.25),0_0_60px_rgb(215_25_33/0.35)]!"
    >
      <div className="flex items-start gap-4 p-[22px]">
        <div
          aria-hidden="true"
          className="dv-disc flex size-11 shrink-0 items-center justify-center rounded-full"
        >
          <span className="dv-blink bg-red block size-3 rounded-full shadow-[0_0_0_4px_rgb(215_25_33/0.14),0_0_14px_#D71921]" />
        </div>
        <div className="flex min-w-0 flex-col gap-2">
          <h2
            id="hazard-banner-title"
            className="font-dot m-0 text-[24px] leading-[1.05] font-black tracking-[1px] text-ink sm:text-[28px]"
          >
            {tier === 'CAUTION' ? 'CAUTION' : 'HAZARD'} · {KIND_HEADING[kind ?? 'VEHICLE']}
          </h2>
          {message && (
            <p className="m-0 font-sans text-[22px] leading-[1.25] font-semibold text-red-text">
              {message}
            </p>
          )}
          {detected && (
            <p className="m-0 font-mono text-[12px] tracking-[1.5px] text-ink-2">
              <span className="sr-only">Detected: </span>
              <span aria-hidden="true">DETECTED · </span>
              {detected}
            </p>
          )}
        </div>
      </div>
      <div className="bg-red-strong flex items-center gap-2 px-[22px] py-2 font-mono text-[12px] tracking-[2px] text-white">
        <span aria-hidden="true" className="block size-[7px] rounded-full bg-white" />
        {tier === 'CAUTION' ? 'CAUTION' : 'ALERT'} · 1 KHZ
      </div>
    </section>
  );
}
