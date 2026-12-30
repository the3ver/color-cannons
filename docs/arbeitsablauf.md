# Arbeitsablauf

Technische Regeln für Worktrees, Pull Requests, Releases, Level-Änderungen und den Proof.

## Worktree

Jeder Git-Worktree braucht ein eigenes `node_modules`-Verzeichnis. Fehlt es, schlagen der Pre-Commit-Check (`scripts/hooks/pre-tool-guard.mjs`) und der Stop-Hook (`stop-check.mjs`) fehl. Richte `node_modules` per `npm ci` oder als Symlink ein. Führe `npm ci` nie in einem Worktree aus, dessen `node_modules` ein Symlink ist, weil `npm ci` sonst das Zielverzeichnis im Haupt-Checkout leert.

Beide prüfen den Checkout, in dem die Session arbeitet (`cwd`), der Commit-Check auch das Ziel von `cd <pfad> && git commit` und `git -C <pfad> commit`. Lässt sich das Ziel nicht bestimmen (Variable, Subshell, Ordner entsteht erst im selben Befehl), blockt er: Schreib dann `git -C <absoluter Pfad> commit` als eigenen Befehl.

## Pull Request und Merge

- Der PR-Body braucht einen Abschnitt `## Merge Danger` mit den Zeilen `**Door:** two-way (...)` und `**Blast Radius:** small (...)` (oder der passenden strengeren Einstufung).
- Setze Draft-PRs vor dem Merge mit `gh pr ready` auf bereit.
- Vor dem Merge gehört ein PR-Kommentar im Format `Reviewed-SHA: <vollständige SHA> (Reviewer: <Name>)` für den aktuellen HEAD-Commit in den PR. Danach folgt der Merge mit `gh pr merge --merge`.
- Der Branch `main` ist geschützt. Der CI-Check `build` ist Pflicht, direkte Pushes und Force-Pushes auf `main` sind gesperrt.
- Löse Merge-Konflikte nie mit `git checkout --ours` auf ganze Dateien. Nach einem Merge auf `main` brauchen offene PRs oft eine Konfliktlösung. Führe Versionsdateien Block für Block auf die höhere Version zusammen und aktualisiere alle vier Stellen danach mit `node scripts/bump-version.mjs <version>`. Übernimm bei Konflikten in `AGENTS.md` den Stand aus `main` und füge deine eigene Ergänzung dort wieder ein.

## CI: Gelöschte Tests

Der CI-Schritt "Check for deleted tests" (`scripts/check-deleted-tests.ts`) vergleicht Testtitel aus `it(...)` und `test(...)` gegen den Basis-Branch. Ein umbenannter Testtitel zählt als gelöscht und lässt den Check fehlschlagen.

Behalte bestehende Testtitel bei, wenn sich nur Messwerte oder Raten ändern. Für Tests mit alten Feuerraten lässt sich die Rate über `createGame(level, { fireShots: 121 })` pinnen.

Wenn ein Test absichtlich entfällt, vergib das PR-Label `tests-removed` und nenne den Grund im PR-Body in einer Zeile `Tests entfernt: ...`. Schließe den PR danach und öffne ihn erneut. Das Label allein startet keinen Workflow-Lauf, und ein Rerun nutzt den alten Event-Payload ohne das neue Label.

## Release

Erstelle ein Release nur im Auftrag des Repo-Besitzers.

1. Prüfe auf dem Ziel-Commit, ob `package.json` die gewünschte Version trägt.
2. Lege den Tag `v<version>` an und pushe ihn (`git tag v<version> && git push origin v<version>`).
3. Erstelle direkt danach das GitHub-Release mit `gh release create v<version> --notes-file <datei>`. Der Tag-Workflow `.github/workflows/apk.yml` baut die Debug-APK und hängt sie an das Release an.

## Level-Änderungen und Proof

- Änderungen an Levelgröße oder Seed verändern die gepinnten Hashes in `tests/levels.test.ts` und die Bot-Verläufe in `tests/characterization.test.ts`.
- Proof-Abschnitt 36 (`bonus-pack`) braucht ein Bonus-Level mit Münzkette und Zeitwürfeln, das im Autoplay den Multiplikator `x3` erreicht. Proof-Abschnitt 46 (`mechanic-markers`) verlangt für alle geprüften Zell-Marker mindestens 24 px auf dem Bildschirm.
- Die Proof-Abschnitte 5, 15, 17, 21 und 74 können unter Last wackeln. Prüfe Fehlschläge dieser Abschnitte einzeln mit `npm run proof -- --only <id>` nach. Ein voller Proof-Lauf über 3 Shards dauert laut `scripts/proof-weights.json` etwa 17 bis 18 Minuten.
- Beim ersten Shop-Besuch einer Welt erscheinen Item-Freischaltkarten (`color-cannons.seen.v1`, Einträge `item:<id>`). Sie öffnen sich auch in Proof-Kontexten ohne `seen.v1 = ["*"]`. Proof-Abschnitte mit leerem Speicher belegen die bekannten `item:<id>`-Einträge deshalb vor, wenn sie nur Level-Mechaniken prüfen.
