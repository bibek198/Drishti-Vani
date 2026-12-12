import { useId } from 'react';
import type { LanguageTag } from '../../contracts';
import { privacyNoticeLines } from '../../engine/privacy/privacyPhrases';
import type { CloudConsentHandle } from '../hooks/useCloudConsent';

export interface ConsentCardProps {
  consent: CloudConsentHandle;
  language: LanguageTag;
}

/**
 * First-run cloud consent (DPDP Act 2023: notice, then an affirmative choice). Inline rather
 * than modal so it never traps focus or blocks the camera, the Ask button or hazard alerts.
 * Accept with the button or by saying "haan" after the notice is read aloud. Hidden once the
 * user has decided; Settings → Privacy changes the decision later.
 */
export function ConsentCard({ consent, language }: ConsentCardProps) {
  const uid = useId();
  if (consent.decided) return null;
  const titleId = `${uid}-title`;

  return (
    <section
      aria-labelledby={titleId}
      data-testid="consent-card"
      className="dv-card flex flex-col gap-3 rounded-[24px] p-4"
    >
      <h2
        id={titleId}
        className="m-0 font-mono text-[12px] font-bold tracking-[1.5px] text-ink uppercase"
      >
        Cloud reading needs your permission
      </h2>
      <ul className="m-0 flex list-disc flex-col gap-1.5 pl-5 text-[14px] text-ink-2">
        <li>
          <strong className="text-ink">On your phone:</strong> camera, path and hazard detection,
          finding objects, memories (encrypted), and the Aadhaar / PAN check.
        </li>
        <li>
          <strong className="text-ink">Sent only when you ask to read something:</strong> one photo
          with faces blurred, and your question. Drishti Vani keeps neither. Aadhaar, PAN and bank
          cards are read on the phone and never sent. If your phone has no voice for your language,
          the text of a reply is also sent to be spoken aloud.
        </li>
        <li>
          <strong className="text-ink">Change your mind any time:</strong> say “cloud band karo”, or
          use Settings → Privacy.
        </li>
      </ul>
      <p className="m-0 text-[14px] text-ink-2" lang="hi">
        Cloud se padhne ke liye anumati chahiye. Chehre chhupakar sirf ek photo aur aapka sawaal
        jaata hai, kuch save nahi hota. Sahmat hon to “haan” bolein.
      </p>
      <details className="text-[14px] text-ink-2">
        <summary className="min-h-11 cursor-pointer font-mono text-[12px] tracking-[1.5px] text-ink uppercase">
          Full privacy notice
        </summary>
        <div className="flex flex-col gap-1 pt-1">
          {privacyNoticeLines(language).map((line) => (
            <p key={line} className="m-0">
              {line}
            </p>
          ))}
        </div>
      </details>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={consent.grant}
          className="dv-disc-dk dv-t min-h-11 rounded-full border-0 px-[18px] font-mono text-[12px] tracking-[1.5px] text-screen-text uppercase"
        >
          Haan, I agree
        </button>
        <button
          type="button"
          onClick={() => {
            void consent.listen();
          }}
          className="dv-disc dv-t min-h-11 rounded-full border-0 px-[18px] font-mono text-[12px] tracking-[1.5px] text-ink uppercase"
        >
          Listen
        </button>
        <button
          type="button"
          onClick={consent.withdraw}
          className="min-h-11 rounded-full border-0 bg-transparent px-3 font-mono text-[12px] tracking-[1.5px] text-ink uppercase underline decoration-2 underline-offset-4"
        >
          Not now
        </button>
      </div>
    </section>
  );
}
