# Weltkarte

- Startbildschirm (`#app[data-screen="map"]`), eine Karte je Welt. Three.js zeichnet Gelände, Nebel und die schwebende Form im Canvas des Spiels; Nummern, Sterne und Bedienung sind DOM.
- `src/ui/level-entries.ts` (`buildLevelOverview`): welche Level offen, geschafft, aktuell sind. `src/ui/world-map-screen.ts`: Bildschirm, Auswahl, Scrollen, Weltwechsel. `src/ui/map-reveal.ts`: Ablauf des Aufdeckens als reine Funktionen der Zeit.
- `src/render/map/layout.ts`: Weg und Orte (reine Geometrie), Spezial-Orte liegen neben dem Ort nach ihrem Freischalt-Level. `themes.ts`: Farben und Deko je Welt. `terrain.ts`: Gelände und Wolken als je ein Mesh mit eingebackenem Licht, nur die 3 zur Kamera gewandten Würfelseiten. `camera.ts`: schräge Kamera ohne Perspektive, Umrechnung Karte zu Bildschirm für die DOM-Orte. `world-map-view.ts`: `WorldMapView`.
- Nur offene Level haben einen Ort im DOM (`.map-place[data-level]`). Der nächste Ort ist ein Schemen im Nebel ohne Knopf.
- Antippen: aktuelles Level startet, jedes andere zeigt seine Karte unten (`.map-card`). Sind alle Level freigeschaltet, gibt es keinen Nebel.
- Aufdecken: "Weiter" auf der Siegkarte ruft `showMap(arrival)`. `data-reveal` = `place` | `leave-world` | `arrive-world`, danach fehlt das Attribut. Ein Tippen beendet die Animation sofort (`finishReveal`).
- Die Form kommt aus `getLevel(id)`. Generiert wird nur das aktuelle Level.
- Oben am Scrollbereich bleibt Platz für die Kopfzeile (gemessen, sie rutscht mit der Statusleiste) und die schwebende Form (`FORM_REACH_V`), damit das letzte Level samt Form frei liegt.
- Kosten misst Proof-Abschnitt 73. Echte Bildrate nur am Handy (Einstellungen, "Leistungsanzeige").
