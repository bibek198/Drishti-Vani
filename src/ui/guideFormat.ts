import type { GuideState } from '../engine/navigation/guideController';

/** One short line for the guide card: where the cue points and what is ahead. */
export function describeGuide(state: GuideState): string {
  if (!state.active) return 'Off. Ticks steer you around obstacles; say "guide karo" or tap Start.';
  const side = state.pan < -0.15 ? 'left' : state.pan > 0.15 ? 'right' : 'ahead';
  const ahead = Number.isFinite(state.aheadM) ? `obstacle ${state.aheadM.toFixed(1)} m` : 'clear';
  const target = state.target
    ? ` · ${state.target}${state.targetM !== null ? ` ${state.targetM.toFixed(1)} m` : ' (searching)'}`
    : '';
  switch (state.pathState) {
    case 'BLOCKED':
      return `Blocked: stop and turn slowly · ${ahead}${target}`;
    case 'STEER':
      return `Steer ${side} · ${ahead}${target}`;
    case 'CLEAR':
      return `Path clear${target ? `, beacon ${side}` : ''}${target}`;
    default:
      return `Looking…${target}`;
  }
}

/** The arrow for the cue direction. */
export function guideArrow(state: GuideState): string {
  if (!state.active) return '·';
  if (state.pathState === 'BLOCKED') return '■';
  return state.pan < -0.15 ? '←' : state.pan > 0.15 ? '→' : '↑';
}
