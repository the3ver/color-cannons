# Color Cannons

Android-Spiel für Handy (Hochformat) und Tablet (Hoch- und Querformat). Eine Voxel-Form dreht sich in der Mitte, Kanonen in Würfelfarben schießen sichtbare Würfel ab. TypeScript, Vite, Three.js, Capacitor.

## Befehle
- `npm run dev`: Dev-Server
- `npm run check`: stiller Schnell-Check (`biome check` + `tsc --noEmit` + `test:fast`, 1 Zeile bei Grün, nur Fehler bei Rot, mit Cache). `npm run check:full`: inkl. voller Suite. Details: `docs/befehle-proof-bench.md`.
- `npm run lint`: Biome-Check (Linter + Formatter, `biome.json`, Warnungen sind Fehler). `npm run format`: formatiert in-place.
- `npm test`: vitest (Logik, Level, Verträge, Autoplay-Bot über alle Level)
- `npm run typecheck`: `tsc --noEmit`
- `npm run build`: Typecheck + Produktionsbuild nach `dist/`
- `npm run proof`: Build + Playwright-Screenshots nach `proof/` (Chromium, 412x915). `npm run proof -- --only 17,18` läuft nur diese Abschnitte. Voller Lauf in 3 Prozessen; nur ein Proof gleichzeitig (Sperrdatei). Details: `docs/befehle-proof-bench.md`.
- `npm run bench`: Build, Core- und Browser-Messung für Level 1, 20, 30 und das letzte Level (`LEVEL_COUNT`). `npm run bench:puzzles`: bewertet alle Level gegen gierig, zufällig und Bot. Details: `docs/befehle-proof-bench.md`.
- `npm run apk`: Build + `cap sync` + Debug-APK nach `android/app/build/outputs/apk/debug/app-debug.apk`. Braucht `JAVA_HOME` (JDK 25) und `ANDROID_HOME` aus `~/.bashrc`.

## Aufbau
```
src/core/    reine Logik ohne Three.js/DOM: Typen, Palette, Grid, Kamera-Geometrie, Sichtbarkeit (3D-DDA), Rng
src/levels/  Level-Generator, Level-Prüfer, Verdeckungs-Metrik, LEVELS; `schedule.ts`: Mechaniken je Level als Daten (Einführungstakt); `shapes/`: Formen als Formel oder aus Bauteilen
src/audio/   prozedurale Sounds (Web Audio) hinter GameAudio
src/fx/      Treffer-Partikel hinter HitParticles
src/core/balance.ts Zentrale Balancing-Konfiguration (`BALANCE`: Timings, Feuerrate, Dreh-/Ziehgeschwindigkeit, Lanes, Deck, Shop-Preise, Items, Münzformel, Spezial-Level)
src/core/game.ts  Spielzustand + step() mit 60 Ticks/s, Eingaben tapFront/discard/useItem/setAiming, Ereignisse
src/core/items.ts Item-Registry (`ITEMS`: id, Name, Preis, Wirkung, `world` = einzige Welt des Items, Reihenfolge `ITEM_IDS` nach Preis), `itemsOfWorld`, `Inventory`, `parseInventory`
src/core/bot.ts   Autoplay-Bot (Tests, Proof, ?autoplay=1)
src/core/solver.ts Vorausplanender Löser (nur Messung und Tests, nicht im Spiel); `duration.ts`: Dauer-Messung
src/core/planning-deck.ts Deck-Reihenfolge der Rätsel-Level (Vorausplanen); Parameter in `src/levels/planning-decks.ts`, Zielkurve in `puzzle-curve.ts`
src/pvp/     Online-PvP: Protokoll, Raumcodes, STUN-ICE-Config, Transport-Interface + Trystero-/BroadcastChannel-Transports (`?pvpTransport=broadcast`), Session-Zustandsautomat (ohne Three.js/DOM)
src/render/  Three.js-Ansicht (GameView), liest GameState; `framing.ts`: Kamera-Rahmung (FOV, View-Offset) als reine Funktion; `map/`: Gelände, Themen, Kamera und Ansicht der Weltkarte (`WorldMapView`)
src/ui/      DOM-Oberfläche, Bildschirm-Layout (`layout.ts`: Handy/Tablet hoch/quer, freie Fläche für die Form), Weltkarte (`world-map-screen.ts`; `level-entries.ts`: was offen ist; `map-reveal.ts`: Ablauf des Aufdeckens), Online-PvP-UI (`pvp-ui.ts`), Fortschritt & Einstellungen (localStorage), Gesten
src/ui/mechanics.ts  Regel-Registry `MECHANICS` (id, Name, Regeltext, Symbol-SVG, `appliesTo(level, mode)`), `mechanicsOf`, `newMechanics`; `seen.ts` Speicher `color-cannons.seen.v1`; `mechanic-toast.ts` Toast-Texte je Ereignis + Drossel
src/platform.ts  Capacitor-Lebenszyklus, Vibration, Zurück-Taste
src/vibrator.ts  JS-Seite des lokalen Android-Plugins GameVibrator (android/app/src/main/java/.../GameVibratorPlugin.java)
src/main.ts  Einstieg, URL-Parameter
android/     Capacitor-Projekt (AGP 9.5.3, Gradle 9.9.3)
scripts/proof.mjs  Screenshots + Context-Loss- und Pause-Prüfung, Abschnitte per `section(id, ...)`
scripts/proof-lib.ts  `--only`-Auswahl und Sperrdatei für den Proof (Node lädt die Datei direkt)
tests/       vitest
```
- `src/core` importiert nie `three` oder DOM-APIs. Rendering liest nur den Zustand.
- Determinismus: Zufall nur über `Rng` (`src/core/rng.ts`) mit Seed, nie `Math.random` in `src/core` oder `src/levels`.

## Verträge
Signaturen und Semantik in diesen Dateien sind mit dem anderen Agenten abgestimmt. Änderungen vorher über die agent-bridge melden (`~/github/home/rules/agent-bridge.md`).
- `src/core/types.ts`: `Level` (JSON-Format 1, ohne `bufferPct` seit v0.3.5), `Voxel`, `ColorId`, Grenzen.
- `src/core/level.ts`: `validateLevelFormat` (strukturelle Invarianten).
- `src/core/palette.ts`: 6 Farben, `ColorId` = Index. `WORLD_PALETTES` / `paletteHex(worldId?)` / `colorHex(id, worldId?)`: Darstellungsfarben je Welt aus `WORLDS`, ohne Welt die Standardpalette.
- `src/core/camera.ts`, `src/core/visibility.ts`: Kamera-Geometrie und Sichtbarkeit.
- `src/levels/index.ts`: `LEVEL_SPECS`, `getLevel(id)` (lazy mit Cache) und `LEVELS: readonly Level[]` (lazy), genau `LEVEL_COUNT` (`src/core/types.ts`, = Welten · `WORLD_SIZE`), `id` 1..`LEVEL_COUNT`, steigende Schwierigkeit. Welten: `WORLD_NAMES` in `src/levels/worlds.ts`, je 25 Level. ID-Bereiche: Spezial-Level 201+, Tutorial 301..303, Bonus-Demo 901.
- `src/levels/check.ts`: `checkLevel(level): CheckResult`.
- `src/audio/types.ts`: `GameAudio`, `SoundId`; `src/audio/index.ts`: `createAudio()`.
- `src/fx/types.ts`: `HitParticles`; `src/fx/particles.ts`: `createHitParticles()`.
## Versionen
Single Version Source ist `package.json`. `vite.config.ts` injiziert `__APP_VERSION__` (Fallback in `src/ui/app.ts`). Neue Version immer atomar per `node scripts/bump-version.mjs <patch|minor|major|x.y.z>` setzen: aktualisiert `package.json`, `package-lock.json` (`version` und `packages[""].version`), `index.html` (`meta app-version`) und `android/app/build.gradle` (`versionName` + `versionCode` = Major·10000 + Minor·100 + Patch, z. B. 0.4.55 -> 455). `tests/contracts.test.ts` prüft alle Stellen. Jeder Logik-Commit erhöht das Patch-Level.

## Wann welche Doku lesen

| Lies | wenn du arbeitest an |
|---|---|
| `docs/spielregeln.md` | `src/core/game.ts`, `planning-deck.ts`, `puzzle-curve.ts`, `scripts/planning-search.mjs`, `bot.ts`, `items.ts`, `coins.ts`, `cell-marks.ts`: Lanes, Deck, Items, Raketen, Shop, Münzen, Spezial-Level, Endspurt |
| `docs/block-erklaerungen.md` | `src/ui/mechanics.ts`, `seen.ts`, `mechanic-toast.ts`, `tile-mechanics.ts`: neue Mechanik, Einführungskarten, Lexikon, Toasts |
| `docs/einfuehrungstakt.md` | `src/levels/schedule.ts`, `tests/mechanic-schedule.test.ts`, `STORAGE_VERSION`: Level-Mechaniken, Speicherformat |
| `docs/weltkarte.md` | `src/render/map/*`, `src/ui/world-map-screen.ts`, `level-entries.ts`, `map-reveal.ts`: Weltkarte, Nebel, Aufdecken |
| `docs/formen.md` | `src/levels/shapes/*`, `scripts/shape-sheet.mjs`: Formen aus Bauteilen, Muster innen, neue Form anlegen, Übersichtsbild |
| `docs/welt-themen.md` | `src/levels/worlds.ts`, `src/core/palette.ts`, Block "world themes" in `src/style.css`: Welten, Paletten, Hintergründe |
| `docs/sichtbarkeit-levelpruefer.md` | `src/core/visibility.ts`, `camera.ts`, `src/levels/check.ts`: Sichtbarkeit, Kamera, Level-Gültigkeit |
| `docs/tempo.md` | `BALANCE.duration`, `src/core/eval.ts`, `tests/duration-*.test.ts`, Würfel-Cap: Spieldauer, Feuerrate, Levelgrößen |
| `docs/performance.md` | `src/render/*` (`cube-instances.ts`, `marker-base.ts`, `fun-fx.ts`, `screen-space.ts`, `pixel-ratio.ts`), `VoxelGrid`: Rendering, Messung |
| `docs/tablet-layout.md` | `src/ui/layout.ts`, `src/render/framing.ts`, Media Queries in `src/style.css`, `MainActivity.orientationFor`: Handy/Tablet-Layout |
| `docs/vibration.md` | `src/platform.ts`, `src/vibrator.ts`, `GameVibratorPlugin.java`: Vibration |
| `docs/befehle-proof-bench.md` | `scripts/proof*.mjs`, `scripts/bench*`, `npm run proof/bench/bench:puzzles`: Optionen, Sperrdatei, Messgrößen |
| `docs/proof-abschnitte.md` | `scripts/proof.mjs`: Liste aller Screenshots und was jeder Abschnitt prüft |
| `docs/nutzer-weg-details.md` | Nutzer-Weg im Detail: Shop, Münzen, Einführungskarten, Einstellungen, Schlösser, APK/CI, Bohrer-Darstellung, URL-Parameter |
| `docs/arbeitsablauf.md` | PR öffnen, mergen, releasen oder Level ändern (Worktree, Merge-Konflikte, CI, Proof-Hinweise) |

## Nutzer-Weg
- Spiel starten: `npm run dev`, Browser auf Handyformat (z. B. 412x915). Die Karte der Welt erscheint, die Form des aktuellen Levels schwebt über seinem Ort: Ort oder "Spielen" antippen.
- Weltkarte: Wischen verschiebt, Pfeile oben wechseln zwischen entdeckten Welten. Erledigten Ort antippen: Karte unten zeigt Name, Sterne, Bestzeit, "Nochmal". Nach dem Sieg führt "Weiter" zur Karte, der nächste Ort taucht aus dem Nebel auf.
- Ein Level spielen: vordere Kanone antippen oder in einer der beiden Warte-Reihen nach oben wischen (vorderes Teil der Spalte fliegt auf den ersten freien Platz von links und feuert nach ca. 0,35 s Landezeit automatisch). Gewonnen, wenn alle Würfel weg sind.
- Raketen: Würfel mit Raketen-Symbol abschießen, das Symbol steigt auf und fliegt in die Item-Leiste links (Zahl am Fach steigt). Vom Raketen-Fach auf die Form ziehen, Fadenkreuz auf einen Würfel, loslassen: die Rakete fliegt dorthin und sprengt alles im Radius 2. Loslassen neben der Form bricht ab.
- Weitere URL-Parameter (`&autoplay=1`, `&speed=8`, `&perf=1`, `&items=`, `&slots=3` usw.), Shop, Einstellungen, APK: `docs/nutzer-weg-details.md`. Beweis fahren: `npm run proof`, Abschnitte in `docs/proof-abschnitte.md`.
