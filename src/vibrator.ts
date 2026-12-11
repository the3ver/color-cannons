import { registerPlugin } from '@capacitor/core';

/** Usage attribute the native side tags the vibration with (see GameVibratorPlugin.java). */
export type VibrationUsage = 'media' | 'alarm' | 'notification' | 'none';

export interface VibratorInfo {
  hasVibrator: boolean;
  hasAmplitudeControl: boolean;
  sdkInt: number;
  manufacturer: string;
  model: string;
  [key: string]: unknown;
}

/** Local Android plugin in android/app/src/main/java/.../GameVibratorPlugin.java, registered in MainActivity. */
export interface GameVibratorPlugin {
  /** pattern in ms: on, off, on, ... One native call for the whole pattern. */
  vibrate(opts: { pattern: number[]; usage?: VibrationUsage }): Promise<{ path: string }>;
  info(): Promise<VibratorInfo>;
}

export const GameVibrator = registerPlugin<GameVibratorPlugin>('GameVibrator');
