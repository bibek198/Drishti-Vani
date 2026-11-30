import type { ComponentType } from 'react';
import type { StatusIssue } from '../types';
import { CameraIcon, CloudIcon, KeyIcon, MicIcon, VolumeIcon, type IconProps } from './icons';

export interface StatusBannerProps {
  issues: readonly StatusIssue[];
  onDismiss: (id: StatusIssue['id']) => void;
}

const ICONS: Record<StatusIssue['id'], ComponentType<IconProps>> = {
  camera: CameraIcon,
  mic: MicIcon,
  offline: CloudIcon,
  'cloud-key': KeyIcon,
  'audio-locked': VolumeIcon,
};

/** Surface + icon colour per tone. Text always stays fg / fg-secondary (AAA on every soft bg). */
const TONE: Record<StatusIssue['tone'], { surface: string; icon: string; label: string }> = {
  danger: {
    surface: 'bg-danger-soft border-danger-text/40',
    icon: 'text-danger-text',
    label: 'Problem',
  },
  warning: {
    surface: 'bg-accent-soft border-accent-border',
    icon: 'text-accent-text',
    label: 'Warning',
  },
  info: { surface: 'bg-info-soft border-info-text/40', icon: 'text-info-text', label: 'Info' },
};

/**
 * Calm, stacked status chips (camera, mic, offline, cloud key, audio locked).
 * Icon + title + detail — never colour alone. Renders nothing when there are no issues.
 */
export function StatusBanner({ issues, onDismiss }: StatusBannerProps) {
  if (issues.length === 0) return null;

  return (
    <div role="status" aria-live="polite" className="mt-3 flex flex-col gap-2">
      {issues.map((issue) => {
        const tone = TONE[issue.tone];
        const Icon = ICONS[issue.id];
        return (
          <div
            key={issue.id}
            className={`flex items-start gap-3 rounded-lg border py-2 pr-1 pl-3 sm:py-3 sm:pl-4 ${tone.surface}`}
          >
            <span className={`mt-1.5 shrink-0 ${tone.icon}`}>
              <Icon size={22} />
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-2 py-1 sm:flex-row sm:items-center sm:gap-4">
              <div className="min-w-0 flex-1">
                <p className="text-fg line-clamp-2 text-base font-semibold sm:line-clamp-none">
                  <span className="sr-only">{tone.label}: </span>
                  {issue.title}
                </p>
                <p className="text-fg-secondary line-clamp-2 text-base sm:line-clamp-none">
                  {issue.detail}
                </p>
              </div>
              {(issue.action ?? issue.secondary) && (
                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  {issue.action && (
                    <button
                      type="button"
                      onClick={issue.action.onClick}
                      className="bg-accent text-on-accent shadow-e1 min-h-12 rounded-md px-4 text-base font-semibold hover:brightness-95"
                    >
                      {issue.action.label}
                    </button>
                  )}
                  {issue.secondary && (
                    <button
                      type="button"
                      onClick={issue.secondary.onClick}
                      className="text-fg min-h-12 rounded-md px-3 text-base font-semibold underline decoration-2 underline-offset-4 hover:decoration-[3px]"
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
                className="text-fg flex size-12 shrink-0 items-center justify-center rounded-full text-2xl leading-none hover:bg-[color-mix(in_srgb,currentColor_10%,transparent)]"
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
