import type { ItemId } from '../core/items';
import { rocketSvg } from '../render/rocket-icon';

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
    case 'net':
      return netSvg();
    case 'quake':
      return quakeSvg();
  }
}

/** Fischernetz: a round net with knots and a float. */
function netSvg(): string {
  return (
    '<svg viewBox="0 0 48 48" aria-hidden="true">' +
    '<circle cx="24" cy="26" r="17" fill="#0a9396" opacity="0.25" stroke="#94d2bd" stroke-width="3"/>' +
    '<path d="M9 20h30M8 28h32M11 36h26M16 11v30M24 9v34M32 11v30" stroke="#e9d8a6" stroke-width="2" fill="none" stroke-linecap="round"/>' +
    '<g fill="#ee9b00"><circle cx="16" cy="20" r="1.8"/><circle cx="24" cy="20" r="1.8"/><circle cx="32" cy="20" r="1.8"/>' +
    '<circle cx="16" cy="28" r="1.8"/><circle cx="24" cy="28" r="1.8"/><circle cx="32" cy="28" r="1.8"/>' +
    '<circle cx="16" cy="36" r="1.8"/><circle cx="24" cy="36" r="1.8"/><circle cx="32" cy="36" r="1.8"/></g>' +
    '<circle cx="36" cy="9" r="5" fill="#ff4d6d" stroke="#fff" stroke-width="2"/>' +
    '<path d="M31 9h10" stroke="#fff" stroke-width="2"/></svg>'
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

/** Farb-Beben: shattering cube inside shock rings. */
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
