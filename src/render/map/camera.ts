import type { MapPoint } from './layout';

/** Projection between map ground coordinates (u right, v up on screen) and CSS pixels; pure, shared by the 3D view and the place buttons. */

/** Camera angle above the ground (radians). */
export const MAP_ELEVATION = (40 * Math.PI) / 180;
/** Depth of the zone in which the fog closes (in v). */
export const FOG_BAND = 5.5;
/** Fog edge that hides nothing. */
export const NO_FOG = 1e6;

/** Tiles across a phone screen, and limits of the tile size (CSS px). */
const TILES_ACROSS = 14;
const MIN_TILE_PX = 22;
const MAX_TILE_PX = 38;

/** CSS px per tile for a screen width. */
export function tilePx(width: number): number {
  return Math.min(MAX_TILE_PX, Math.max(MIN_TILE_PX, width / TILES_ACROSS));
}

/** CSS px per unit of v: ground is foreshortened by the camera angle. */
export function vPx(width: number): number {
  return tilePx(width) * Math.sin(MAP_ELEVATION);
}

/** Scrollable strip of the map: `vTop` sits `top` px below the start of the content, `vBottom` `bottom` px above its end. */
export interface MapScroll {
  readonly width: number;
  readonly height: number;
  readonly top: number;
  readonly contentHeight: number;
  readonly vTop: number;
}

/** Content from `vBottom` to `vTop` plus room for header and card; at least one screen high. */
export function mapScroll(
  size: { width: number; height: number },
  insets: { top: number; bottom: number },
  vBottom: number,
  vTop: number,
): MapScroll {
  const px = vPx(size.width);
  const contentHeight = Math.max(size.height, insets.top + (vTop - vBottom) * px + insets.bottom);
  return { ...size, top: insets.top, contentHeight, vTop: vBottom + (contentHeight - insets.top - insets.bottom) / px };
}

/** Content position (CSS px) of a ground point at path height. */
export function contentPoint(p: MapPoint, s: MapScroll): { x: number; y: number } {
  return { x: s.width / 2 + p.u * tilePx(s.width), y: s.top + (s.vTop - p.v) * vPx(s.width) };
}

/** v in the middle of the screen at a scroll position. */
export function centerV(scrollTop: number, s: MapScroll): number {
  return s.vTop - (scrollTop + s.height / 2 - s.top) / vPx(s.width);
}

/** Scroll position that shows `v` at `share` of the screen height, clamped to the content. */
export function scrollToV(v: number, s: MapScroll, share = 0.55): number {
  const y = s.top + (s.vTop - v) * vPx(s.width);
  return Math.min(Math.max(0, y - s.height * share), Math.max(0, s.contentHeight - s.height));
}
