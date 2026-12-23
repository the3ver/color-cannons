# Einführungstakt (Mechaniken nach Welten)

- `src/levels/schedule.ts` (`LEVEL_MECHANICS`) ist die einzige Stelle für Level-Mechaniken; `index.ts` hält nur Form, Muster, Größe, Seed. Jede Mechanik gehört genau einer Welt und kommt nur dort vor; überall gibt es nur Rätsel, Endspurt und die Bonus-Regeln (Münz-Kette, Zeit-Würfel, Schatzkern).

| Welt | Mechaniken (erstes Level) |
|---|---|
| 1 Blumenwiese | Farb-Combo (L8), Piñata (L13) |
| 2 Wüste | Schloss-Stein (L27), Gesperrte Spalte (L31) |
| 3 Eiswelt | Zweistufig (L52), Nischen & Kippen (L56, Muster `niche-shells`), Resonanz (L60) |
| 4 Vulkan | Raketen-Würfel (L76, genau 1 je normalem Level), Bohrer (L77), Ketten-Raketen (L81, Bonus) |
| 5 Korallenriff | Muschel (L103), Verdeckte Kanonen (L105) |
| 6 Weltraum | Kraftfeld (L128), 3 Plätze (L130) |

  Überall: Rätsel L4, Bonus mit Münz-Kette L15, 6. Farbe L18 (L1-17 höchstens 5 Farben), Zeit-Würfel L26, Schatzkern L39. Kombinationen nur aus Mechaniken derselben Welt.
- `tests/mechanic-schedule.test.ts`: höchstens 1 neue Mechanik je Level, nie mit Größensprung (> 50 % Würfel), jede Mechanik nur in ihrer Welt (`WORLD_MECHANICS`) und mindestens in 2 Leveln, und die Einführungen liegen exakt auf diesem Plan. Neue Mechanik = Plan und Test gemeinsam ändern.
- Speicherformat: `src/ui/storage-version.ts` (`STORAGE_VERSION`, Schlüssel `color-cannons.storage`); weicht der Wert ab, löscht `main.ts` beim Start alle `color-cannons.*`-Einträge. Bei inkompatiblen Spielstand-Änderungen Version erhöhen. Der Proof setzt den Schlüssel im Init-Skript.
