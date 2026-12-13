# App-Icon-Entwürfe

Android Adaptive Icon: 108x108-dp-Raster, Motiv in der sicheren Zone (Kreis 66 dp), Vordergrund und Hintergrund getrennt.

- `1-kanone/`: Comic-Kanone schießt auf eine Voxel-Form, dunkler Hintergrund.
- `2-voxel/`: gestufte Voxel-Form, oben platzt ein Würfel heraus.
- `3-karussell/`: sechs Kanonen in den Spielfarben zielen von oben auf die Form, heller Hintergrund wie im Spiel.

Je Ordner `foreground.svg`, `background.svg`, `icon-432.png` (beide Ebenen, ungemasked). `overview.png`: alle drei mit Kreis-, Squircle- und Quadrat-Maske und in 48 px auf hellem und dunklem Homescreen.

Neu erzeugen: `node design/icon/build.mjs` (Playwright-Chromium aus den devDependencies). Farben aus `src/core/palette.ts`.
