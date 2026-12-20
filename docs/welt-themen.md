# Welt-Themen

- Welt 1 Blumenwiese (1–25), 2 Wüste (26–50), 3 Eiswelt (51–75), 4 Vulkanwelt (76–100), `WORLDS` in `src/levels/worlds.ts`. `themeWorldId(levelId)` liefert die Welt für 1..100 sowie Spezial-Level (`SpecialLevelSpec.worldId`; Tutorial: keine).
- Nur die Darstellung hängt von der Welt ab: Würfel (`CubeInstances`), Projektile und Partikel (`GameView`), Kanonen (`cannonEl`) lesen `paletteHex(themeWorldId(level.id))`. PvP nutzt die Welt des gespielten Levels.
- Hintergrund: `App.syncWorldTheme` setzt `data-world` auf `#app`; `src/style.css` (Block "world themes") setzt je Welt `--bg-top`, `--bg-bottom` und den Verlauf mit Inline-SVG-Landschaft. Der Canvas bleibt transparent.
- `tests/world-palettes.test.ts`: je Welt OKLab-Abstand der 6 Farben >= 0,12, mit Deuteranopie/Protanopie-Simulation (Machado 2009) >= 0,06, zu `--bg-top`/`--bg-bottom` >= 0,12.
