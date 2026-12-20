# Vibration

- Weg: `vibrate()` in `src/platform.ts`. Android: `GameVibrator.vibrate({ pattern })` mit dem ganzen Muster (lokales Plugin in `MainActivity` per `registerPlugin` vor `super.onCreate` registriert; Fehler landen in `console.warn`). Browser: `navigator.vibrate`.
- Grund & Attribute: API 33+ `VibrationAttributes.USAGE_MEDIA`, API 24–32 `AudioAttributes.USAGE_GAME`, volle Amplitude (255) bei Amplitudensteuerung. Nie `USAGE_TOUCH`, `performHapticFeedback` oder `HapticFeedbackConstants`.
- Stolperfalle: Vibrationen ohne Attribute (z. B. `@capacitor/haptics`, `navigator.vibrate` im WebView ist ohnehin wirkungslos) stuft Android 13+ als Touch/Unbekannt ein und verwirft sie still, wenn Touch-Feedback am Gerät aus ist.
