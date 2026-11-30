interface EmergencyAlertRegionProps {
  active: boolean;
  message: string | null;
}

/** Assertive screen-reader interrupt for looming hazards (UI brief §7). */
export function EmergencyAlertRegion({ active, message }: EmergencyAlertRegionProps) {
  return (
    <div id="emergency-alert-region" role="alert" aria-live="assertive" className="sr-only">
      {active ? `Danger. Vehicle approaching ahead. ${message ?? ''}` : ''}
    </div>
  );
}
