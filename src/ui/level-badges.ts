import type { LevelLabel, LevelLabelId } from '../levels/labels';
import { el } from './dom';
import type { TileMechanics } from './tile-mechanics';

function levelLabelSvg(id: LevelLabelId): string {
  switch (id) {
    case 'fun':
      return (
        '<svg viewBox="0 0 16 16" aria-hidden="true">' +
        '<circle cx="8" cy="8" r="6.3" fill="none" stroke="currentColor" stroke-width="1.6"/>' +
        '<circle cx="5.8" cy="6.6" r="1" fill="currentColor"/>' +
        '<circle cx="10.2" cy="6.6" r="1" fill="currentColor"/>' +
        '<path d="M5.2 9.5a3.2 3.2 0 0 0 5.6 0" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>' +
        '</svg>'
      );
    case 'bonus':
      return (
        '<svg viewBox="0 0 16 16" aria-hidden="true">' +
        '<circle cx="8" cy="8" r="6.3" fill="none" stroke="currentColor" stroke-width="1.6"/>' +
        '<path d="M8 4.2l1.1 2.3 2.5.4-1.8 1.7.4 2.5L8 9.9l-2.2 1.2.4-2.5-1.8-1.7 2.5-.4z" fill="currentColor"/>' +
        '</svg>'
      );
    case 'special':
      return (
        '<svg viewBox="0 0 16 16" aria-hidden="true">' +
        '<path d="M9.4 1.5L3.2 9h4.1l-1 5.5L12.8 7H8.7l.7-5.5z" fill="currentColor"/>' +
        '</svg>'
      );
    case 'puzzle':
      return (
        '<svg viewBox="0 0 16 16" aria-hidden="true">' +
        '<path d="M5.2 3.5a1.5 1.5 0 1 1 3 0h2.8a1 1 0 0 1 1 1v2.6a1.5 1.5 0 1 1 0 3V12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-2a1.5 1.5 0 1 0 0-2.6V4.5a1 1 0 0 1 1-1h1.2z" fill="currentColor"/>' +
        '</svg>'
      );
  }
}

export function fillLevelLabelEl(target: HTMLElement, label: LevelLabel): void {
  target.dataset.levelLabel = label.id;
  target.setAttribute('aria-label', label.text);
  const icon = el('span', 'level-label-icon');
  icon.setAttribute('aria-hidden', 'true');
  icon.innerHTML = levelLabelSvg(label.id);
  target.replaceChildren(icon, el('span', 'level-label-text', label.text));
}

export function makeLevelLabelEl(label: LevelLabel): HTMLElement {
  const badge = el('span', 'level-label');
  fillLevelLabelEl(badge, label);
  return badge;
}

export function coinSvg(): string {
  return (
    '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">' +
    '<circle cx="12" cy="12" r="10" fill="#ffd60a" stroke="#d98a00" stroke-width="2"/>' +
    '<circle cx="12" cy="12" r="6.5" fill="none" stroke="#f5a600" stroke-width="1.5"/>' +
    '<circle cx="12" cy="12" r="2.2" fill="#d98a00"/>' +
    '</svg>'
  );
}

export function makeCoinBalanceEl(coins: number): HTMLElement {
  const box = el('div', 'coin-balance');
  box.setAttribute('aria-label', `${coins} Münzen`);
  const icon = el('span', 'coin-icon');
  icon.innerHTML = coinSvg();
  box.append(icon, el('span', 'coin-amount', String(coins)));
  return box;
}

/** Symbol strip of a level tile (max 3 + "+N"); null without mechanics. New ones carry a dot and `data-new`. */
export function mechStripEl(tm: TileMechanics): HTMLElement | null {
  if (tm.shown.length === 0) return null;
  const strip = el('span', 'level-mechs');
  for (const { def, isNew } of tm.shown) {
    const icon = el('span', `level-mech${isNew ? ' is-new' : ''}`);
    icon.dataset.mechanic = def.id;
    if (isNew) icon.dataset.new = '1';
    icon.setAttribute('role', 'img');
    icon.setAttribute('aria-label', isNew ? `${def.name} (neu)` : def.name);
    icon.title = def.name;
    icon.innerHTML = def.icon;
    strip.append(icon);
  }
  if (tm.more > 0) {
    const more = el('span', 'level-mech-more', `+${tm.more}`);
    more.setAttribute('aria-label', `${tm.more} weitere Regeln`);
    strip.append(more);
  }
  return strip;
}
