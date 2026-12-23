import { BALANCE } from '../core/balance';
import type { GameMode, GameState } from '../core/game';
import type { CellMarkId, Level } from '../core/types';
import { LEVEL_SPECS } from '../levels/index';
import { netSvg } from '../render/net-icon';
import { laserSvg } from '../render/stage-fx';

/** Rule cards for every block/rule mechanic (intro card, HUD info, lexicon). Pure data, no DOM. */
export interface MechanicDef {
  readonly id: string;
  readonly name: string;
  /** One sentence of rule in player language. */
  readonly text: string;
  /** Inline SVG (48x48 viewBox) shown large on the card. */
  readonly icon: string;
  /** False = never shown as "new" on tiles and in the shop row (too common to stand out). The intro card still appears. Default true. */
  readonly highlightable?: boolean;
  /** True when a level with this `level`/`mode` uses the mechanic. */
  appliesTo(level: Level, mode: GameMode): boolean;
  /** Grid indices of the cells that carry this mechanic right now (they pulse after the intro card). Empty for rules without cells. */
  cellsOf(state: GameState): number[];
}

const FRAME = 'viewBox="0 0 48 48" width="48" height="48" aria-hidden="true"';
const svg = (inner: string): string => `<svg ${FRAME}>${inner}</svg>`;
/** Isometric-looking cube silhouette in one color, base of most icons. */
const cube = (fill: string, x = 8, y = 8, s = 32): string =>
  `<rect x="${x}" y="${y}" width="${s}" height="${s}" rx="6" fill="${fill}" stroke="#fff" stroke-width="2"/>`;

/** Mark kinds enabled for a level: absent `marks` = every non-opt-in kind (currently only `coin`, in bonus levels). */
function marks(level: Level): readonly CellMarkId[] | undefined {
  return level.mechanics?.marks;
}
const hasMark = (level: Level, id: CellMarkId): boolean => marks(level)?.includes(id) ?? false;
const isPinata = (level: Level): boolean => LEVEL_SPECS.find((s) => s.id === level.id)?.pattern === 'pinata';
/** Normal levels carry a listed rocket cube only when the shape is big enough (see rocketMark). */
function hasRocketCubes(level: Level, mode: GameMode): boolean {
  if (!hasMark(level, 'rocket')) return false;
  if (mode === 'bonus') return true;
  return mode === 'normal' && Math.round(level.voxels.length / BALANCE.items.rocket.cubesPerRocket) > 0;
}

const { coinChainWindowSeconds, coinChainMultipliers, timeCubeSeconds, maxTimeSeconds } = BALANCE.bonus;
const { resonanceRadius, colorComboMultipliers } = BALANCE.fun;
const fmt = (n: number): string => String(n).replace('.', ',');
const { openSeconds: clamOpen, closedSeconds: clamClosed } = BALANCE.clams;

/** Registry order = order of cards when a level introduces several mechanics at once (level rule first, general item rule last). */
export const MECHANICS: readonly MechanicDef[] = [
  {
    id: 'two-stage',
    name: 'Zweistufiger Würfel',
    text: 'Der erste Treffer färbt ihn in die Farbe seines weißen Kerns um, erst der zweite Treffer entfernt ihn.',
    icon: svg(`${cube('#4dabf7')}<circle cx="24" cy="24" r="9" fill="#ffd43b" stroke="#fff" stroke-width="3"/>`),
    appliesTo: (level) => level.mechanics?.twoStage === true,
    cellsOf: (state) => [...state.innerColors.keys()],
  },
  {
    id: 'frost-shell',
    name: 'Frost-Panzer',
    text: 'Die Würfel der Außenschicht stecken in Eis: der erste Treffer bricht das Eis, erst der zweite entfernt den Würfel.',
    icon: svg(`${cube('#74c0fc')}<path d="M24 10v28M12 17l24 14M36 17L12 31" stroke="#fff" stroke-width="3" stroke-linecap="round"/>`),
    appliesTo: (level) => level.mechanics?.frostShell === true,
    cellsOf: (state) => [...state.iceCells],
  },
  {
    id: 'lock-stone',
    name: 'Schloss-Stein',
    text: 'Dunkle Steine mit Rissen und Schloss kannst du nicht abschießen. Das Zeichen auf dem Schloss (Kreis, Dreieck, Quadrat, Raute, Stern oder Plus) und seine Farbe nennen die Schlüsselfarbe: Sind alle Würfel dieser Farbe weg, verschwindet der Stein.',
    icon: svg(
      `<rect x="5" y="5" width="38" height="38" rx="3" fill="#34373e" stroke="#0d0e11" stroke-width="3"/><path d="M8 8l5 5M40 8l-5 5M8 40l5-5" stroke="#a9aeb8" stroke-width="2"/><path d="M12 12l8 9-4 7 9 9" fill="none" stroke="#0d0e11" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/><path d="M12 12l8 9-4 7 9 9" fill="none" stroke="#eceef5" stroke-width="1" stroke-linecap="round" stroke-linejoin="round" opacity=".8"/><path d="M19 22v-4a5 5 0 0110 0v4" fill="none" stroke="#1b1d22" stroke-width="3.5" stroke-linecap="round"/><rect x="15" y="22" width="18" height="15" rx="3" fill="#8b7cf6" stroke="#1b1d22" stroke-width="2.5"/><path d="M24 25.5l1.7 3.4 3.7.5-2.7 2.6.6 3.7-3.3-1.8-3.3 1.8.6-3.7-2.7-2.6 3.7-.5z" fill="#1b1d22"/>`,
    ),
    appliesTo: (level) => level.mechanics?.lockStones === true,
    cellsOf: (state) => [...state.lockStones.keys()],
  },
  {
    id: 'clam',
    name: 'Muschel',
    text: `Manche Würfel sitzen in Muscheln. Eine Muschel ist abwechselnd ${fmt(clamOpen)} Sekunden offen und ${fmt(clamClosed)} Sekunden zu. Nur offene Muscheln kannst du abschießen, Flutwelle und Fischernetz entfernen auch geschlossene.`,
    icon: svg(
      `<path d="M24 40L7 20a17 13 0 0134 0z" fill="#e9cfa3" stroke="#3b2414" stroke-width="2.5" stroke-linejoin="round"/><path d="M24 40L13 12M24 40L19 8M24 40V7M24 40l5-32M24 40l11-28" stroke="#8a5a32" stroke-width="2"/><path d="M18 40h12l-6 4z" fill="#e9cfa3" stroke="#3b2414" stroke-width="2" stroke-linejoin="round"/>`,
    ),
    appliesTo: (level) => level.mechanics?.clams === true,
    cellsOf: (state) => [...state.clamCells],
  },
  {
    id: 'shield',
    name: 'Kraftfeld',
    text: 'Ein Kraftfeld schützt die Würfel rund um seinen Generator. Kanonen treffen sie erst, wenn der Generator mit der Antenne weg ist. Der Laser-Schnitt geht hindurch.',
    icon: svg(
      `<path d="M4 40a20 20 0 0140 0z" fill="#8fdcff" fill-opacity=".35" stroke="#8fdcff" stroke-width="3" stroke-linejoin="round"/><path d="M11 27l5 3v6M37 27l-5 3v6M19 21l5 3 5-3" fill="none" stroke="#e3f7ff" stroke-width="1.8" stroke-linecap="round"/><rect x="18" y="32" width="12" height="10" rx="2" fill="#ffd43b" stroke="#fff" stroke-width="2"/><path d="M24 32V13" stroke="#fff" stroke-width="3" stroke-linecap="round"/><circle cx="24" cy="10" r="4" fill="#ff6b6b" stroke="#fff" stroke-width="2"/>`,
    ),
    appliesTo: (level) => level.mechanics?.shields === true,
    cellsOf: (state) => [...state.shieldGenerators],
  },
  {
    id: 'locked-column',
    name: 'Gesperrte Warte-Spalte',
    text: 'Eine Warte-Spalte ist verschlossen. Sie öffnet sich, sobald alle Würfel ihrer Schlüsselfarbe abgeräumt sind.',
    icon: svg(
      `<rect x="12" y="6" width="24" height="36" rx="6" fill="#dee2e6" stroke="#fff" stroke-width="2"/><rect x="18" y="22" width="12" height="10" rx="2" fill="#ff922b"/><path d="M20 22v-3a4 4 0 018 0v3" fill="none" stroke="#ff922b" stroke-width="2.5"/>`,
    ),
    appliesTo: (level) => level.mechanics?.lockedColumn !== undefined,
    cellsOf: () => [],
  },
  {
    id: 'three-slots',
    name: '3 Plätze',
    text: 'Hier gibt es nur 3 Kanonen-Plätze statt 4. Überlege, welche Kanonen du zusammen platzierst.',
    icon: svg(
      `<rect x="5" y="14" width="10" height="20" rx="4" fill="#8b7cf6"/><rect x="19" y="14" width="10" height="20" rx="4" fill="#8b7cf6"/><rect x="33" y="14" width="10" height="20" rx="4" fill="#8b7cf6"/>`,
    ),
    appliesTo: (level) => level.mechanics?.slots === 3,
    cellsOf: () => [],
  },
  {
    id: 'niche-tilt',
    name: 'Nischen & Kippen',
    text: 'Manche Würfel liegen in Nischen und sind von vorn verdeckt. Zieh die Form nach oben oder unten, um sie zu kippen und die Würfel freizulegen.',
    icon: svg(
      `${cube('#69db7c')}<path d="M24 8v32M16 16l8-8 8 8M16 32l8 8 8-8" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>`,
    ),
    appliesTo: (level) => level.mechanics?.tilt === true,
    cellsOf: () => [],
  },
  {
    id: 'hidden-back-row',
    name: 'Verdeckte Kanonen',
    text: 'Kanonen in der hinteren Warte-Reihe zeigen nur „?“. Rückt eine Kanone nach vorn, werden Farbe und Schusszahl sichtbar.',
    icon: svg(
      `<rect x="19" y="5" width="10" height="12" rx="3" fill="#646c80" stroke="#fff" stroke-width="2"/><rect x="10" y="15" width="28" height="27" rx="10" fill="#646c80" stroke="#fff" stroke-width="2"/><text x="24" y="36" text-anchor="middle" font-size="22" font-weight="900" fill="#fff">?</text>`,
    ),
    appliesTo: (level) => level.mechanics?.hiddenBackRow === true,
    cellsOf: () => [],
  },
  {
    id: 'resonance',
    name: 'Resonanz',
    text: `Zerstörst du einen Resonanz-Würfel, verschwinden verbundene Würfel derselben Farbe im Umkreis von ${resonanceRadius} Würfeln mit.`,
    icon: svg(
      `${cube('#f06595', 14, 14, 20)}<circle cx="24" cy="24" r="14" fill="none" stroke="#f06595" stroke-width="3"/><circle cx="24" cy="24" r="21" fill="none" stroke="#f06595" stroke-width="2" opacity=".5"/>`,
    ),
    appliesTo: (level) => hasMark(level, 'resonance'),
    cellsOf: (state) => [...state.marks.resonance],
  },
  {
    id: 'drill',
    name: 'Bohrer',
    text: 'Zerstörst du einen Bohrer-Würfel, bohrt er einen geraden Tunnel durch die Form und entfernt alle Würfel in einer Linie, egal welche Farbe.',
    icon: svg(
      `${cube('#fcc419', 6, 14, 20)}<path d="M26 24h16M34 17l8 7-8 7" fill="none" stroke="#e8590c" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>`,
    ),
    appliesTo: (level) => hasMark(level, 'drill'),
    cellsOf: (state) => [...state.marks.drill],
  },
  {
    id: 'pinata',
    name: 'Piñata-Kern',
    text: 'Eine bunte Hülle verbirgt einen Kern in nur einer Farbe. Trage die Hülle ab: dann bleibt eine Farbe übrig und der Endspurt startet.',
    icon: svg(
      `<circle cx="24" cy="24" r="17" fill="#ff8787" stroke="#fff" stroke-width="2"/><path d="M24 33c-7-5-9-8-9-11a5 5 0 019-3 5 5 0 019 3c0 3-2 6-9 11z" fill="#fff"/>`,
    ),
    appliesTo: (level) => isPinata(level),
    cellsOf: () => [],
  },
  {
    id: 'color-combo',
    name: 'Farb-Combo',
    text: `Stehen 2 oder mehr aktive Kanonen derselben Farbe auf den Plätzen, schießen sie schneller: ×${fmt(colorComboMultipliers[1]!)} bei 2, ×${fmt(colorComboMultipliers[2]!)} bei 3, ×${fmt(colorComboMultipliers[3]!)} bei 4.`,
    icon: svg(
      `<rect x="4" y="16" width="12" height="18" rx="4" fill="#ff6b6b"/><rect x="18" y="16" width="12" height="18" rx="4" fill="#ff6b6b"/><rect x="32" y="16" width="12" height="18" rx="4" fill="#ff6b6b"/><path d="M8 10h32" stroke="#ffd43b" stroke-width="4" stroke-linecap="round"/>`,
    ),
    appliesTo: (level) => level.mechanics?.colorCombo === true,
    cellsOf: () => [],
  },
  {
    id: 'bonus-coins',
    name: 'Bonus-Level',
    text: `Du hast ${BALANCE.bonus.durationSeconds} Sekunden. Würfel mit Münze bringen Münzen; räumst du die ganze Form ab, gibt es einen Extra-Bonus.`,
    icon: svg(
      `<circle cx="24" cy="24" r="17" fill="#ffd43b" stroke="#e8a800" stroke-width="3"/><text x="24" y="31" text-anchor="middle" font-size="22" font-weight="900" fill="#b37400">$</text>`,
    ),
    appliesTo: (_level, mode) => mode === 'bonus',
    cellsOf: (state) => [...state.marks.coin],
  },
  {
    id: 'coin-chain',
    name: 'Münz-Kette',
    text: `Sammelst du Münz- oder Schatzwürfel innerhalb von ${coinChainWindowSeconds} Sekunden hintereinander, steigt der Münz-Faktor auf ×${coinChainMultipliers[1]}, dann ×${coinChainMultipliers[2]}.`,
    icon: svg(
      `<circle cx="14" cy="24" r="10" fill="#ffd43b" stroke="#e8a800" stroke-width="3"/><circle cx="34" cy="24" r="10" fill="#ffd43b" stroke="#e8a800" stroke-width="3"/><path d="M22 24h4" stroke="#b37400" stroke-width="4" stroke-linecap="round"/>`,
    ),
    appliesTo: (level) => level.mechanics?.coinChain === true,
    cellsOf: () => [],
  },
  {
    id: 'time-cube',
    name: 'Zeit-Würfel',
    text: `Tief in der Form stecken Sanduhr-Würfel. Jeder zerstörte gibt +${timeCubeSeconds} Sekunden, die Zeit steigt höchstens auf ${maxTimeSeconds} Sekunden.`,
    icon: svg(
      `${cube('#63e6be')}<path d="M17 12h14M17 36h14M18 12c0 8 12 8 12 12s-12 4-12 12M30 12c0 8-12 8-12 12" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round"/>`,
    ),
    appliesTo: (level) => hasMark(level, 'time'),
    cellsOf: (state) => [...state.marks.time],
  },
  {
    id: 'chain-rockets',
    name: 'Ketten-Raketen',
    text: 'Trifft eine Raketen-Explosion einen Raketen-Würfel, löst er kurz danach seine eigene Explosion aus. So entstehen Ketten.',
    icon: svg(
      `<circle cx="14" cy="24" r="8" fill="#ff922b"/><circle cx="34" cy="24" r="8" fill="#ff6b6b"/><path d="M22 24h4M24 18v12" stroke="#fff" stroke-width="3" stroke-linecap="round"/>`,
    ),
    appliesTo: (level) => level.mechanics?.chainRockets === true,
    cellsOf: () => [],
  },
  {
    id: 'treasure',
    name: 'Schatzkern',
    text: `Im Kern der Form liegen ${BALANCE.bonus.minTreasureCells} bis ${BALANCE.bonus.maxTreasureCells} goldene Würfel. Jeder zählt ${BALANCE.bonus.treasureCoinValue}-fach: ${BALANCE.bonus.treasureCoinValue} Münzen statt 1.`,
    icon: svg(`${cube('#ffd43b')}<path d="M24 14l3 7 7 1-5 5 1 8-6-4-6 4 1-8-5-5 7-1z" fill="#fff"/>`),
    appliesTo: (level) => hasMark(level, 'treasure'),
    cellsOf: (state) => [...state.marks.treasure],
  },
  {
    id: 'rockets-only',
    name: 'Nur Raketen',
    text: 'Keine Kanonen. Du hast unendlich Raketen mit kurzer Abklingzeit. Je weniger Raketen du brauchst, desto mehr Sterne.',
    icon: svg(
      `<path d="M24 5c6 6 8 14 6 24H18c-2-10 0-18 6-24z" fill="#ff6b6b" stroke="#fff" stroke-width="2"/><path d="M18 29l-6 8 8-2M30 29l6 8-8-2" fill="#ff922b"/><circle cx="24" cy="18" r="4" fill="#fff"/>`,
    ),
    appliesTo: (_level, mode) => mode === 'rockets-only',
    cellsOf: () => [],
  },
  {
    id: 'spores',
    name: 'Blüten-Sporen',
    text: `Keine Kanonen. Eine Spore steckt den getroffenen Würfel an. Er steckt Nachbarn an und zerfällt nach ${fmt(BALANCE.items.decay.crumbleSeconds)} Sekunden. Je weniger Sporen, desto mehr Sterne.`,
    icon: svg(
      `<circle cx="24" cy="24" r="6" fill="#ffd43b"/><circle cx="24" cy="10" r="6" fill="#f783ac"/><circle cx="38" cy="24" r="6" fill="#f783ac"/><circle cx="24" cy="38" r="6" fill="#f783ac"/><circle cx="10" cy="24" r="6" fill="#f783ac"/>`,
    ),
    appliesTo: (_level, mode) => mode === 'spores-only',
    cellsOf: () => [],
  },
  {
    id: 'net-catch',
    name: 'Netz-Fang',
    text: `Keine Kanonen. Du hast unendlich Fischernetze mit kurzer Abklingzeit. Jedes Netz fängt bis zu ${BALANCE.items.net.maxCubes} verbundene Würfel gleicher Farbe. Je weniger Netze, desto mehr Sterne.`,
    icon: netSvg(),
    appliesTo: (_level, mode) => mode === 'nets-only',
    cellsOf: () => [],
  },
  {
    id: 'laser-cut',
    name: 'Laser-Schnitt',
    text: 'Keine Kanonen. Du hast einen unendlichen Laser mit kurzer Abklingzeit. Er schneidet entlang deiner Blickrichtung durch die ganze Form — dreh sie vorher günstig. Je weniger Schüsse, desto mehr Sterne.',
    icon: laserSvg(),
    appliesTo: (_level, mode) => mode === 'lasers-only',
    cellsOf: () => [],
  },
  {
    id: 'sandstorm',
    name: 'Sandsturm',
    text: `Nach jeweils ${BALANCE.special.sandstorm.intervalSeconds} Sekunden Ruhe verdeckt ein Sandsturm ${BALANCE.special.sandstorm.durationSeconds} Sekunden lang die Farben von Würfeln, Geschossen und Kanonen. Das Spiel läuft weiter.`,
    icon: svg(
      `<path d="M6 16h24a5 5 0 10-5-5M6 26h32a5 5 0 11-5 5M6 36h18" fill="none" stroke="#e0a458" stroke-width="4" stroke-linecap="round"/>`,
    ),
    appliesTo: (level) => level.mechanics?.sandstorm === true,
    cellsOf: () => [],
  },
  {
    id: 'rocket-cube',
    name: 'Raketen-Würfel',
    highlightable: false,
    text: 'Zerstörst du einen Würfel mit Raketen-Symbol, bekommst du eine Rakete. Zieh sie aus der Leiste auf die Form: sie sprengt alles im Umkreis von 2 Würfeln.',
    icon: svg(`${cube('#ff6b6b')}<path d="M24 12l5 9v10l-5 5-5-5V21z" fill="#fff"/><circle cx="24" cy="23" r="3" fill="#ff6b6b"/>`),
    appliesTo: (level, mode) => hasRocketCubes(level, mode),
    cellsOf: (state) => [...state.marks.rocket],
  },
];

const BY_ID = new Map(MECHANICS.map((m) => [m.id, m]));

export function mechanicById(id: string): MechanicDef | undefined {
  return BY_ID.get(id);
}

/** Mechanics a level uses, in registry order. */
export function mechanicsOf(level: Level, mode: GameMode): MechanicDef[] {
  return MECHANICS.filter((m) => m.appliesTo(level, mode));
}

/** Mechanics of the level the player has not seen yet (`seen` = stored ids, `'*'` = everything seen). */
export function newMechanics(level: Level, mode: GameMode, seen: ReadonlySet<string>): MechanicDef[] {
  return mechanicsOf(level, mode).filter((m) => !seen.has(m.id) && !seen.has('*'));
}

/** Unseen and worth a highlight on tiles and in the shop row (single source; `newMechanics` stays the intro-card rule). */
export function isHighlighted(m: MechanicDef, seen: ReadonlySet<string>): boolean {
  return m.highlightable !== false && !seen.has(m.id) && !seen.has('*');
}
