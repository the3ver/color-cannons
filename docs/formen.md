# Formen

Regel: Jede Form und jeder Name kommt im ganzen Spiel nur einmal vor, auch nicht in anderer Größe. Sie passt zum Thema ihrer Welt.

Umgestellt sind bisher Welt 1 bis 4 (`CATALOG_WORLDS` in `tests/shape-catalog.test.ts`); die übrigen Welten folgen einzeln.

## Zwei Arten
- `src/levels/shapes/formulas.ts`: ältere Formen als Formel (`FormulaShape`). Farben kommen vom Muster.
- `src/levels/shapes/<welt>.ts`: Formen aus Bauteilen (`PART_SHAPES`). Jedes Bauteil bringt seine Farbe mit (`ColorId`, Palette der Welt), außen sieht der Spieler immer genau diese Farben.

## Bauteile (`src/levels/shapes/parts.ts`)
- Körper: `ell`, `box`, `cyl`, `cap`, `tube`, `tor`, `poly`. Umformen: `rot`, `clip`, `pair` (spiegelt an x), `spread` (n-mal um die y-Achse).
- `cut` schneidet weg, `paint` färbt nur vorhandene Würfel. Reihenfolge der Liste zählt.
- `rasterize` streckt die Form auf das ganze Grid, verdickt Teile unter 2 Würfeln, lässt lose Teile weg und füllt Hohlräume. `extentOf` liefert die Maße für eine unverzerrte Grid-Größe.

## Muster bei Bauteil-Formen
Das Muster bestimmt nur das Innere:

| Muster | Innen |
|---|---|
| `motif` | gleiche Farben wie außen (Fun, Bonus) |
| `shells` | Schalen in mindestens 2 Farben, die außen fehlen (Rätsel) |
| `niche-shells` | wie `shells`, dazu eine eigene Farbe für Würfel, die nur gekippt sichtbar sind |
| `chomper-core` | eine Schale, darunter der Mampfer |
| `pinata` | eine Farbe, die außen fehlt |

Rätsel brauchen deshalb außen höchstens `colors - 2` Farben, sonst wirft der Generator.

## Neue Form
1. Eintrag in `src/levels/shapes/<welt>.ts`, Level in `src/levels/index.ts`.
2. Ansehen: `node scripts/shape-sheet.mjs <bild.png> 26-50 203` (Level-IDs oder Bereiche) oder `<form>@<welt>[:<längste Seite>]`.
3. `tests/shape-catalog.test.ts` wird rot, wenn Form oder Name schon vorkommt oder die Form nach Größenangleich zu mindestens 85 % mit einer anderen übereinstimmt. `tests/shape-parts.test.ts` prüft ein Stück, mindestens 2 Würfel dick, Farben außen.
