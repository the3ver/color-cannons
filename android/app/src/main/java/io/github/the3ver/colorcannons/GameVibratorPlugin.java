package io.github.the3ver.colorcannons;

import android.content.Context;
import android.media.AudioAttributes;
import android.os.Build;
import android.os.VibrationAttributes;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.os.VibratorManager;
import androidx.annotation.RequiresApi;
import com.getcapacitor.JSArray;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Game vibration with explicit media/game usage attributes.
 * Vibrations without attributes count as USAGE_UNKNOWN/touch on Android 13+
 * and are dropped silently when touch feedback is off or the OEM filters them.
 * This plugin tags every vibration: API 33+ VibrationAttributes.USAGE_MEDIA,
 * API 24-32 AudioAttributes.USAGE_GAME.
 */
@CapacitorPlugin(name = "GameVibrator")
public class GameVibratorPlugin extends Plugin {

    private Vibrator vibrator;

    @Override
    public void load() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            VibratorManager manager = (VibratorManager) getContext().getSystemService(Context.VIBRATOR_MANAGER_SERVICE);
            vibrator = manager != null ? manager.getDefaultVibrator() : null;
        } else {
            vibrator = legacyVibrator(getContext());
        }
    }

    @SuppressWarnings("deprecation")
    private static Vibrator legacyVibrator(Context context) {
        return (Vibrator) context.getSystemService(Context.VIBRATOR_SERVICE);
    }

    /** pattern: ms on, off, on, ... (navigator.vibrate format). */
    @PluginMethod
    public void vibrate(PluginCall call) {
        if (vibrator == null || !vibrator.hasVibrator()) {
            call.reject("device has no vibrator");
            return;
        }
        long[] pattern;
        try {
            JSArray array = call.getArray("pattern");
            if (array == null || array.length() == 0) throw new IllegalArgumentException("pattern missing");
            pattern = new long[array.length()];
            for (int i = 0; i < pattern.length; i++) {
                pattern[i] = array.getLong(i);
                if (pattern[i] < 0) throw new IllegalArgumentException("negative duration");
            }
        } catch (Exception e) {
            call.reject("bad pattern: " + e.getMessage());
            return;
        }
        try {
            play(pattern);
            call.resolve();
        } catch (Exception e) {
            call.reject("vibrate failed: " + e, e);
        }
    }

    private void play(long[] pattern) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            playLegacy(pattern);
            return;
        }
        VibrationEffect effect = effect(pattern);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            vibrator.vibrate(effect, VibrationAttributes.createForUsage(VibrationAttributes.USAGE_MEDIA));
            return;
        }
        vibrateWithAudioAttributes(effect, gameAudioAttributes());
    }

    @RequiresApi(Build.VERSION_CODES.O)
    @SuppressWarnings("deprecation")
    private void vibrateWithAudioAttributes(VibrationEffect effect, AudioAttributes attrs) {
        vibrator.vibrate(effect, attrs);
    }

    /** One shot for a single duration, otherwise a waveform with off segments at amplitude 0. */
    @RequiresApi(Build.VERSION_CODES.O)
    private VibrationEffect effect(long[] pattern) {
        int on = vibrator.hasAmplitudeControl() ? 255 : VibrationEffect.DEFAULT_AMPLITUDE;
        if (pattern.length == 1) return VibrationEffect.createOneShot(Math.max(1, pattern[0]), on);
        int[] amplitudes = new int[pattern.length];
        for (int i = 0; i < pattern.length; i++) amplitudes[i] = i % 2 == 0 ? on : 0;
        return VibrationEffect.createWaveform(pattern, amplitudes, -1);
    }

    /** API 24-25: no VibrationEffect, the old pattern API starts with an off delay. */
    @SuppressWarnings("deprecation")
    private void playLegacy(long[] pattern) {
        long[] timings = new long[pattern.length + 1];
        System.arraycopy(pattern, 0, timings, 1, pattern.length);
        vibrator.vibrate(timings, -1, gameAudioAttributes());
    }

    private static AudioAttributes gameAudioAttributes() {
        return new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_GAME).build();
    }
}
