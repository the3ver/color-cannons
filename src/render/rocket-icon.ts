/**
 * One rocket drawing (24x24 viewBox, nose up) for the DOM cards (inline SVG) and the cube
 * marker texture (canvas Path2D), so both look the same.
 */
export interface IconPart {
  d: string;
  fill: string;
}

export const ROCKET_PARTS: readonly IconPart[] = [
  // flame
  { d: 'M9.6 17.2 L12 23 L14.4 17.2 Z', fill: '#ff9f1c' },
  { d: 'M10.8 17.2 L12 20.6 L13.2 17.2 Z', fill: '#ffd60a' },
  // fins
  { d: 'M8.2 12.4 L4.6 16.6 L4.6 19 L8.2 17.2 Z', fill: '#ff4d6d' },
  { d: 'M15.8 12.4 L19.4 16.6 L19.4 19 L15.8 17.2 Z', fill: '#ff4d6d' },
  // body
  { d: 'M12 1.2 C15.2 4.2 16.2 8.4 16.2 13 L16.2 17.6 L7.8 17.6 L7.8 13 C7.8 8.4 8.8 4.2 12 1.2 Z', fill: '#f4f1ff' },
  // nose
  { d: 'M12 1.2 C13.7 2.8 14.8 4.6 15.4 6.6 L8.6 6.6 C9.2 4.6 10.3 2.8 12 1.2 Z', fill: '#ff4d6d' },
  // window
  { d: 'M14.3 10.4 A2.3 2.3 0 1 1 9.7 10.4 A2.3 2.3 0 1 1 14.3 10.4 Z', fill: '#3a86ff' },
];

const OUTLINE = '#3b3355';

/** Inline SVG markup of the rocket. */
export function rocketSvg(): string {
  const paths = ROCKET_PARTS.map(
    (p) => `<path d="${p.d}" fill="${p.fill}" stroke="${OUTLINE}" stroke-width="1" stroke-linejoin="round"/>`,
  ).join('');
  return `<svg viewBox="0 0 24 24" aria-hidden="true">${paths}</svg>`;
}
