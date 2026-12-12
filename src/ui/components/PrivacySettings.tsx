import { useId } from 'react';
import type { CloudConsentHandle } from '../hooks/useCloudConsent';

export interface PrivacySettingsProps {
  consent: CloudConsentHandle;
}

function formatDate(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? iso
    : date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

/** Settings → Privacy: cloud consent status with give / withdraw, and how to delete memory. */
export function PrivacySettings({ consent }: PrivacySettingsProps) {
  const uid = useId();
  const titleId = `${uid}-privacy`;
  const statusId = `${uid}-status`;
  const { record, granted } = consent;

  let status = 'Not decided yet. Cloud reading is off.';
  if (record && granted) status = `On since ${formatDate(record.at)}.`;
  else if (record) status = `Off since ${formatDate(record.at)}. Nothing leaves your phone.`;

  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-2.5">
      <h3
        id={titleId}
        className="m-0 px-1 font-mono text-[11px] font-normal tracking-[2px] text-ink-2"
      >
        PRIVACY
      </h3>
      <div className="dv-card flex flex-col gap-3 rounded-[24px] p-4">
        <button
          type="button"
          role="switch"
          aria-checked={granted}
          aria-describedby={statusId}
          onClick={granted ? consent.withdraw : consent.grant}
          className="flex min-h-12 w-full items-center justify-between gap-4 rounded-[20px] border-0 bg-transparent p-0 text-left"
        >
          <span className="flex min-w-0 flex-col gap-1">
            <span className="font-mono text-[12px] font-bold tracking-[1.5px] text-ink">
              CLOUD READING
            </span>
            <span id={statusId} className="text-[14px] text-ink-2">
              {status}
            </span>
          </span>
          <span
            aria-hidden="true"
            className={`dv-recess dv-t box-border flex h-[34px] w-[60px] shrink-0 items-center rounded-full p-1 ${
              granted ? 'justify-end bg-ink!' : 'justify-start'
            }`}
          >
            <span className="dv-disc size-[26px] rounded-full" />
          </span>
        </button>
        <div className="flex flex-col gap-1 px-1 text-[14px] text-ink-2">
          <p className="m-0">
            When on, only a face-blurred photo and your question are sent, and only when you ask to
            read something. Aadhaar, PAN and bank cards are never sent.
          </p>
          <p className="m-0">
            Voice: “cloud band karo” turns it off. “Drishti, sab bhool jao” deletes all memories on
            this phone.
          </p>
        </div>
      </div>
    </section>
  );
}
