import type { ItemId } from '../core/items';
import { netSvg } from '../render/net-icon';
import { rocketSvg } from '../render/rocket-icon';
import { specialIconSvg } from '../render/stage-fx';

/** Item symbols (48x48 viewBox) for the item bar, the shop and the unlock cards. */
export function itemSvg(id: ItemId): string {
  switch (id) {
    case 'rocket':
      return rocketSvg();
    case 'turbo':
      return turboSvg();
    case 'joker':
      return jokerSvg();
    case 'recolor':
      return recolorSvg();
    case 'tractor':
      return tractorSvg();
    case 'net':
      return netSvg();
    case 'quake':
      return quakeSvg();
    case 'decay':
      return specialIconSvg('spores');
    case 'laser':
      return specialIconSvg('laser');
    case 'wind':
      return windSvg();
    case 'icicle':
      return icicleSvg();
    case 'wave':
      return waveSvg();
  }
}

/** Wüstenwind: sand gusts around a cannon ball. */
function windSvg(): string {
  return (
    '<svg viewBox="0 0 48 48" aria-hidden="true">' +
    '<g fill="none" stroke-linecap="round" stroke-width="4.5">' +
    '<path d="M5 17h24a6 6 0 1 0-6-6" stroke="#ffd58a"/><path d="M5 26h33a6 6 0 1 1-6 6" stroke="#f0a94b"/>' +
    '<path d="M5 35h15a5 5 0 1 1-5 5" stroke="#ffd58a"/></g>' +
    '<circle cx="39" cy="14" r="2" fill="#fff"/><circle cx="43" cy="20" r="1.5" fill="#fff"/></svg>'
  );
}

/** Eiszapfen: ice spike breaking a cube. */
function icicleSvg(): string {
  return (
    '<svg viewBox="0 0 48 48" aria-hidden="true">' +
    '<rect x="8" y="28" width="32" height="15" rx="3" fill="#3a6fd8" stroke="#fff" stroke-width="2"/>' +
    '<path d="M15 4h18l-9 36z" fill="#9fe3ff" stroke="#fff" stroke-width="2.2" stroke-linejoin="round"/>' +
    '<path d="M24 5v33l9-34z" fill="#5cc4f5"/><path d="M20 8l2.5 13" stroke="#fff" stroke-width="2.4" stroke-linecap="round"/>' +
    '</svg>'
  );
}

/** Flutwelle: breaking wave. */
function waveSvg(): string {
  return (
    '<svg viewBox="0 0 48 48" aria-hidden="true">' +
    '<path d="M4 43V31C6 15 17 6 30 8c8 1 13 7 13 13-4-5-10-5-13-1-4 6 1 13 14 13v10z" fill="#35b6ff" stroke="#fff" stroke-width="2.4" stroke-linejoin="round"/>' +
    '<path d="M9 34c2-10 7-17 15-19" fill="none" stroke="#c9f1ff" stroke-width="3" stroke-linecap="round"/>' +
    '<circle cx="40" cy="8" r="2.2" fill="#c9f1ff"/><circle cx="45" cy="14" r="1.6" fill="#c9f1ff"/></svg>'
  );
}

/** Traktorstrahl: UFO with glowing tractor beam cone below. */
function tractorSvg(): string {
  return (
    '<svg viewBox="0 0 48 48" aria-hidden="true">' +
    '<defs><linearGradient id="tractorBeam" x1="0" y1="0" x2="0" y2="1">' +
    '<stop offset="0%" stop-color="#6fffe9" stop-opacity="0.95"/>' +
    '<stop offset="100%" stop-color="#4db4ff" stop-opacity="0.18"/></linearGradient></defs>' +
    '<polygon points="18,22 30,22 40,45 8,45" fill="url(#tractorBeam)"/>' +
    '<path d="M15 30h18M12 37h24" stroke="#b8fff4" stroke-width="2" stroke-linecap="round" opacity="0.75"/>' +
    '<path d="M16 15a8 8 0 0 1 16 0z" fill="#90e0ef" stroke="#fff" stroke-width="2"/>' +
    '<ellipse cx="24" cy="18" rx="17" ry="6" fill="#7c5cff" stroke="#fff" stroke-width="2.2"/>' +
    '<circle cx="14" cy="18" r="2" fill="#ffd60a"/><circle cx="24" cy="19.5" r="2.2" fill="#6fffe9"/><circle cx="34" cy="18" r="2" fill="#ffd60a"/>' +
    '</svg>'
  );
}

/** Umfärber: a cannon barrel with a two-colour swap arrow. */
function recolorSvg(): string {
  return (
    '<svg viewBox="0 0 48 48" aria-hidden="true">' +
    '<path d="M24 6a18 18 0 0 1 15.6 9" fill="none" stroke="#ff4d6d" stroke-width="5" stroke-linecap="round"/>' +
    '<path d="M24 42a18 18 0 0 1-15.6-9" fill="none" stroke="#3a86ff" stroke-width="5" stroke-linecap="round"/>' +
    '<path d="M42 8l-1 11-10-4z" fill="#ff4d6d"/><path d="M6 40l1-11 10 4z" fill="#3a86ff"/>' +
    '<circle cx="24" cy="24" r="8" fill="#ffd60a" stroke="#fff" stroke-width="2.5"/>' +
    '<circle cx="24" cy="24" r="3" fill="#9b5de5"/></svg>'
  );
}

/** Frost-Bruch: shattering cube inside shock rings. */
function quakeSvg(): string {
  return (
    '<svg viewBox="0 0 48 48" aria-hidden="true">' +
    '<circle cx="24" cy="24" r="21" fill="none" stroke="#c77dff" stroke-width="3" stroke-dasharray="6 5" stroke-linecap="round"/>' +
    '<circle cx="24" cy="24" r="15" fill="none" stroke="#e0aaff" stroke-width="3" opacity="0.8"/>' +
    '<path d="M16 17l8-4 8 4v10l-8 5-8-5z" fill="#9b5de5" stroke="#fff" stroke-width="2.2" stroke-linejoin="round"/>' +
    '<path d="M16 17l8 4 8-4M24 21v11" stroke="#fff" stroke-width="2" fill="none"/>' +
    '<path d="M24 21l-3 5 3 2-2 4" stroke="#2b2347" stroke-width="2" fill="none" stroke-linecap="round"/>' +
    '<rect x="33" y="31" width="4" height="4" rx="1" fill="#e0aaff"/><rect x="10" y="30" width="3.5" height="3.5" rx="1" fill="#e0aaff"/>' +
    '<rect x="35" y="12" width="3" height="3" rx="1" fill="#e0aaff"/></svg>'
  );
}

export function turboSvg(): string {
  return (
    '<svg viewBox="0 0 48 48" aria-hidden="true">' +
    '<path d="M27 4L10 27h12l-3 17 19-24H26l1-16z" fill="#ffd60a" stroke="#ff9f1c" stroke-width="2.5" stroke-linejoin="round"/>' +
    '</svg>'
  );
}

function jokerSvg(): string {
  return (
    '<svg viewBox="0 0 48 48" aria-hidden="true">' +
    '<defs><linearGradient id="jokerGrad" x1="0" y1="0" x2="1" y2="1">' +
    '<stop offset="0%" stop-color="#ff4d6d"/><stop offset="25%" stop-color="#ff9f1c"/>' +
    '<stop offset="50%" stop-color="#ffd60a"/><stop offset="75%" stop-color="#52d273"/>' +
    '<stop offset="100%" stop-color="#3a86ff"/></linearGradient></defs>' +
    '<rect x="17" y="4" width="14" height="5" rx="2.5" fill="#ffd60a"/>' +
    '<rect x="19" y="8" width="10" height="11" rx="2.5" fill="#9b5de5"/>' +
    '<rect x="6" y="21" width="6" height="18" rx="3" fill="#2b2347"/>' +
    '<rect x="36" y="21" width="6" height="18" rx="3" fill="#2b2347"/>' +
    '<rect x="11" y="16" width="26" height="26" rx="11" fill="url(#jokerGrad)" stroke="#fff" stroke-width="2"/>' +
    '<path d="M24 22l2.3 4.8 5.2.7-3.8 3.6.9 5.2-4.6-2.5-4.6 2.5.9-5.2-3.8-3.6 5.2-.7z" fill="#fff"/>' +
    '</svg>'
  );
}
