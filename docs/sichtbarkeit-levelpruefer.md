# Sichtbarkeit und Level-Prüfer

Ein Würfel ist sichtbar, wenn die Strecke von seiner Mitte zur Kamera das Grid verlässt, ohne eine andere belegte Zelle zu treffen (`isVisible`, nur Oberflächenwürfel). Kamera: `cameraInGrid(size, angle, tilt)`, Form dreht um die eigene Y-Achse (`angle`) und kippt um die waagerechte X-Achse (`tilt`, effektive Kamera-Erhöhung `28° + tilt` geklemmt auf `0°..70°`), Kamera fest bei +z, 28° erhöht. Bei der Standardneigung 28° (< 45°) ist die Mitte einer flachen Oberseite nicht sichtbar, nur Kanten: Formen tragen sich von außen ab; kippt der Spieler steiler (> 45°), werden auch flache Oberseiten-Mitten sichtbar und beschießbar.

Ein Level ist gültig, wenn alle drei Regeln gelten:
1. `validateLevelFormat` liefert keine Fehler.
2. Keine Hohlräume, die nur nach unten offen oder ganz geschlossen sind: Jede leere Zelle im Grid ist über leere Nachbarzellen (6er-Nachbarschaft) mit der Luft oberhalb oder seitlich des Grids verbunden. Die Unterseite (unter `y=0`) zählt nicht als Luft. Würfel, die an eine nicht verbundene leere Zelle grenzen, landen in `unreachable`.
3. Jeder Würfel wird beim Abtragen erreicht: in Runden alle Würfel entfernen, die bei mindestens einem von 32 gleichverteilten Drehwinkeln (`cameraInGrid(size, k*2π/32)`) sichtbar sind (`visibleCells`). Bleiben Würfel übrig, wenn eine Runde nichts entfernt, landen sie in `unreachable`.
