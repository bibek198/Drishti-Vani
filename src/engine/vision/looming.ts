/**
 * Retired: the area-rate looming detector (ΔA/Δt ≥ 0.12, 40 % area, CENTER only) fired on
 * parked cars and box jitter and missed distant fast vehicles. It is replaced by the v2
 * hazard engine in `src/engine/safety/hazardEngine.ts` (TTC + persistence + corridor +
 * ego-motion + per-track cooldown). This shim keeps old imports compiling.
 */
export { IDLE_HAZARD_STATE } from '../safety/hazardEngine';
