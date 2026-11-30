import type { ComponentType } from 'react';
import type { StatusIssue } from '../types';
import { CameraIcon, CloudIcon, KeyIcon, MicIcon, VolumeIcon, type IconProps } from './icons';

export interface StatusBannerProps {
  issues: readonly StatusIssue[];
  onDismiss: (id: StatusIssue['id']) => void;
}

/** Warning triangle copied from the design's status card. */
function WarningIcon({ size = 20, className, strokeWidth = 1.8 }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      aria-hidden="true"
      focusable="false"
      className={className}
    >
      <path d="M12 4l9 16H3z" />
      <path d="M12 10v4M12 17v.5" />
    </svg>
  );
}

const ICONS: Record<StatusIssue['id'], ComponentType<IconProps>> = {
  camera: CameraIcon,
  mic: MicIcon,
  offline: CloudIcon,
  'cloud-key': KeyIcon,
  'audio-locked': VolumeIcon,
};

/** Icon stroke per tone (icons are non-text: red only as a graphic accent). */
const TONE: Record<StatusIssue['tone'], { icon: string; label: string }> = {
  danger: { icon: 'text-red', label: 'Problem' },
  warning: { icon: 'text-ink', label: 'Warning' },
  info: { icon: 'text-ink', label: 'Info' },
};

/**
 * Retro status cards (camera, mic, offline, cloud key, audio locked): a raised card with an
 * icon disc, Space Mono title and a plain-language detail. Never colour alone.
 * Renders nothing when there are no issues.
 */
export function StatusBanner({ issues, onDismiss }: StatusBannerProps) {
  if (issues.length === 0) return null;

  return (
    <div role="status" aria-live="polite" className="flex flex-col gap-3">
      {issues.map((issue) => {
        const tone = TONE[issue.tone];
        const Icon = issue.tone === 'danger' ? WarningIcon : ICONS[issue.id];
        return (
          <div
            key={issue.id}
            className="dv-card flex items-start gap-3.5 rounded-[24px] py-3.5 pr-3.5 pl-3.5"
          >
            <div
              aria-hidden="true"
              className={`dv-disc flex size-11 shrink-0 items-center justify-center rounded-full ${tone.icon}`}
            >
              <Icon size={20} strokeWidth={1.8} />
            </div>
            <div className="flex min-w-0 flex-1 flex-col gap-3 pt-1">
              <div className="flex min-w-0 flex-1 flex-col gap-[3px]">
                <p className="m-0 font-mono text-[12px] font-bold tracking-[1.5px] text-ink uppercase">
                  <span className="sr-only">{tone.label}: </span>
                  {issue.title}
                </p>
                <p className="m-0 text-[14px] text-ink-2">{issue.detail}</p>
              </div>
              {(issue.action ?? issue.secondary) && (
                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  {issue.action && (
                    <button
                      type="button"
                      onClick={issue.action.onClick}
                      className="dv-disc-dk dv-t min-h-11 rounded-full border-0 px-[18px] font-mono text-[12px] tracking-[1.5px] text-screen-text uppercase"
                    >
                      {issue.action.label}
                    </button>
                  )}
                  {issue.secondary && (
                    <button
                      type="button"
                      onClick={issue.secondary.onClick}
                      className="min-h-11 rounded-full border-0 bg-transparent px-3 font-mono text-[12px] tracking-[1.5px] text-ink uppercase underline decoration-2 underline-offset-4"
                    >
                      {issue.secondary.label}
                    </button>
                  )}
                </div>
              )}
            </div>
            {issue.dismissible && (
              <button
                type="button"
                onClick={() => {
                  onDismiss(issue.id);
                }}
                aria-label={`Dismiss ${issue.title}`}
                className="dv-disc dv-t flex size-11 shrink-0 items-center justify-center rounded-full border-0 text-[22px] leading-none text-ink"
              >
                <span aria-hidden="true">×</span>
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}
