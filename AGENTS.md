# Color Cannons

Android-Handyspiel (Hochformat). Eine Voxel-Form dreht sich in der Mitte, Kanonen in Würfelfarben schießen sichtbare Würfel ab. TypeScript, Vite, Three.js, Capacitor.

## Befehle
- `npm run dev`: Dev-Server
- `npm test`: vitest (Logik, Level, Verträge)
- `npm run typecheck`: `tsc --noEmit`
- `npm run build`: Typecheck + Produktionsbuild nach `dist/`

## Aufbau
```
src/core/    reine Logik ohne Three.js/DOM: Typen, Palette, Grid, Kamera-Geometrie, Sichtbarkeit (3D-DDA), Rng
src/levels/  Level-Generator, Level-Prüfer, LEVELS (10 Level)
src/audio/   prozedurale Sounds (Web Audio) hinter GameAudio
src/fx/      Treffer-Partikel hinter HitParticles
src/main.ts  Einstieg
tests/       vitest
```
- `src/core` importiert nie `three` oder DOM-APIs. Rendering liest nur den Zustand.
- Determinismus: Zufall nur über `Rng` (`src/core/rng.ts`) mit Seed, nie `Math.random` in `src/core` oder `src/levels`.

## Verträge
Signaturen und Semantik in diesen Dateien sind mit dem anderen Agenten abgestimmt. Änderungen vorher über die agent-bridge melden (`~/github/home/rules/agent-bridge.md`).
- `src/core/types.ts`: `Level` (JSON-Format 1), `Voxel`, `ColorId`, Grenzen.
- `src/core/level.ts`: `validateLevelFormat` (strukturelle Invarianten).
- `src/core/palette.ts`: 6 Farben, `ColorId` = Index.
- `src/core/camera.ts`, `src/core/visibility.ts`: Kamera-Geometrie und Sichtbarkeit.
- `src/levels/index.ts`: `LEVELS: readonly Level[]`, genau 10, `id` 1..10, steigende Schwierigkeit.
- `src/levels/check.ts`: `checkLevel(level): CheckResult`.
- `src/audio/types.ts`: `GameAudio`, `SoundId`; `src/audio/index.ts`: `createAudio()`.
- `src/fx/types.ts`: `HitParticles`; `src/fx/particles.ts`: `createHitParticles()`.

## Sichtbarkeit
Ein Würfel ist sichtbar, wenn die Strecke von seiner Mitte zur Kamera das Grid verlässt, ohne eine andere belegte Zelle zu treffen (`isVisible`, nur Oberflächenwürfel). Kamera: `cameraInGrid(size, angle)`, Form dreht um die Y-Achse, Kamera fest bei +z, 28° erhöht. Bei weniger als 45° Erhöhung ist die Mitte einer flachen Oberseite nicht sichtbar, nur Kanten: Formen tragen sich von außen ab.

## Level-Prüfer
Ein Level ist gültig, wenn alle drei Regeln gelten:
1. `validateLevelFormat` liefert keine Fehler.
2. Keine Hohlräume, die nur nach unten offen oder ganz geschlossen sind: Jede leere Zelle im Grid ist über leere Nachbarzellen (6er-Nachbarschaft) mit der Luft oberhalb oder seitlich des Grids verbunden. Die Unterseite (unter `y=0`) zählt nicht als Luft. Würfel, die an eine nicht verbundene leere Zelle grenzen, landen in `unreachable`.
3. Jeder Würfel wird beim Abtragen erreicht: in Runden alle Würfel entfernen, die bei mindestens einem von 32 gleichverteilten Drehwinkeln (`cameraInGrid(size, k*2π/32)`) sichtbar sind (`visibleCells`). Bleiben Würfel übrig, wenn eine Runde nichts entfernt, landen sie in `unreachable`.

## Versionen
Version steht synchron in `package.json`, `index.html` (`meta app-version`) und `android/app/build.gradle` (`versionName`); `tests/contracts.test.ts` prüft das. Bis zum ersten Release `v0.1.0` bleibt die Version `0.1.0`, danach erhöht jeder Logik-Commit das Patch-Level.

## Nutzer-Weg
- Spiel starten: `npm run dev`, im Browser auf Handyformat stellen (z. B. 412x915).
- Ein Level spielen und Screenshots: folgt mit dem Spiel (`npm run proof`).
