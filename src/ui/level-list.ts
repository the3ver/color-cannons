import { paletteHex } from '../core/palette';
import type { SpecialLevelSpec } from '../levels/special';
import { worldForLevel } from '../levels/worlds';
import { specialIconSvg } from '../render/stage-fx';
import { el, hexCss, starText } from './dom';
import { makeCoinBalanceEl, makeLevelLabelEl, mechStripEl } from './level-badges';
import type { LevelEntry, LevelOverview, WorldEntries } from './level-entries';
import { formatLevelTime } from './progress';
import { pvpEntryIconSvg } from './pvp-ui';
import { createTapCounter, stepTapCounter } from './tap-counter';

/** What the level selection asks the app to do. */
export interface LevelSelectActions {
  makeSettingsButton(): HTMLButtonElement;
  playTap(): void;
  isReducedMotion(): boolean;
  openPvp(): void;
  openLevel(levelId: number): void;
  openSpecial(spec: SpecialLevelSpec): void;
  unlockAll(): void;
}

/** Level selection as a scrolling list with one section per world. */
export class LevelListScreen {
  readonly root = el('section', 'screen list');
  private tapCounter = createTapCounter();
  private worldNavObserver: ResizeObserver | null = null;

  constructor(private readonly actions: LevelSelectActions) {}

  show(overview: LevelOverview, coins: number): void {
    const { worlds, targetLevelId } = overview;
    const lastLevelId = worlds.at(-1)?.end;
    this.tapCounter = createTapCounter();
    this.worldNavObserver?.disconnect();
    this.worldNavObserver = null;
    const listBar = el('div', 'list-bar');
    listBar.append(makeCoinBalanceEl(coins), this.actions.makeSettingsButton());
    this.root.replaceChildren(listBar, el('h1', 'title', 'Color Cannons'), this.pvpEntry());

    const sectionEls = new Map<number, HTMLElement>();
    if (worlds.length > 1) this.addWorldNav(worlds, worldForLevel(targetLevelId).id, sectionEls);

    let targetBtn: HTMLButtonElement | null = null;
    for (const entries of worlds) {
      const { world } = entries;
      const section = el('section', 'world-section');
      section.dataset.world = String(world.id);
      // World palette as CSS variables (--wc0..--wc5, index = ColorId) for themed list styling.
      paletteHex(world.id).forEach((hex, i) => {
        section.style.setProperty(`--wc${i}`, hexCss(hex));
      });
      const header = el('div', 'world-header');
      const title = el('h2', 'world-title');
      title.append(el('span', 'world-kicker', `Welt ${world.id}`), ' ', el('span', 'world-theme', world.name));
      header.append(title, el('span', 'world-meta', `${entries.start}–${entries.end} · ★ ${entries.earnedStars}/${entries.maxStars}`));
      section.append(header);

      if (entries.specials.length > 0) {
        const specialGrid = el('div', 'special-grid');
        for (const entry of entries.specials) if (entry.special) specialGrid.append(this.specialButton(entry, entry.special));
        section.append(specialGrid);
      }

      const grid = el('div', 'level-grid');
      for (const entry of entries.levels) {
        const isCurrent = entry.id === targetLevelId && (targetLevelId > 1 || overview.started);
        const b = this.levelButton(entry, isCurrent, entry.id === lastLevelId);
        if (entry.id === targetLevelId) targetBtn = b;
        grid.append(b);
      }
      section.append(grid);
      sectionEls.set(world.id, section);
      this.root.append(section);
    }

    if (targetLevelId > 4 && targetBtn) {
      this.root.dataset.autoScrollTarget = String(targetLevelId);
      const btn = targetBtn;
      requestAnimationFrame(() => {
        btn.scrollIntoView?.({ behavior: 'auto', block: 'center' });
      });
    } else {
      delete this.root.dataset.autoScrollTarget;
      this.root.scrollTop = 0;
    }
  }

  private pvpEntry(): HTMLElement {
    const section = el('div', 'pvp-entry-section');
    const btn = el('button', 'pvp-entry-btn');
    btn.type = 'button';
    btn.dataset.pvpEntry = '1';
    const icon = el('span', 'pvp-entry-icon');
    icon.innerHTML = pvpEntryIconSvg();
    btn.append(icon, el('span', 'pvp-entry-name', 'Online PvP'), el('span', 'pvp-entry-sub', 'Gegen Freund spielen'));
    btn.addEventListener('click', () => {
      this.tap();
      this.actions.openPvp();
    });
    section.append(btn);
    return section;
  }

  /** Every tap on something else restarts the hidden unlock counter. */
  private tap(): void {
    this.tapCounter = createTapCounter();
    this.actions.playTap();
  }

  private addWorldNav(worlds: readonly WorldEntries[], activeWorldId: number, sectionEls: ReadonlyMap<number, HTMLElement>): void {
    const pillEls = new Map<number, HTMLButtonElement>();
    const setActiveWorld = (worldId: number): void => {
      for (const [id, pill] of pillEls) {
        const active = id === worldId;
        pill.classList.toggle('active', active);
        if (active) pill.setAttribute('aria-current', 'true');
        else pill.removeAttribute('aria-current');
      }
    };
    const worldNav = el('nav', 'world-nav');
    worldNav.setAttribute('aria-label', 'Welten');
    const syncWorldNavHeight = (): void => {
      const h = Math.ceil(worldNav.getBoundingClientRect().height);
      if (h > 0) this.root.style.setProperty('--world-nav-h', `${h}px`);
    };
    for (const { world, start, end } of worlds) {
      const pill = el('button', 'world-pill');
      pill.type = 'button';
      pill.dataset.world = String(world.id);
      pill.append(el('span', 'world-pill-label', `Welt ${world.id}`), el('span', 'world-pill-range', `${start}–${end}`));
      pill.addEventListener('click', () => {
        this.tap();
        setActiveWorld(world.id);
        syncWorldNavHeight();
        sectionEls.get(world.id)?.scrollIntoView?.({
          behavior: this.actions.isReducedMotion() ? 'auto' : 'smooth',
          block: 'start',
        });
      });
      pillEls.set(world.id, pill);
      worldNav.append(pill);
    }
    setActiveWorld(activeWorldId);
    this.root.append(worldNav);
    syncWorldNavHeight();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(syncWorldNavHeight);
      ro.observe(worldNav);
      this.worldNavObserver = ro;
    }
  }

  private specialButton(entry: LevelEntry, spec: SpecialLevelSpec): HTMLButtonElement {
    const { open, stars } = entry;
    const b = el('button', `special-btn${open ? '' : ' locked'}`);
    b.type = 'button';
    b.dataset.special = spec.slug;
    b.dataset.level = String(entry.id);
    const icon = el('span', 'special-icon');
    icon.innerHTML = specialIconSvg(spec.icon);
    const sub = stars !== undefined ? starText(stars) : open ? spec.subtitle : `Ab Level ${spec.unlockAfterLevel}`;
    const meta = el('span', 'special-meta');
    meta.append(el('span', 'special-stars', sub), ...bestTimeEls(entry));
    b.append(icon, el('span', 'special-name', entry.name), ...labelEls(entry), meta, ...mechanicEls(entry));
    if (!open) b.setAttribute('aria-disabled', 'true');
    b.addEventListener('click', () => {
      if (!open) return;
      this.tap();
      this.actions.openSpecial(spec);
    });
    return b;
  }

  private levelButton(entry: LevelEntry, isCurrent: boolean, isLast: boolean): HTMLButtonElement {
    const { open, stars } = entry;
    const b = el('button', `level-btn${open ? '' : ' locked'}${isCurrent ? ' current' : ''}`);
    b.dataset.level = String(entry.id);
    if (isCurrent) b.dataset.current = '1';
    const meta = el('span', 'level-meta');
    meta.append(el('span', 'level-stars', stars === undefined ? (open ? '' : 'gesperrt') : starText(stars)), ...bestTimeEls(entry));
    // Locked tiles show their symbols too (preview of what is coming), dimmed with the whole tile.
    b.append(
      el('span', 'level-num', String(entry.id)),
      el('span', 'level-name', entry.name),
      ...labelEls(entry),
      meta,
      ...mechanicEls(entry),
    );
    if (!open) b.setAttribute('aria-disabled', 'true');
    b.addEventListener('click', () => {
      if (open) {
        this.tap();
        this.actions.openLevel(entry.id);
        return;
      }
      const res = stepTapCounter(this.tapCounter, isLast, performance.now());
      this.tapCounter = res.state;
      if (res.reached) this.actions.unlockAll();
    });
    return b;
  }
}

function labelEls(entry: LevelEntry): HTMLElement[] {
  return entry.label ? [makeLevelLabelEl(entry.label)] : [];
}

function mechanicEls(entry: LevelEntry): HTMLElement[] {
  const strip = mechStripEl(entry.mechanics());
  return strip ? [strip] : [];
}

function bestTimeEls(entry: LevelEntry): HTMLElement[] {
  if (entry.bestMs === undefined) return [];
  const time = el('span', 'level-time', formatLevelTime(entry.bestMs));
  time.dataset.bestTimeMs = String(entry.bestMs);
  return [time];
}
