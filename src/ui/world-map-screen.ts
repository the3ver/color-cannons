import type { Level } from '../core/types';
import { getLevel } from '../levels';
import type { SpecialLevelSpec } from '../levels/special';
import { centerV, contentPoint, FOG_BAND, mapScroll, type MapScroll, NO_FOG, scrollToV } from '../render/map/camera';
import { createMapLayout, type MapLayout, type MapPlace } from '../render/map/layout';
import type { MapFrame } from '../render/map/world-map-view';
import { specialIconSvg } from '../render/stage-fx';
import { el, starText } from './dom';
import { makeCoinBalanceEl, makeLevelLabelEl, mechStripEl } from './level-badges';
import type { LevelEntry, LevelOverview, WorldEntries } from './level-entries';
import { ARRIVE_SECONDS, arrivePose, LEAVE_SECONDS, leavePose, REVEAL_SECONDS, revealPose, type RevealPose } from './map-reveal';
import { formatLevelTime } from './progress';
import { pvpEntryIconSvg } from './pvp-ui';

/** What the map asks the app to do. */
export interface WorldMapActions {
  makeSettingsButton(): HTMLButtonElement;
  playTap(): void;
  isReducedMotion(): boolean;
  openPvp(): void;
  openLevel(levelId: number): void;
  openSpecial(spec: SpecialLevelSpec): void;
}

/** The 3D side of the map (`WorldMapView`), as far as the screen needs it. */
export interface MapView {
  setWorld(layout: MapLayout): void;
  setForm(level: Level): void;
  resize(width: number, height: number): void;
  render(frame: MapFrame, dt: number, draw?: boolean): void;
}

/** Level the player comes back from after winning it. */
export interface MapArrival {
  readonly levelId: number;
  readonly firstClear: boolean;
}

/** The fog begins this far behind the last open place: the next one stays a silhouette. */
const FOG_BEHIND_PLACE = 1;
/** How far beyond the fog's edge the player can scroll. */
const SCROLL_INTO_FOG = FOG_BAND + 2;
/** Room for the level card below the map (CSS px). */
const CARD_ROOM = 190;

/** A running reveal; `at` turns its time into the pose, `end` runs once it is over. */
interface Reveal {
  time: number;
  readonly seconds: number;
  at(t: number): RevealPose;
  end(): void;
}

/**
 * Level selection as a 3D map per world. The canvas draws the landscape; this class owns the native scroller,
 * the place buttons kept in step with it, header, level card and the reveal after a win.
 */
export class WorldMapScreen {
  readonly root = el('section', 'screen map');
  private readonly scroller = el('div', 'map-scroll');
  private readonly content = el('div', 'map-content');
  private readonly placeLayer = el('div', 'map-places');
  private readonly places = el('div', 'map-places-inner');
  private readonly bar = el('div', 'map-bar');
  private readonly nav = el('nav', 'map-nav');
  private readonly card = el('div', 'map-card');
  private readonly layouts = new Map<number, MapLayout>();
  private overview: LevelOverview | null = null;
  private world: WorldEntries | null = null;
  private selectedId = 0;
  private fogEdge = NO_FOG;
  private scroll: MapScroll | null = null;
  private reveal: Reveal | null = null;
  private size = { width: 1, height: 1 };
  /** Lower edge of the header the scroll area was laid out for (CSS px). */
  private headerBottom = 0;

  constructor(
    private readonly view: MapView,
    private readonly actions: WorldMapActions,
  ) {
    this.placeLayer.append(this.places);
    this.content.append(this.placeLayer);
    this.scroller.append(this.content);
    this.nav.setAttribute('aria-label', 'Welten');
    this.root.append(this.scroller, this.bar, this.nav, this.card);
    // Touching the map ends a running reveal, so it never keeps the player from scrolling.
    this.scroller.addEventListener('pointerdown', () => this.finishReveal());
  }

  /** Opens the map: at the next level to play, or at the level just won, with the reveal after a first clear. */
  show(overview: LevelOverview, coins: number, arrival?: MapArrival): void {
    this.stopReveal();
    this.overview = overview;
    this.renderBar(coins);
    const target = this.find(overview.targetLevelId);
    if (!target) return;
    const won = arrival && this.find(arrival.levelId);
    if (!won) {
      this.openWorld(target.world, target.entry.id);
      return;
    }
    const goesOn = arrival.firstClear && !won.entry.special && target.entry.id === arrival.levelId + 1;
    if (!goesOn) this.openWorld(won.world, won.entry.id);
    else if (overview.allOpen || this.actions.isReducedMotion()) this.openWorld(target.world, target.entry.id);
    else if (won.world === target.world) this.revealNextPlace(won.world, won.entry, target.entry);
    else this.revealNextWorld(won, target);
  }

  resize(width: number, height: number): void {
    this.view.resize(width, height);
    if (width === this.size.width && height === this.size.height) return;
    const middle = this.middleV();
    this.size = { width, height };
    this.layOutAround(middle);
  }

  private middleV(): number | null {
    return this.scroll && centerV(this.scroller.scrollTop, this.scroll);
  }

  /** Lays the scroll area out again and keeps `middle` in the middle of the screen. */
  private layOutAround(middle: number | null): void {
    if (!this.world || middle === null) return;
    this.placeButtons();
    if (this.scroll) this.scrollTo(scrollToV(middle, this.scroll, 0.5));
  }

  /** Measured, because it moves with the status bar: the safe area may arrive after the first layout, without a resize. */
  private measureHeader(): number {
    return this.nav.offsetTop + this.nav.offsetHeight;
  }

  /** Advances the map by `dt` seconds and draws it (`draw = false` skips WebGL). */
  frame(dt: number, draw = true): void {
    if (!this.world || !this.scroll) return;
    if (this.measureHeader() !== this.headerBottom) this.layOutAround(this.middleV());
    const { reveal } = this;
    if (reveal) {
      reveal.time += dt;
      if (reveal.time >= reveal.seconds) this.finishReveal();
    }
    const pose = this.pose();
    if (!pose || !this.scroll) return;
    const { scrollTop } = this.scroller;
    this.places.style.transform = `translateY(${-scrollTop}px)`;
    this.view.render(
      {
        centerV: centerV(scrollTop, this.scroll),
        fogEdge: pose.fogEdge,
        form: pose.scale > 0 ? { pos: pose.pos, lift: pose.lift, scale: pose.scale } : null,
      },
      dt,
      draw,
    );
  }

  /** Drops a running reveal without its end. */
  private stopReveal(): void {
    this.reveal = null;
    delete this.root.dataset.reveal;
  }

  /** Jumps to the end of a running reveal. */
  finishReveal(): void {
    const { reveal } = this;
    if (!reveal) return;
    this.stopReveal();
    // Skipped early: a new place must not wait for its delayed pop.
    for (const b of this.places.querySelectorAll('.just-found')) b.classList.remove('just-found');
    reveal.end();
  }

  // ---------- world and places ----------

  private find(levelId: number): { world: WorldEntries; entry: LevelEntry } | undefined {
    for (const world of this.overview?.worlds ?? []) {
      const entry = [...world.levels, ...world.specials].find((e) => e.id === levelId);
      if (entry) return { world, entry };
    }
    return undefined;
  }

  private layoutOf(world: WorldEntries): MapLayout {
    const cached = this.layouts.get(world.world.id);
    if (cached) return cached;
    const layout = createMapLayout(
      world.world.id,
      world.levels.map((l) => l.id),
      world.specials.map((s) => ({ levelId: s.id, unlockAfterLevel: s.special.unlockAfterLevel })),
    );
    this.layouts.set(world.world.id, layout);
    return layout;
  }

  private place(world: WorldEntries, levelId: number): MapPlace {
    const layout = this.layoutOf(world);
    const place = [...layout.places, ...layout.specials].find((p) => p.levelId === levelId);
    if (!place) throw new Error(`level ${levelId} has no place on the map of world ${world.world.id}`);
    return place;
  }

  /** Fog edge when `lastOpen` is the last discovered level of its world. */
  private fogBehind(world: WorldEntries, lastOpen: LevelEntry | undefined): number {
    if (!lastOpen) return this.layoutOf(world).vMin - FOG_BAND;
    return lastOpen === world.levels.at(-1) ? NO_FOG : this.place(world, lastOpen.id).v + FOG_BEHIND_PLACE;
  }

  /** Shows the map of `world` at rest with `selectedId` selected and in view. */
  private openWorld(world: WorldEntries, selectedId: number): void {
    this.stopReveal();
    this.enterWorld(world, selectedId);
    this.fogEdge = this.fogBehind(world, lastOpenLevel(world));
    this.placeButtons();
    this.showPlace(selectedId);
    this.showRestingForm();
  }

  private enterWorld(world: WorldEntries, selectedId: number): void {
    this.world = world;
    this.selectedId = selectedId;
    this.root.dataset.world = String(world.world.id);
    this.view.setWorld(this.layoutOf(world));
    this.renderNav(world);
    this.renderCard();
  }

  private isTarget(entry: LevelEntry): boolean {
    return entry.id === this.overview?.targetLevelId;
  }

  /** The current level's shape, if it is on the shown map. */
  private showRestingForm(): void {
    const target = this.world?.levels.find((l) => this.isTarget(l));
    this.showForm(target);
  }

  private showForm(entry: LevelEntry | undefined): void {
    const level = entry && getLevel(entry.id);
    if (level) this.view.setForm(level);
    this.root.dataset.form = entry ? String(entry.id) : '';
  }

  private pose(): RevealPose | null {
    const { world, reveal } = this;
    if (reveal) {
      const pose = reveal.at(reveal.time);
      this.fogEdge = pose.fogEdge;
      return pose;
    }
    if (!world) return null;
    const target = world.levels.find((l) => this.isTarget(l));
    const place = this.place(world, (target ?? world.levels[0]!).id);
    return { fogEdge: this.fogEdge, pos: place.pos, lift: 0, scale: target ? 1 : 0, shape: 'next' };
  }

  /** Lays out the scroll area and one button per discovered place. */
  private placeButtons(): void {
    const { world } = this;
    if (!world) return;
    const layout = this.layoutOf(world);
    // The fog at rest, not where a running reveal has it: the scroll area must not change with it.
    const fog = this.fogBehind(world, lastOpenLevel(world));
    this.headerBottom = this.measureHeader();
    const insets = { top: this.headerBottom, bottom: CARD_ROOM };
    const scroll = mapScroll(this.size, insets, layout.vMin, Math.min(layout.vMax, fog + SCROLL_INTO_FOG));
    this.scroll = scroll;
    this.content.style.height = `${scroll.contentHeight}px`;
    this.placeLayer.style.height = `${scroll.height}px`;
    this.places.replaceChildren(
      ...[...world.levels, ...world.specials]
        .filter((e) => e.open)
        .map((entry) => {
          const b = this.placeButton(entry);
          const { x, y } = contentPoint(this.place(world, entry.id), scroll);
          b.style.left = `${x}px`;
          b.style.top = `${y}px`;
          return b;
        }),
    );
  }

  private placeButton(entry: LevelEntry): HTMLButtonElement {
    const { special, stars } = entry;
    const current = this.isTarget(entry);
    const b = el('button', 'map-place');
    b.type = 'button';
    b.dataset.level = String(entry.id);
    b.classList.toggle('cleared', stars !== undefined);
    b.classList.toggle('current', current);
    b.classList.toggle('selected', entry.id === this.selectedId);
    if (current) b.setAttribute('aria-current', 'true');
    const num = el('span', 'map-place-num', special ? '' : String(entry.id));
    if (special) {
      b.classList.add('special');
      b.dataset.special = special.slug;
      num.innerHTML = specialIconSvg(special.icon);
    }
    b.append(num);
    if (stars !== undefined) b.append(el('span', 'map-place-stars', starText(stars)));
    const state = stars !== undefined ? `${stars} von 3 Sternen` : 'noch nicht geschafft';
    b.setAttribute('aria-label', `${special ? 'Spezial-Level' : `Level ${entry.id}`} ${entry.name}, ${state}`);
    b.addEventListener('click', () => {
      this.actions.playTap();
      this.finishReveal();
      if (!b.isConnected) return; // that was the last place of a world: the map has moved on
      if (current || entry.id === this.selectedId) this.play(entry);
      else this.select(entry.id);
    });
    // Keyboard focus brings the place into view.
    b.addEventListener('focus', () => {
      if (b.matches(':focus-visible')) this.showPlace(entry.id);
    });
    return b;
  }

  private select(levelId: number): void {
    this.selectedId = levelId;
    for (const b of this.places.querySelectorAll<HTMLElement>('.map-place')) {
      b.classList.toggle('selected', b.dataset.level === String(levelId));
    }
    this.renderCard();
  }

  private play(entry: LevelEntry): void {
    if (entry.special) this.actions.openSpecial(entry.special);
    else this.actions.openLevel(entry.id);
  }

  private showPlace(levelId: number): void {
    if (this.world) this.showV(this.place(this.world, levelId).v);
  }

  private showV(v: number): void {
    if (this.scroll) this.scrollTo(scrollToV(v, this.scroll));
  }

  private scrollTo(top: number): void {
    this.scroller.scrollTop = top;
  }

  // ---------- reveal ----------

  private startReveal(reveal: Reveal, name: string): void {
    this.root.dataset.reveal = name;
    this.reveal = reveal;
  }

  private popStars(levelId: number): void {
    this.places.querySelector(`[data-level="${levelId}"]`)?.classList.add('just-cleared');
  }

  /** Marks places that were not on the map before the win, so they pop up. */
  private popNewPlaces(afterLevelId: number): void {
    for (const b of this.places.querySelectorAll<HTMLElement>('.map-place')) {
      const special = this.world?.specials.find((s) => String(s.id) === b.dataset.level)?.special;
      if (b.dataset.level === String(afterLevelId + 1) || special?.unlockAfterLevel === afterLevelId) b.classList.add('just-found');
    }
  }

  private revealNextPlace(world: WorldEntries, cleared: LevelEntry, next: LevelEntry): void {
    const from = this.place(world, cleared.id);
    const to = this.place(world, next.id);
    const path = { from: from.pos, to: to.pos, fogFrom: from.v + FOG_BEHIND_PLACE, fogTo: this.fogBehind(world, next) };
    // The end of the fog-free range must be a real position to move towards.
    if (path.fogTo === NO_FOG) path.fogTo = this.layoutOf(world).vMax + FOG_BAND;
    this.enterWorld(world, next.id);
    this.fogEdge = path.fogTo;
    this.placeButtons();
    this.popStars(cleared.id);
    this.popNewPlaces(cleared.id);
    this.showPlace(cleared.id);
    this.showForm(cleared);
    let shape: RevealPose['shape'] = 'cleared';
    this.startReveal(
      {
        time: 0,
        seconds: REVEAL_SECONDS,
        at: (t) => {
          const pose = revealPose(path, t);
          if (pose.shape !== shape) {
            shape = pose.shape;
            this.showForm(next);
          }
          if (shape === 'next') {
            const flown = (pose.pos.x - from.pos.x) / (to.pos.x - from.pos.x || 1);
            this.showV(from.v + (to.v - from.v) * flown);
          }
          return pose;
        },
        end: () => {
          this.fogEdge = this.fogBehind(world, next);
          this.showRestingForm();
          this.showV(to.v);
        },
      },
      'place',
    );
  }

  private revealNextWorld(won: { world: WorldEntries; entry: LevelEntry }, target: { world: WorldEntries; entry: LevelEntry }): void {
    this.enterWorld(won.world, won.entry.id);
    this.fogEdge = NO_FOG;
    this.placeButtons();
    this.popStars(won.entry.id);
    this.showPlace(won.entry.id);
    this.showForm(won.entry);
    const from = this.place(won.world, won.entry.id).pos;
    this.startReveal(
      { time: 0, seconds: LEAVE_SECONDS, at: (t) => leavePose(from, NO_FOG, t), end: () => this.arrive(target) },
      'leave-world',
    );
  }

  private arrive({ world, entry }: { world: WorldEntries; entry: LevelEntry }): void {
    this.openWorld(world, entry.id);
    this.popNewPlaces(entry.id - 1);
    const to = this.place(world, entry.id).pos;
    const fogFrom = this.fogBehind(world, undefined);
    const fogTo = this.fogEdge;
    this.startReveal(
      {
        time: 0,
        seconds: ARRIVE_SECONDS,
        at: (t) => arrivePose(to, fogFrom, fogTo, t),
        end: () => {
          this.fogEdge = fogTo;
        },
      },
      'arrive-world',
    );
  }

  // ---------- header and card ----------

  private renderBar(coins: number): void {
    const pvp = el('button', 'pvp-entry-btn');
    pvp.type = 'button';
    pvp.dataset.pvpEntry = '1';
    const icon = el('span', 'pvp-entry-icon');
    icon.innerHTML = pvpEntryIconSvg();
    pvp.append(icon, el('span', 'pvp-entry-name', 'Online PvP'));
    pvp.addEventListener('click', () => {
      this.actions.playTap();
      this.actions.openPvp();
    });
    this.bar.replaceChildren(makeCoinBalanceEl(coins), pvp, this.actions.makeSettingsButton());
  }

  private renderNav(shown: WorldEntries): void {
    const worlds = this.overview?.worlds ?? [];
    const i = worlds.indexOf(shown);
    const title = el('div', 'map-title');
    title.append(
      el('span', 'map-world-name', `${shown.world.id} · ${shown.world.name}`),
      el('span', 'map-world-meta', `Level ${shown.start}–${shown.end} · ★ ${shown.earnedStars}/${shown.maxStars}`),
    );
    this.nav.replaceChildren(this.worldArrow(worlds[i - 1], 'prev'), title, this.worldArrow(worlds[i + 1], 'next'));
  }

  private worldArrow(world: WorldEntries | undefined, dir: 'prev' | 'next'): HTMLButtonElement {
    const b = el('button', `map-arrow map-arrow-${dir}`, dir === 'prev' ? '‹' : '›');
    b.type = 'button';
    if (!world) {
      b.disabled = true;
      b.classList.add('none');
      b.setAttribute('aria-hidden', 'true');
      return b;
    }
    const found = world.levels.some((l) => l.open);
    b.dataset.world = String(world.world.id);
    b.disabled = !found;
    b.setAttribute('aria-label', found ? `Zu Welt ${world.world.id}, ${world.world.name}` : 'Nächste Welt, noch nicht entdeckt');
    b.addEventListener('click', () => {
      this.actions.playTap();
      const target = world.levels.find((l) => this.isTarget(l));
      this.openWorld(world, (target ?? lastOpenLevel(world) ?? world.levels[0]!).id);
    });
    return b;
  }

  private renderCard(): void {
    const { entry } = this.find(this.selectedId) ?? {};
    if (!entry) return;
    const { special, stars, bestMs } = entry;
    this.card.dataset.level = String(entry.id);
    const head = el('div', 'map-card-head');
    head.append(el('span', 'map-card-name', special ? entry.name : `${entry.id} · ${entry.name}`));
    if (entry.label) head.append(makeLevelLabelEl(entry.label));
    const meta = el('div', 'map-card-meta');
    meta.append(el('span', 'level-stars', stars !== undefined ? starText(stars) : (special?.subtitle ?? 'Neu entdeckt')));
    if (bestMs !== undefined) {
      const time = el('span', 'level-time', formatLevelTime(bestMs));
      time.dataset.bestTimeMs = String(bestMs);
      meta.append(time);
    }
    const mechs = mechStripEl(entry.mechanics());
    if (mechs) meta.append(mechs);
    const play = el('button', 'btn map-play', stars === undefined ? 'Spielen' : 'Nochmal');
    play.type = 'button';
    play.addEventListener('click', () => {
      this.actions.playTap();
      this.play(entry);
    });
    const info = el('div', 'map-card-info');
    info.append(head, meta);
    this.card.replaceChildren(info, play);
  }
}

function lastOpenLevel(world: WorldEntries): LevelEntry | undefined {
  return world.levels.filter((l) => l.open).at(-1);
}
