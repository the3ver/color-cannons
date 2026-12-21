# Tempo

- Dauer-Grenzen (`BALANCE.duration`, `durationStatus` in `src/core/eval.ts`): aufmerksame Strategie, Simulationszeit, L1-50 <= 180 s, L51-100 <= 300 s; bis +20 % nur Warnung (`console.warn` in `tests/duration-<start>-<ende>.test.ts`, ein Abschnitt je Welt aus `WORLDS`, `tests/suite-coverage.test.ts` prüft Lückenlosigkeit), darüber rot. `npm run bench:puzzles` zeigt die Dauer je Level (Spalte "Dauer aufmerksam") und zählt Rot als Fehler. Nach Änderungen an Feuerrate, Würfelzahl oder Bot neu messen.
- Würfel-Cap ~5200: Größen in `src/levels/index.ts` begrenzen die Würfelzahl (Ausreißer bis 6859 wurden verkleinert, keine Nachbearbeitung der Voxel). `tests/levels.test.ts` pinnt die Hashes.
