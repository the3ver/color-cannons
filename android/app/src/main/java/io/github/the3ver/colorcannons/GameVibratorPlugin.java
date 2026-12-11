package io.github.the3ver.colorcannons;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioManager;
import android.os.Build;
import android.os.VibrationAttributes;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.os.VibratorManager;
import android.provider.Settings;
import androidx.annotation.RequiresApi;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Game vibration with explicit usage attributes.
 * Vibrations without attributes (as @capacitor/haptics sends them) count as USAGE_UNKNOWN/touch on Android 13+
 * and are dropped silently when touch feedback is off or the OEM filters them. This plugin tags every vibration:
 * API 33+ VibrationAttributes, API 24-32 AudioAttributes.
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

    /** pattern: ms on, off, on, ... (navigator.vibrate format). usage: media (default), alarm, none. */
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
        String usage = call.getString("usage", "media");
        try {
            String path = play(pattern, usage);
            JSObject ret = new JSObject();
            ret.put("path", path);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("vibrate failed: " + e, e);
        }
    }

    private String play(long[] pattern, String usage) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            return playLegacy(pattern, usage);
        }
        VibrationEffect effect = effect(pattern);
        if ("none".equals(usage)) {
            vibrator.vibrate(effect);
            return "api" + Build.VERSION.SDK_INT + " no attributes";
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            int u = "alarm".equals(usage) ? VibrationAttributes.USAGE_ALARM : VibrationAttributes.USAGE_MEDIA;
            vibrator.vibrate(effect, VibrationAttributes.createForUsage(u));
            return "api" + Build.VERSION.SDK_INT + " VibrationAttributes " + usage;
        }
        vibrateWithAudioAttributes(effect, audioAttributes(usage));
        return "api" + Build.VERSION.SDK_INT + " AudioAttributes " + audioUsageName(usage);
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
    private String playLegacy(long[] pattern, String usage) {
        long[] timings = new long[pattern.length + 1];
        System.arraycopy(pattern, 0, timings, 1, pattern.length);
        if ("none".equals(usage)) {
            vibrator.vibrate(timings, -1);
            return "api" + Build.VERSION.SDK_INT + " legacy no attributes";
        }
        vibrator.vibrate(timings, -1, audioAttributes(usage));
        return "api" + Build.VERSION.SDK_INT + " legacy AudioAttributes " + audioUsageName(usage);
    }

    private static AudioAttributes audioAttributes(String usage) {
        int u = "alarm".equals(usage) ? AudioAttributes.USAGE_ALARM : AudioAttributes.USAGE_GAME;
        return new AudioAttributes.Builder().setUsage(u).build();
    }

    private static String audioUsageName(String usage) {
        return "alarm".equals(usage) ? "USAGE_ALARM" : "USAGE_GAME";
    }

    /** Device facts for the diagnostics panel. Reads only what needs no extra permission. */
    @PluginMethod
    public void info(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("hasVibrator", vibrator != null && vibrator.hasVibrator());
        ret.put("hasAmplitudeControl", vibrator != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && vibrator.hasAmplitudeControl());
        ret.put("sdkInt", Build.VERSION.SDK_INT);
        ret.put("release", Build.VERSION.RELEASE);
        ret.put("manufacturer", Build.MANUFACTURER);
        ret.put("model", Build.MODEL);
        AudioManager audio = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
        if (audio != null) {
            int mode = audio.getRingerMode();
            ret.put("ringerMode", mode == AudioManager.RINGER_MODE_SILENT ? "silent" : mode == AudioManager.RINGER_MODE_VIBRATE ? "vibrate" : "normal");
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            VibratorManager manager = (VibratorManager) getContext().getSystemService(Context.VIBRATOR_MANAGER_SERVICE);
            if (manager != null) {
                ret.put("vibratorIds", manager.getVibratorIds().length);
            }
        }
        // System vibration switches; hidden keys may be unreadable (null) depending on OEM and Android version.
        for (String key : new String[] {
            "haptic_feedback_enabled",
            "haptic_feedback_intensity",
            "media_vibration_intensity",
            "notification_vibration_intensity",
            "vibrate_on",
        }) {
            ret.put("setting." + key, readSetting(key));
        }
        call.resolve(ret);
    }

    private String readSetting(String key) {
        try {
            return Settings.System.getString(getContext().getContentResolver(), key);
        } catch (Exception e) {
            return null;
        }
    }
}
