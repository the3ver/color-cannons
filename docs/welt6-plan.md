# Plan Welt 6 "Weltraum" (L126-150), Basis main c953be8 / 0.4.67

**Vorab gemessen.** Ich habe Kraftfeld, die drei Formen, alle 25 Level und den Laser als Prototyp im Speicher simuliert (Vite-Plugin, keine Datei geändert, `git status` sauber). Mit den Seeds unten bestehen alle 25 Level die Schwellen aus `eval.ts`: Bot gewinnt ohne Verwerfen, Rätsel/Fun/Bonus-Grenzen und Dauer ok.

Nicht gemessen sind Traktorstrahl, Motiv-Färbung (dort lief `sectors` als Ersatz), Rendering und Layout. Die Formen im Repo werden minimal abweichen, deshalb muss PR F neu messen und Seeds notfalls nachziehen.

## 1. Entscheidungen

### Mechanik: Kraftfeld (`mechanics.shields?: boolean`, Karte `shield`)
**Begründung:** Laut Design-Bewertung reicht in Rätseln die Faustregel "tippe die sichtbare Farbe". Das Kraftfeld bricht sie: Würfel sind sichtbar, aber erst nach dem Generator treffbar.
- Muschel: öffnet nach Zeit, man wartet.
- Schloss-Stein: braucht eine ganze Farbe.
- Kraftfeld: räumlich, ein gezielter Treffer genügt.

**Regeln**
- `pickShields(level, grid, seed)` läuft in `createGame` nach `pickClamCells`, mit `Rng(seed ^ 0x5f1e1d)`.
- Generator-Kandidaten:
  - Oberflächenwürfel, bei Neigung 0 aus mindestens 6 der 32 Winkel sichtbar.
  - Kein Schloss-Stein, kein Zell-Marker, keine Muschel, kein Eis, kein zweistufiger Würfel.
- Kandidaten mischen, der Reihe nach nehmen, wenn der Abstand zu allen gewählten > 2·Radius ist. So liegt nie ein Generator in einem fremden Feld, und keine Sperre kann im Kreis laufen.
- Feld: alle Würfel mit Mittelpunktabstand 0 < d ≤ 3 (auch innere), außer Schloss-Steinen.
- `BALANCE.shields = { cubesPerGenerator: 900, min: 3, max: 5, radius: 3 }`. Passen weniger als `min` hinein, dann eben weniger.
- Zustand: `state.shieldOf: Map<Zelle, Generatorzelle>`, dazu `shieldGenerators: Set<number>`.
- Kanonen und Joker zielen nie auf Zellen in `shieldOf`. Der Generator hat eine normale Farbe und 1 Treffer.
- `destroyCubes` ist die einzige Stelle: Fällt der Generator (egal wodurch), alle seine Einträge löschen und Ereignis `shieldDown { generator, cells }`. Fällt ein Feldwürfel, seinen Eintrag löschen. Beides vor `triggerCellMarks`.

**Zusammenspiel**
- Rakete, Netz, Beben, Bohrer, Resonanz und Sporen wirken durch das Feld, wie bei Muscheln.
- Muschel im Feld: beide Sperren gelten. Zweistufig im Feld: normal, sobald das Feld aus ist.
- Endspurt ist unkritisch: Solange ein Feld steht, lebt die Generatorfarbe.
- Nicht mit `lockedColumn` kombinieren, weil die Generatorfarbe in der Spalte festsitzen kann. Test darauf.

**Sichtbarkeit: Pflicht, sonst lügen Bench und Blockade-Prüfung**
- `visibleColorMask(grid, mask, tilt, skip?)` bekommt den vierten Parameter.
- Alle Aufrufe mit Spielzustand übergeben `shieldOf`: `drawVisibleCannon`, `fillRows`, `refillIfNeeded`, `isBlocked`, `isAttentiveBlocked`, `tryTiltForVisibility`, Bot.
- `attentiveAct` und `visibleCounts` im Bot zählen Feldwürfel nicht. Muscheln zählen weiterhin mit.
- Sonst braucht der Bot nichts Neues. Ein Bonus für Generatorfarben half in der Messung nicht zuverlässig.

**Darstellung**
- Ein `InstancedMesh` mit durchsichtigen Kugeln (Radius 3,6, Alpha ≤ 0,18, Wabenrand, `depthWrite: false`, `raycast` aus) und eines für die Antenne am Generator: höchstens +2 Draw Calls.
- Toast "Kraftfeld aus!".
- Kartentext: "Ein Kraftfeld schützt die Würfel rund um seinen Generator. Kanonen treffen sie erst, wenn der Generator mit der Antenne weg ist. Raketen gehen hindurch."
- Hilfen: `?shields=1`, `data-shields` (Zahl der Generatoren).

**Verworfen**
- Schwarzes Loch (Würfel rutschen nach): bricht den nur entfernenden Instanz-Pfad und die festen Schusszahlen.
- Wurmloch-Paare: schießen von allein auf die Rückseite, also Schauwert ohne Wahl.
- Kreisender Mond als Sichtsperre: wieder Warten wie bei der Muschel.
- Pulsar (Farbwechsel): zerstört "ein Schuss je Würfel" und das wichtigste Lesesignal.

### Item: Traktorstrahl (`tractor`, 300 Münzen, `unlockWorld: 6`, neues Targeting `'slot'`)
**Begründung:** Es gibt schon drei Flächen-Löscher. Dieses Item löst dagegen die Blockade im Kern des Spiels. Der Joker hilft bei vollen Plätzen nicht, Verwerfen kostet einen Stern.

**Regeln** (`tractorBeam(state, slot): boolean`, eigener Eingabeweg wie `recolorCannon`; `useItem` meldet `blocked`)
- Kanone verlässt den Platz und geht mit ihren Restschüssen ans Ende von `state.deck`. Kein Stern weg.
- Danach `fillRows(state, true)`, falls eine Reihenzelle leer ist.
- Auch eine noch landende Kanone ist erlaubt. Schüsse im Flug laufen weiter.
- `blocked`: kein Bestand, leerer Platz, Joker-Kanone, nicht `playing`, Modus nicht `normal`.
- Ereignis `tractor { slot, cannon }`.

**Bedienung:** Fach antippen, Hinweis "Kanone auf einem Platz wählen", Platz antippen. Zweiter Tipp auf das Fach bricht ab. Vorlage ist `beginPick`/`pickCannon` (`src/ui/app.ts` ab ca. 1747). Symbol: UFO mit Strahl. Der Bot nutzt es nicht.

**Reihenfolge:** `turbo, rocket, joker, recolor, tractor, net, quake`.

### Spezial-Level: "Laser-Schnitt" (id 206, slug `laser-cut`, Modus `lasers-only`)
**Begründung:** Der Laser schneidet entlang der Blickrichtung, also zählt der Drehwinkel. In der Messung liegt gezieltes Spiel klar vor Zufall. Der Laser gibt es nur hier, wie die Sporen, damit kein vierter Flächen-Löscher in den Shop kommt.

**Regeln**
- Ziehen auf einen Würfel wie bei der Rakete, wirkt sofort, Abklingzeit 0,25 s.
- Strahl von `cameraInGrid(size, angle, tilt)` durch die Mitte der Zielzelle, über die ganze Länge der Form.
- Entfernt alle Würfel mit Abstand zur Geraden ≤ 1,8 (`d² ≤ r² + 1e-9`), in Grid-Index-Reihenfolge, über `destroyCubes` mit Ursache `'laser'`.
- Bot: sichtbare Zelle mit den meisten Treffern, Gleichstand per kleinstem Index.

**Werte**
- Form `spaceship` 12x14x12, `sectors`, 6 Farben, Seed 20601, `kind: 'fun'`, 424 Würfel.
- `worldId: 6`, `unlockAfterLevel: 130`, `rewardTier: 130`, `laserPar: [20, 26]`.
- Messung: gezielt 16-19 Schüsse. Zufall über 100 Seeds: p10 21-22, Median 23-25, p90 25-27.
- In PR G neu messen. Ziel: Zufall holt 3★ in höchstens 10 % der Seeds.

### Formen (alle durch `inThickShape`, je ein `motif`-Zweig mit allen 6 Farben außen)
nx, nz in -1..1; ny in 0..1; sy = 2·ny - 1; r = hypot(nx, nz).

| Form | Geometrie | Motiv |
|---|---|---|
| `spaceship` | Rumpf ab ny ≥ 0,12: t = (ny-0,12)/0,88, R = 0,5 bis t = 0,55, danach 0,5·√(1-((t-0,55)/0,45)²). Düse ny < 0,16, r ≤ 0,36. 4 Flossen ny < 0,42: Reichweite 1-0,5·ny/0,42, halbe Breite max(0,13; 2,01/size.x) | Rumpf blau/gelb gestreift, Nase rot, Flossen orange/lila, Düse grün |
| `saturn` | Kugel hypot(nx/0,66; sy/0,92; nz/0,66) ≤ 1. Gekippter Ring 0,6 ≤ r ≤ 1, \|sy·size.y/2 - 0,3·nx·size.x/2\| ≤ 1,3 Würfel | Bänder orange/gelb/rot, Ring blau/lila, Polkappe grün |
| `satellite` | Körper \|nx\| ≤ 0,34, \|sy\| ≤ 0,62, \|nz\| ≤ 0,5. Arme \|nx\| ≤ 0,5, \|sy\| ≤ 0,12, \|nz\| ≤ 0,16. Paneele \|nx\| ≥ 0,44, \|sy\| ≤ 0,44, \|nz\| ≤ max(0,16; 2,01/size.z). Mast 0,55 < sy < 0,8, r ≤ 0,16. Schüssel sy ≥ 0,72, r ≤ 0,42 | Paneele blau/lila, Körper gelb/orange, Schüssel rot, Mast/Arme grün |

`saturn` nie mit `wave-shells` oder `cap-shells`: aufmerksames Spiel gewann dort nur 0-4 von 6 Läufen.

### Palette und Szenerie
- `WORLD_PALETTES[6] = [0xe0245e, 0xff8a30, 0xffea80, 0x2ed8a3, 0x4db4ff, 0x9a4dff]` (Roter Riese, Jupiter, Sternenlicht, Polarlicht, Neptun, Nebel).
- `--bg-top: #0d1030`, `--bg-bottom: #241546`.
- Gerechnet mit den Formeln des Tests: Paar 0,192 (≥ 0,12), Deuteranopie 0,121 und Protanopie 0,117 (≥ 0,06), Hintergrund 0,457/0,395 (≥ 0,12).
- `--world-sky`: kleine Sterne, blasser Nebel. `--world-scenery`: Mondoberfläche mit Kratern, Kuppelstation, entfernter Ringplanet. Alles gedämpft, hinter der Form keine Würfelfarben und keine großen hellen Flächen.
- Farbsymbole brauchen keine Änderung, nur Sichtprüfung auf Gelb und Lila.

### Level-Tabelle (alle 6 Farben, Takt wie Welt 5: 15 Rätsel, 8 Fun, 2 Bonus)
K = Kraftfeld, ? = `hiddenBackRow`, 2 = `twoStage`, S = `lockStones`, C = `colorCombo`, LC = `lockedColumn` Spalte 3. "Aufm." = Siege aufmerksam von 10.

| L | Name | Art | Form / Muster | Größe | Mechanik | Seed | Würfel | Aufm. | Dauer s |
|--:|---|---|---|---|---|--:|--:|--:|--:|
| 126 | Startrampe | R | lighthouse / cap-shells | 19x19x19 | - | 12601 | 3103 | 7 | 206 |
| 127 | Raumschiff | F | spaceship / motif | 22x24x22 | - | 12701 | 2044 | 10 | 79 |
| 128 | Schildstation | R | octagon / wave-shells | 15x15x15 | **K** | 12801 | 2775 | 9 | 85 |
| 129 | Ringplanet | F | saturn / motif | 24x17x24 | C | 12901 | 2724 | 10 | 96 |
| 130 | Mondbasis | R | castle / wave-shells | 18x18x18 | S+2 | 13001 | 3516 | 7 | 107 |
| 131 | Satellit | F | satellite / motif | 24x24x18 | - | 13101 | 1616 | 10 | 75 |
| 132 | Sternenstaub | B | sphere / rings | 16x16x16 | rocket,coin,time,treasure + `coinChain` | 13201 | 2176 | 2,4★ | 75 |
| 133 | Geleitschiff | R | spaceship / cap-shells | 24x24x24 | K+? | 13301 | 2752 | 9 | 87 |
| 134 | Frachtmodul | R | box / chomper-core | 16x16x16 | 3 Plätze+? | 13401 | 4032 | 10 | 185 |
| 135 | Funksonde | R | satellite / band-shells | 24x24x18 | - | 13504 | 1616 | 10 | 68 |
| 136 | Monolith | R | obelisk / cap-shells | 18x24x18 | LC Farbe 2+S | 13604 | 4688 | 10 | 89 |
| 137 | Supernova-Piñata | F | sphere / pinata | 19x19x19 | - | 13701 | 3695 | 10 | 122 |
| 138 | Sternentor | F | star / sectors | 23x23x23 | rocket,resonance,drill | 13801 | 4531 | 10 | 133 |
| 139 | Saturnkern | R | saturn / chomper-core | 24x17x24 | - | 13901 | 2724 | 10 | 87 |
| 140 | Marstempel | R | ziggurat / cap-shells | 19x19x19 | ? | 14001 | 4099 | 8 | 101 |
| 141 | Schildkreuzer | R | spaceship / wave-shells | 24x24x24 | K+2 | 14101 | 2752 | 7 | 121 |
| 142 | Sternwarte | F | dome / sectors | 19x19x19 | C+K | 14201 | 4231 | 10 | 128 |
| 143 | Zeitschleife | R | hourglass / band-shells | 20x22x20 | - | 14301 | 2904 | 9 | 89 |
| 144 | Kometengold | B | diamond / checker | 17x17x17 | rocket,coin,treasure + `coinChain`, `chainRockets` | 14401 | 1525 | 3,0★ | 60 |
| 145 | Schildsonde | R | satellite / cap-shells | 24x24x18 | K | 14504 | 1616 | 10 | 75 |
| 146 | Asteroid | R | d20 / wave-shells | 20x21x20 | LC Farbe 1+? | 14601 | 4716 | 6 | 136 |
| 147 | Prismaschild | R | prism / cap-shells | 19x20x19 | K+S | 14704 | 4606 | 6 | 99 |
| 148 | Raumkapsel | F | matryoshka / sectors | 22x22x22 | rocket,drill | 14801 | 4784 | 10 | 127 |
| 149 | Ringriese | F | saturn / motif | 24x20x24 | - | 14901 | 3064 | 10 | 113 |
| 150 | Galaxiekrone | R | crown / cap-shells | 21x22x21 | K+2+?+S | 15019 | 5049 | 6 | 162 |

- L126 ist eine Erholung nach L125 und hat bewusst keine neue Regel. K kommt bei L128 dazu (+36 % Würfel, Grenze 50 %).
- Kleine Level (131, 135, 144, 145) bilden den Sägezahn.
- L146, L147 und L150 liegen genau auf der Grenze von 60 %. Bei Abweichung zuerst andere Seeds suchen.
- L150 hat genauso viele Würfel wie L125 und erfüllt die Untergrenze 5000 in `tests/levels.test.ts:46`.

## 2. PR-Schnitt

Reihenfolge: **A → (B, C, E nacheinander bei Gemini ‖ D bei Claude) → F → G**. F braucht B, C und D. G braucht B und F. E ist für F nicht zwingend, sollte aber vorher drin sein.

| PR | Inhalt | Umsetzer | Review | Version | Proof-IDs |
|---|---|---|---|---|---|
| A | Umbau | Gemini | Claude | 0.4.68 | keine neuen (9, 10, 20, 28, 41 erneut) |
| B | 3 Formen | Gemini | Claude | 0.4.69 | keine (`shape-preview.mjs`) |
| C | Palette, Szenerie | Gemini | Claude | 0.4.70 | keine (Einzelbild) |
| D | Kraftfeld | **Claude** | Gemini | 0.4.71 | **64** |
| E | Traktorstrahl | Gemini | Claude | 0.4.72 | **65** Item, **66** Shop W6 |
| F | Level, Welt aktiv, PvP | Gemini | Claude | 0.4.73 | **68** Welt 6 |
| G | Laser-Schnitt | Gemini | Claude | 0.4.74 | **67** |

- Höchste belegte Proof-ID ist 63, also ist ab 64 frei.
- Claude baut nur D, weil es Ziellogik, Sichtbarkeit, Bot und Rendering zugleich berührt.
- Wird außer der Reihe gemergt, nimmt der spätere PR beim Rebase die nächste freie Version.

### A: Umbau, kein Verhaltenswechsel
Fest verdrahtet und jetzt abzuleiten:
- `scripts/bench.mjs:4,13`: Standard "1,20,30,125" → letztes Level aus `LEVEL_COUNT`. Dazu `AGENTS.md:13`, `docs/befehle-proof-bench.md:6`.
- `scripts/proof.mjs:769,805,843,866,1277,1284,1298,1330` und rund 13 Stellen in `tests/app.test.ts` (773 bis 2320): fester `data-items`-Text → Helfer `itemsText({ rocket: 1 })` aus `ITEM_IDS`.
- `scripts/proof.mjs`, Abschnitt 9 (ab 871): feste Item-Liste und `slots !== 6` → `ITEM_IDS`.
- `scripts/proof.mjs:2203,2263-2265`: "5 pills" und Dateiname `20c-…-w5.png` → letzte Welt.
- `scripts/proof.mjs:3334,3337,3675`: L103/"world5"/"W1-W5" → aus `WORLDS`.
- `scripts/proof.mjs:4738-4744`: feste Spezial-Liste → `SPECIAL_LEVEL_SPECS`.
- `tests/puzzle-suite.ts:28-52`: ab L31 Fünferblöcke aus `LEVEL_COUNT`.
- `tests/levels.test.ts:145` (`motifIds`) und `tests/bonus-pack.test.ts:264` (`BONUS_IDS`) → aus `LEVEL_SPECS`.
- `tests/world-palettes.test.ts:91,100`: `STAGED_WORLDS` (leer) wieder einführen. Muss rot werden, sobald die Welt in `WORLDS` steht. Sonst kann C nicht vor F mergen.
- `tests/proof-lib.test.ts:262`: Wächter um 125, 5 Welten und 6 Fächer erweitern.
- Doku mit festen Zahlen: `AGENTS.md:47`, `docs/proof-abschnitte.md:7`, `docs/welt-themen.md:3`.

Bleibt fest: `LEVEL_COUNT` (`src/core/types.ts:30`; core darf levels nicht importieren, der Vertragstest sichert es), Level-Hashes, `EXPECTED_INTRO`, `WORLD_MAX_CUBES`. Das CSS hat keine feste Weltenzahl, die Pillen brechen um.

**Beweis:** Level-Hashes unverändert, `check:full`, Proof 9,10,20,28,41.

### B: Formen
- Dateien: `src/levels/generator.ts`, `tests/shapes.test.ts`.
- Tests wie der Block "reef shapes" (ab 222): 3 Größen, 2x2x2-Dicke, ein Stück, 6 Farben, deterministisch, Bot gewinnt, je ein Geometrie-Merkmal. Greedy bei `motif` ≥ 95 % über 20 Seeds.

### C: Thema
- Dateien: `src/core/palette.ts`, `src/style.css` (nach dem Block ab 3417), `tests/world-palettes.test.ts` (`STAGED_WORLDS = {6}`), `docs/welt-themen.md`.
- Beweis: Bild 412x915 mit allen 6 Farben und Symbolen, plus 360x640.

### D: Kraftfeld
- Commit 1 (Umbau): `skip` in `visibleColorMask` und eine gemeinsame `blockedCells(state)` für Muscheln und Felder.
- Dateien: `src/core/{types,balance,game,visibility,eval,bot}.ts`, `src/render/{stage-fx,view,cube-instances}.ts`, `src/ui/{mechanics,mechanic-toast,app}.ts`, `src/main.ts`, Doku.
- Tests: `tests/shields.test.ts` mit Auswahl, Überlappungsfreiheit, Sperre, Freigabe durch jede Ursache, Joker, Kombis, Determinismus, Bot-Sieg. Dazu `PENDING_LEVELS` + `shield` in `tests/mechanics.test.ts`.
- Proof 64: a Karte, b Feld an, c Feld aus.
- Übergabe an F: `EXPECTED_INTRO[128] = 'shield'`, `PENDING_LEVELS` leeren.

### E: Traktorstrahl
- Dateien: `src/core/{balance,items,game}.ts`, `src/ui/{app,item-icons}.ts`, `src/style.css`, Tests `items`, `shop-items`, neu `tractor`, Doku.
- Bis F bleibt das Item über `itemWorldExists` verborgen. Proof 66 meldet bis dahin "skipped".
- Proof 65: a volle Plätze, b Platz frei, Deck +1, Sterne gleich.
- Abschnitt 9 mit 7 Fächern zusätzlich auf 360x640, 360x700, 412x732, 412x915.

### F: Level
- Dateien: `src/levels/{worlds,index,schedule}.ts`, `src/core/types.ts` (150), `src/pvp/protocol.ts` (4 → **5**) samt `tests/pvp-protocol.test.ts:53`.
- Tests: je 5 Dateien `bot-levels-*` und `puzzles-*` (126-130 bis 146-150), `duration-126-150.test.ts`, 25 Hashes, `WORLD_MAX_CUBES[6] = 5300`, `STAGED_WORLDS` leeren, `PENDING_SPECIAL_WORLDS = {6}` (`tests/special.test.ts:105`).
- Neuer Test: `shields` nie zusammen mit `lockedColumn`.
- Beweis: `BENCH_LEVELS=126,…,150 npm run bench:puzzles`; `npm run bench` mit L125 und L150 im selben Lauf (ms/Tick, Dreiecke, Draw Calls vergleichen).
- Proof 68: Liste Welt 6, L126, L138, L150, Layout in den vier Größen. Dazu 10, 20, 27, 29, 64, 66.

### G: Spezial-Level
- Commit 1 (Umbau): Die drei parallelen Item-Modi in eine Tabelle ziehen. Stellen: `game.ts:318,1464-1555`, `cell-marks.ts:70,88`, `app.ts:1567,1712-1755,2035,2445,2591,2624,2755`. `SporeItemId` → `SpecialItemId = 'decay' | 'laser'`.
- Danach `special.ts`, `balance.ts`, `bot.ts`, Karte `laser-cut`, Strahl-Effekt (1 Draw Call), `PENDING_SPECIAL_WORLDS` leeren.
- Tests: Strahlgeometrie, Determinismus, Par gegen 100 Zufalls-Seeds bei 20/60/150 Ticks Wartezeit.
- Proof 67: a Liste, b vorher, c nachher, d Sieg. Dazu 41.

### Erwartete Konflikte
- Version (5 Dateien), `scripts/proof.mjs`, `docs/proof-abschnitte.md`: bei jedem PR. Neue Abschnitte direkt hinter 63 in ID-Reihenfolge.
- D gegen E: `balance.ts`, `game.ts` (Ereignis-Union), `app.ts`. Alles additiv, der spätere PR rebased.
- B, C und E laufen bei Gemini nacheinander, also ohne Konflikt untereinander.

## 3. Risiken
1. **Bot-Sackgassen mit Kraftfeld:** Im Prototyp blieb der Bot auf L115 (Welt 5) mit Feld ohne Verwerfen stecken, Ursache ungeklärt. Die 7 Welt-6-Level mit Feld sind mit den Seeds oben gelöst. Regel: anderer Seed statt Bot-Sonderlogik.
2. **7 Item-Fächer auf 360x640:** Schon 6 Fächer waren knapp (`style.css:3791`). Rechnerisch 7·44 + 6·4 = 332 px. Kollidiert es, dann bei `max-height: 700px` zwei Spalten (4+3), nicht unter 44 px gehen.
3. **Lesbarkeit der Felder:** Die Kugeln dürfen die Würfelfarben nicht verfälschen. Prüfen an L147 und L150 auf 360 px. Notfalls nur Rand und Waben zeichnen.
4. **Vier Mechaniken auf L150:** bewusst als Finale wie L125. Fällt "aufmerksam" unter 60 %, zuerst `lockStones` streichen.
5. **Sterne-Par des Lasers:** Zwischen Bot (bis 19) und Zufall (p10 21) liegen nur wenige Schüsse. Nach jeder Änderung an Form oder Radius neu messen.
6. **PvP:** D ändert die Core-Logik, das Protokoll steigt erst mit F. Zwischen D und F kein Release-Tag.
7. **Gemini als Engpass:** 6 von 7 PRs laufen dort nacheinander. Verzögert sich F, kann Claude G übernehmen; Umbau und Core gehen vor F, das Eintragen in Welt 6 erst danach.
8. **Proof-Sperre:** Sie liegt in `/tmp`. Hat Geminis Container ein eigenes `/tmp`, greift sie nicht übergreifend. Proof-Läufe dann absprechen.

### Critical Files for Implementation
- /home/dev/repos/color-cannons/src/core/game.ts
- /home/dev/repos/color-cannons/src/core/visibility.ts (mit `eval.ts` und `bot.ts`)
- /home/dev/repos/color-cannons/src/levels/generator.ts (mit `index.ts`, `schedule.ts`, `special.ts`)
- /home/dev/repos/color-cannons/src/ui/app.ts
- /home/dev/repos/color-cannons/scripts/proof.mjs
