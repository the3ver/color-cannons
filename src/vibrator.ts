import { registerPlugin } from '@capacitor/core';

/** Local Android plugin in android/app/src/main/java/.../GameVibratorPlugin.java, registered in MainActivity. */
export interface GameVibratorPlugin {
  /** pattern in ms: on, off, on, ... One native call for the whole pattern (USAGE_MEDIA / USAGE_GAME). */
  vibrate(opts: { pattern: number[] }): Promise<void>;
}

export const GameVibrator = registerPlugin<GameVibratorPlugin>('GameVibrator');
