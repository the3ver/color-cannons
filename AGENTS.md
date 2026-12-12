# Color Cannons

Android-Handyspiel (Hochformat). Eine Voxel-Form dreht sich in der Mitte, Kanonen in Würfelfarben schießen sichtbare Würfel ab. TypeScript, Vite, Three.js, Capacitor.

## Befehle
- `npm run dev`: Dev-Server
- `npm test`: vitest (Logik, Level, Verträge, Autoplay-Bot über alle 30 Level)
- `npm run typecheck`: `tsc --noEmit`
- `npm run build`: Typecheck + Produktionsbuild nach `dist/`
- `npm run proof`: Build + Playwright-Screenshots nach `proof/` (Chromium, 412x915)
- `npm run bench`: Build, dann zwei Tabellen für Level 1, 20, 30. Core (`scripts/bench-core.ts`, ohne Browser): Bot spielt das Level durch, ms je Tick, µs je zerstörtem Würfel, µs je `findTarget`. Browser: Bot spielt je 8 s mit `?perf=1` (Chromium SwiftShader, 412x915, dpr 2), Frame-ms p50/p95, CPU-ms je Frame, Dauer der Würfel-Instanz-Updates, Dreiecke, Draw Calls, Pixelratio. Env: `BENCH_PORT` (4212), `BENCH_LEVELS`, `BENCH_SECONDS`.
- `npm run bench:puzzles`: Bewertet alle 30 Level (`scripts/bench-puzzles.mjs`, `src/core/eval.ts`) gegen gierig (10 Deck-Seeds), zufällig (10 Spieler-Seeds) und Autoplay-Bot ohne Verwerfen. Env: `BENCH_LEVELS`.
- `npm run apk`: Build + `cap sync` + Debug-APK nach `android/app/build/outputs/apk/debug/app-debug.apk`. Braucht `JAVA_HOME` (JDK 25) und `ANDROID_HOME` aus `~/.bashrc`.

## Aufbau
```
src/core/    reine Logik ohne Three.js/DOM: Typen, Palette, Grid, Kamera-Geometrie, Sichtbarkeit (3D-DDA), Rng
src/levels/  Level-Generator, Level-Prüfer, Verdeckungs-Metrik, LEVELS (30 Level)
src/audio/   prozedurale Sounds (Web Audio) hinter GameAudio
src/fx/      Treffer-Partikel hinter HitParticles
src/core/balance.ts Zentrale Balancing-Konfiguration (`BALANCE`: Timings, Feuerrate, Dreh-/Ziehgeschwindigkeit, Lanes, Deck, Shop-Preise, Items, Münzformel, Spezial-Level)
src/core/game.ts  Spielzustand + step() mit 60 Ticks/s, Eingaben tapFront/discard/useItem/setAiming, Ereignisse
src/core/items.ts Item-Registry (`ITEMS`: id, Name, Preis, Wirkung), `Inventory`, `parseInventory`
src/core/bot.ts   Autoplay-Bot (Tests, Proof, ?autoplay=1)
src/pvp/     Online-PvP: Protokoll, Raumcodes, STUN-ICE-Config, Transport-Interface + Trystero-/BroadcastChannel-Transports (`?pvpTransport=broadcast`), Session-Zustandsautomat (ohne Three.js/DOM)
src/render/  Three.js-Ansicht (GameView), liest GameState
src/ui/      DOM-Oberfläche, Level-Liste, Online-PvP-UI (`pvp-ui.ts`), Fortschritt & Einstellungen (localStorage), Gesten
src/platform.ts  Capacitor-Lebenszyklus, Vibration, Zurück-Taste
src/vibrator.ts  JS-Seite des lokalen Android-Plugins GameVibrator (android/app/src/main/java/.../GameVibratorPlugin.java)
src/main.ts  Einstieg, URL-Parameter
android/     Capacitor-Projekt (AGP 9.5.3, Gradle 9.9.3)
scripts/proof.mjs  Screenshots + Context-Loss- und Pause-Prüfung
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
- `src/levels/index.ts`: `LEVEL_SPECS`, `getLevel(id)` (lazy mit Cache) und `LEVELS: readonly Level[]` (lazy), genau 30, `id` 1..30, steigende Schwierigkeit.
- `src/levels/check.ts`: `checkLevel(level): CheckResult`.
- `src/audio/types.ts`: `GameAudio`, `SoundId`; `src/audio/index.ts`: `createAudio()`.
- `src/fx/types.ts`: `HitParticles`; `src/fx/particles.ts`: `createHitParticles()`.

## Sichtbarkeit
Ein Würfel ist sichtbar, wenn die Strecke von seiner Mitte zur Kamera das Grid verlässt, ohne eine andere belegte Zelle zu treffen (`isVisible`, nur Oberflächenwürfel). Kamera: `cameraInGrid(size, angle, tilt)`, Form dreht um die eigene Y-Achse (`angle`) und kippt um die waagerechte X-Achse (`tilt`, effektive Kamera-Erhöhung `28° + tilt` geklemmt auf `0°..70°`), Kamera fest bei +z, 28° erhöht. Bei der Standardneigung 28° (< 45°) ist die Mitte einer flachen Oberseite nicht sichtbar, nur Kanten: Formen tragen sich von außen ab; kippt der Spieler steiler (> 45°), werden auch flache Oberseiten-Mitten sichtbar und beschießbar.

## Level-Prüfer
Ein Level ist gültig, wenn alle drei Regeln gelten:
1. `validateLevelFormat` liefert keine Fehler.
2. Keine Hohlräume, die nur nach unten offen oder ganz geschlossen sind: Jede leere Zelle im Grid ist über leere Nachbarzellen (6er-Nachbarschaft) mit der Luft oberhalb oder seitlich des Grids verbunden. Die Unterseite (unter `y=0`) zählt nicht als Luft. Würfel, die an eine nicht verbundene leere Zelle grenzen, landen in `unreachable`.
3. Jeder Würfel wird beim Abtragen erreicht: in Runden alle Würfel entfernen, die bei mindestens einem von 32 gleichverteilten Drehwinkeln (`cameraInGrid(size, k*2π/32)`) sichtbar sind (`visibleCells`). Bleiben Würfel übrig, wenn eine Runde nichts entfernt, landen sie in `unreachable`.

## Versionen
Version steht synchron in `package.json`, `index.html` (`meta app-version`) und `android/app/build.gradle` (`versionName`); `tests/contracts.test.ts` prüft das. Bis zum ersten Release `v0.1.0` bleibt die Version `0.1.0`, danach erhöht jeder Logik-Commit das Patch-Level.

## Vibration
- Weg: `vibrate()` in `src/platform.ts`. Android: `GameVibrator.vibrate({ pattern })` mit dem ganzen Muster (lokales Plugin in `MainActivity` per `registerPlugin` vor `super.onCreate` registriert; Fehler landen in `console.warn`). Browser: `navigator.vibrate`.
- Grund & Attribute: API 33+ `VibrationAttributes.USAGE_MEDIA`, API 24–32 `AudioAttributes.USAGE_GAME`, volle Amplitude (255) bei Amplitudensteuerung. Nie `USAGE_TOUCH`, `performHapticFeedback` oder `HapticFeedbackConstants`.
- Stolperfalle: Vibrationen ohne Attribute (z. B. `@capacitor/haptics`, `navigator.vibrate` im WebView ist ohnehin wirkungslos) stuft Android 13+ als Touch/Unbekannt ein und verwirft sie still, wenn Touch-Feedback am Gerät aus ist.

## Performance
- Oberflächen-Index: `VoxelGrid` führt je Farbe die Liste der Oberflächenwürfel, `set`/`remove` pflegen sie für die Zelle und ihre 6 Nachbarn. `findTarget` und die Sicht-Scans des Bots laufen nur darüber (`forEachSurfaceCell`). Reihenfolge der Listen ist beliebig: wer einen Würfel auswählt, bricht Gleichstände per Grid-Index (`tests/characterization.test.ts` pinnt Zielfolge und Bot-Ergebnisse).
- Würfel-Instanzen: `src/render/cube-instances.ts`. Nach dem ersten Aufbau prüft ein entfernter Würfel nur seine Zelle und die 6 Nachbarn; Instanzen fallen per Swap-Remove raus, freigelegte kommen hinten dazu, hochgeladen werden nur die geänderten (`updateRanges`). Voller Neuaufbau nur bei `setState` und Context-Restore.
- Würfel: `InstancedMesh` nur mit Oberflächenwürfeln. `RoundedBoxGeometry` mit 2 Segmenten (300 Dreiecke), ab 1000 Würfeln 1 Segment (108), `cubeSegments` in `src/render/view.ts`.
- Schatten: Die runden Würfel werfen keinen Schatten. Ein zweites `InstancedMesh` mit `BoxGeometry` (12 Dreiecke) teilt die Instanzmatrizen und liegt auf `SHADOW_LAYER`, den nur die Schattenkamera sieht.
- Pixelratio passt sich an (`src/render/pixel-ratio.ts`): gleitender Mittelwert > 20 ms für 1 s senkt um 0,25 bis 1,0, < 12 ms für 3 s hebt bis `min(devicePixelRatio, 2)`.
- Headless-Messung läuft in SwiftShader (Software) und schwankt stark mit der Rechnerlast; aussagekräftig sind Dreiecke und CPU-ms. Echte Frame-Zeiten nur auf dem Handy.

## Spielregeln (Kurzfassung, Details in src/core/game.ts)
- 4 Lanes (`LANES` in src/core/game.ts), je ein Platz (nur Kanonen), darunter 2 Warte-Reihen. Die 2 mittleren Kanonen stehen vor der Form (x = ±0,2 × Formgröße, yaw 0), die äußeren sind um die Y-Achse zur Seite gedreht (yaw -0,75 und +0,75 rad) und beschießen die Flanken. Zielwahl und Darstellung (`laneTiltDeg`: Außenspalten um 12° zur Form hin gekippt, Rohre zeigen zur Mitte; `laneArc`: Außenspalten 26 px angehoben, Mittelspalten auf 92 % verkleinert, Halbkreis um die Form; `laneGrid`: Lücke `--side-gap` zwischen Außen- und Mittelspalten) nutzen dieselbe Drehung. Geschosse starten immer in ihrer Kanone auf dem Bildschirm (Proof prüft `data-origins`). Tipp oder Hochwischen auf die vordere Reihe (`tapFront`): Kanone fliegt auf den ersten freien Platz von links (Slot 0..3), sonst `blocked`; hintere Reihe und Deck rücken in der Spalte animiert nach.
- Kanone im Platz: wird nach der Landezeit (ca. 0,35 s, `PLACE_TICKS`) automatisch aktiv, 4,84 Schuss/s auf den nächsten sichtbaren, nicht reservierten Würfel ihrer Farbe, Flugzeit 0,3 s, Treffer sicher. Bei 0 Schuss verschwindet sie. Tipp oder Hochwischen auf eine Kanone im Platz hat keine Wirkung (kein `blocked`).
- Form mit dem Finger frei drehen und kippen (2D-Ziehen auf der freien Fläche ohne Achsensperre, `dragShape`): waagerecht dreht um die senkrechte Karussell-Achse (`angle`), senkrecht kippt um die waagerechte Achse (`tilt`, effektive Kamera-Neigung 0°–70°). Auto-Drehung pausiert, Zielwahl und Sichtbarkeit nutzen den gedrehten und gekippten Stand. Loslassen (`releaseShape`): Form bleibt 2 s (`DRAG_PAUSE_TICKS`) in dieser Lage stehen, dann läuft die automatische Karussell-Drehung von dort weiter; die eingestellte Neigung bleibt erhalten, bis der Spieler sie wieder ändert.
- Wischen nach unten oder lang drücken auf einen Platz: Kanone verwerfen, kostet 1 Stern (min. 0).
- Deck: je Farbe Würfelzahl + bufferPct Schüsse, gemischt per Level-Seed. Bei Rätsel-Leveln (`kind: 'puzzle'`, 19 von 30: ab Level 4 ca. 2/3, mit 3–4 konzentrischen Schalen von außen nach innen) mischt `orderPuzzleDeck` früh verdeckte Schalen-Kanonen als Fallen in die Warte-Reihen und hebt das Sichtbarkeits-Gate beim Ziehen auf (gierig/zufällig blockieren ≥ 70 %, Bot löst ohne Verwerfen). Bei Fun-Leveln (`kind: 'fun'`, 11 von 30: Level 1–3 und jedes dritte ab 6) bleiben alle Farben an der Oberfläche (gierig/zufällig gewinnen ≥ 90 %); nicht-Rätsel-Level mit verdeckten Farben nutzen weiter `orderDeckBySurface` und das Sichtbarkeits-Gate. Deck leer und Würfel übrig: Nachschub exakt für die nicht gedeckten Würfel.
- Farbe fertig: alle Kanonen dieser Farbe verschwinden (Platz, Reihen, Deck).
- Raketen sind Items, keine Lane-Teile. `min(3, round(Würfel / 500))` Würfel je Form enthalten eine Rakete (`rocketCells`, `CUBES_PER_ROCKET`, `MAX_ROCKET_CELLS`, eigener Rng aus `seed ^ 0x5eed`, Deck bleibt unverändert; unter 250 Würfeln keine). Wird so ein Würfel zerstört (Treffer oder Explosion), kommt die Rakete ins dauerhafte Inventar (`state.inventory` + `wallet.v1.items`, Ereignis `itemFound`).
- Shop & Items (`src/core/items.ts`, `src/ui/wallet.ts`): Tipp auf ein offenes Level oder „Weiter“ öffnet den Shop-Bildschirm mit Kontostand und den Items Rakete (60 Münzen, Radius-2-Explosion), Turbo (50 Münzen, doppelte Feuerrate für 10 s / `TURBO_TICKS`) und Joker-Kanone (70 Münzen, 20 Schuss / `JOKER_SHOTS`, trifft jede Farbe) – liegt der Kontostand unter dem günstigsten Item-Preis (`MIN_ITEM_PRICE`, aus `ITEMS` berechnet), wird der Shop übersprungen und das Level startet direkt. Kauf zieht Münzen ab und erhöht `wallet.v1.items` dauerhaft; ohne genug Münzen abgelehnt. „Start“ (bzw. direkter Start beim Überspringen) übernimmt das Inventar aus `wallet.v1.items` in die Item-Leiste; Verbrauch und gefundene Raketen werden sofort zurückgeschrieben.
- Item-Leiste senkrecht am linken Rand (`.item-bar`): je Item (Rakete, Turbo, Joker-Kanone) ein Fach mit Symbol und Anzahl, bei 0 ausgegraut. Vom Raketen-Fach ziehen: Fadenkreuz 48 px über dem Finger (`AIM_OFFSET_PX`), der Würfel darunter leuchtet (Raycast auf die Instanzen, `GameView.pickCube`), die Form hört auf zu drehen (`setAiming`), Kanonen feuern weiter. Loslassen über einem Würfel: `useItem(state, 'rocket', zelle)`, Rakete fliegt 0,6 s vom Fach zu genau diesem Würfel (`rocketLaunch`). Loslassen neben der Form, `pointercancel` oder `lostpointercapture`: nichts passiert, Rakete bleibt. Turbo und Joker-Kanone werden per Tipp ausgelöst (`useItem(state, 'turbo')` / `useItem(state, 'joker')`; Joker landet auf dem ersten freien Platz). `useItem` ohne Bestand, auf leerer Zelle, bei vollen Plätzen (Joker) oder nach dem Sieg: `blocked`. Der Bot benutzt nie Items; jedes Level bleibt ohne Items und ohne Verwerfen lösbar (Bot-Tests).
- Einschlag: alle Würfel mit Mittelpunktabstand <= 2 zur Zielzelle verschwinden, jede Farbe, ein Ereignis `explosion` (keine `hit`-Ereignisse). Getroffene Raketenwürfel geben ihre Rakete ins Inventar. Schüsse auf schon weggesprengte Würfel landen wirkungslos (`fizzle`). Die Rakete explodiert auch, wenn ihre Zielzelle schon leer ist.
- Sterne pro Level in `localStorage` (`color-cannons.progress.v1`), Level n offen, wenn n-1 geschafft.
- Spezial-Level (`src/levels/special.ts`, außerhalb von `LEVELS`, ID-Bereich 201+): „Nur Raketen“ (`id: 201`, `slug: 'rockets-only'`, offen ab Level 5 oder `unlock-all`, eigener Abschnitt in der Level-Liste, überspringt den Shop). Modus `mode: 'rockets-only'` in `src/core/game.ts`: leeres Kanonendeck/Reihen/Plätze (kein `refill`), keine Raketenwürfel, unendlich Raketen mit `∞`-Anzeige und kurzem Cooldown (`ROCKET_COOLDOWN_TICKS`), `wallet.v1.items` bleibt unberührt, Turbo/Joker ausgeblendet/blockiert, Par-Sterne nach Raketenzahl (`starsForRockets`), Sterne unter `id: 201` in `progress.v1`, Münzen nach `rewardTier`.
- Goldmünzen (`src/core/coins.ts`, `levelReward`): Basis `B = 20 + 5n`, Erstlösung (Level noch nicht in `progress.v1`) gibt `5·B` (Level 1: 125, Level 30: 850), Wiederholung `round(B·Sterne/3)`. Kontostand und Item-Zähler liegen in `localStorage` (`color-cannons.wallet.v1` = `{ coins, items }`).

## Nutzer-Weg
- Spiel starten: `npm run dev`, Browser auf Handyformat (z. B. 412x915), Level antippen.
- Ein Level spielen: vordere Kanone antippen oder in einer der beiden Warte-Reihen nach oben wischen (vorderes Teil der Spalte fliegt auf den ersten freien Platz von links und feuert nach ca. 0,35 s Landezeit automatisch). Gewonnen, wenn alle Würfel weg sind.
- Raketen: Würfel mit Raketen-Symbol abschießen, das Symbol steigt auf und fliegt in die Item-Leiste links (Zahl am Fach steigt). Vom Raketen-Fach auf die Form ziehen, Fadenkreuz auf einen Würfel, loslassen: die Rakete fliegt dorthin und sprengt alles im Radius 2. Loslassen neben der Form bricht ab.
- URL-Parameter: `?level=3` startet direkt, `?special=rockets-only` startet das Spezial-Level direkt, `&autoplay=1` lässt den Bot spielen (`autoplay=discard` mit Verwerfen), `&speed=8` beschleunigt (`0.25` Zeitlupe, auch für Effekte). `&perf=1` blendet unten links fps, Frame-ms p50/p95 (2 s), CPU-ms, Draw Calls, Dreiecke und Pixelratio ein. `?level=6&rocketdemo=1` legt Raketen in alle Oberflächenwürfel der Farbe der ersten Kanone von Lane 1, damit ihr erster Treffer sicher eine Rakete freigibt (`src/ui/rocket-demo.ts`, nur für Proof und Vorführung). `&items=rocket:3` setzt das Start-Inventar jedes Levels (nur Proof, nicht in Spielertexten erwähnen).
- Goldmünzen & Shop: Nach jedem Sieg zeigt das Sieg-Overlay `+N Münzen` (bei Erstlösung mit Badge „Erstlösung“ hervorgehoben). Der Kontostand mit Münz-Symbol steht oben links in der Level-Liste und im Shop und bleibt über Reload erhalten (`localStorage` `color-cannons.wallet.v1`). Level antippen sowie „Weiter“ nach einem Sieg öffnen den Shop (Rakete 60, Turbo 50, Joker-Kanone 70), sofern mindestens das günstigste Item bezahlbar ist; sonst startet das Level direkt mit dem vorhandenen Inventar. „Start“ übernimmt das Inventar ins Level.
- Einstellungen: Zahnrad oben rechts in der Level-Liste, im Shop und im Spiel (links daneben die Sterne; Öffnen im Spiel pausiert per `setPaused`, Schließen setzt fort; Android-Zurück-Taste schließt zuerst den Dialog). Schalter für "Sound" (`GameAudio.muted`, Standard an), "Vibration" (`setVibrationEnabled`, Standard an) und "Leistungsanzeige" (Standard aus, schaltet das gleiche Overlay wie `?perf=1` sofort ein/aus; `?perf=1` erzwingt weiter an), gespeichert in `localStorage` (`color-cannons.settings.v1`).
- Screenshots: `npm run proof` schreibt `proof/1-level-list.png`, `2-game-projectiles.png`, `3-win.png`, `4-after-context-restore.png`, `5-outer-lanes.png` (nur äußere Lanes feuern), `6a/6b/6c-drag-*.png` (Form mit dem Finger frei drehen & kippen: vorher, diagonal gehalten, nach 2-s-Pause mit fortgesetzter Drehung und erhaltener Neigung), `7a-rocket-cubes.png` bis `7h-miss-unchanged.png` (Raketenwürfel und leeres graues Fach, aufsteigendes Symbol, Item-Leiste mit gefundenen Raketen, Fadenkreuz über markiertem Würfel bei angehaltener Drehung, Flug, Krater; prüft Explosion genau an der gezielten Zelle und >= 10 entfernte Würfel; Loslassen neben der Form ohne Wirkung; lostpointercapture beendet das Zielen), `8-rocket-montage.png` (Zeitlupe Start bis Explosion, Python PIL), `9-items-360.png` (Item-Leiste bei 360 px ohne Überlappung mit HUD und Lanes), `11-settings.png` (Einstellungen-Dialog, Vibration aus und Leistungsanzeige an bleiben nach Reload erhalten, Leistungsanzeige schaltet `.perf-overlay` sofort ein/aus, 360-px-HUD ohne Überlappung, Pause/Fortsetzen im Spiel), `12a-coins-first-win.png`, `12b-coins-list.png`, `12c-coins-repeat-win.png` (Erstlösung +125 hervorgehoben, Kontostand in Liste und nach Reload, Wiederholung +25 auf 150) und `13a-shop-before.png`, `13b-shop-after.png`, `13c-shop-in-level.png` (Shop vor/nach Kauf, Ablehnung ohne genug Münzen, Item-Leiste im Level, Turbo-Verbrauch und Reload-Persistenz) sowie `14-next-level-shop.png` (Sieg -> „Weiter“ öffnet Shop des nächsten Levels, „Start“ startet es) und `15-l{4,7,10}{a-puzzle-start,b-puzzle-peeled}.png` (Rätsel-Level am Start mit intakter Außenschale und nach Freilegung innerer Schalen per Autoplay) sowie `16a-tutorial-t1-step1.png` bis `16g-tutorial-abort-settings.png` (Tutorial T1 Tippen, Farbregel, T2 Ziehen, Tutorial-Shop mit 60 Münzen, T3 Rakete bei 360 px, Überspringen -> Level 1, Wiederholen aus den Einstellungen und Abbrechen -> Level 1; Sprechblase im Bild, frei von Kreis, HUD, Item-Leiste, Plätzen und Kanonen; Wallet und Fortschritt unverändert, kein Tutorial nach Reload und für Bestandsspieler) sowie `17a-special-list.png` bis `17d-special-360.png` (Spezial-Level „Nur Raketen“: vor Level 5 gesperrt, ab Level 5 offen, überspringt Shop, `∞`-Anzeige, Board/Turbo/Joker ausgeblendet, 2 Explosionen ohne Raketenwürfel, `wallet.v1` unberührt, 360 px überlappungsfrei, Rückkehr zu normalem Level stellt Board und Raketenbestand wieder her). Proof-Abschnitte mit leerem Speicher setzen `color-cannons.tutorial.v1`, sonst startet das Tutorial statt der Level-Liste. Der Proof bricht bei Browser-Fehlern ab.
- Auf dem Handy: `npm run apk`, APK installieren (`adb install -r android/app/build/outputs/apk/debug/app-debug.apk`).
- APK aus GitHub: Workflow `.github/workflows/apk.yml` baut bei jedem PR (Artifact `color-cannons-apk`) und hängt bei einem Tag `v*` die Datei `color-cannons-<tag>.apk` an das Release. Auf dem Handy: Release-Seite öffnen, APK laden, Installation aus unbekannten Quellen erlauben. Tag-Version muss `package.json` entsprechen. Jeder CI-Build signiert mit einem neuen Debug-Schlüssel: vor einem Update die alte Version deinstallieren (Spielstand geht dabei verloren).
