import type { Voxel } from '../core/types';

/** Result of the level checker (src/levels/check.ts). */
export interface CheckResult {
  ok: boolean;
  /** Human-readable reasons; empty when ok. */
  errors: string[];
  /** Cubes that can never become visible (see AGENTS.md "Level-Prüfer"). */
  unreachable: Voxel[];
}
