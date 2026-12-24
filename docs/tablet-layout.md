# Tablet-Layout

- Gleiche Grenzen in `src/style.css` (Media Queries) und `src/ui/layout.ts` (`screenLayout`). Handy (hochkant < 600 px, quer < 720 px): Layout und Kamera wie bisher.
- Tablet hochkant (ab 600 px): Board zentriert, höchstens 440 px breit, HUD höchstens 900 px. Tablet quer (ab 720 px): HUD oben, Item-Leiste links, Form in der Mitte, Board rechts (`min(38vw, 380px)`, vertikal zentriert).
- Weltkarte füllt den Bildschirm (Details `docs/weltkarte.md`). Shop und PvP ab 600 px `min(92vw, 760px)` breit, Shop-Karten ab 720 px zweispaltig.
- Kamera: `App.measureStage` misst die freie Fläche (zwischen HUD, Item-Leiste und Board), `cameraFrame(r, d, w, h, stage)` setzt FOV und View-Offset so, dass die Form mittig darin sitzt (Kugel = 96 % der kürzeren Seite). Ein `ResizeObserver` auf App, Spielbildschirm und Board rechnet nach Drehung, Split-Screen oder ausgeblendetem Board neu (`redraw`).
- Drehen per Finger: Referenzbreite `dragRefPx` = `min(Breite, Höhe, 480)`.
- Android: Manifest ohne feste Ausrichtung; `MainActivity.orientationFor`: `smallestScreenWidthDp < 600` hochkant, sonst `FULL_USER`.
