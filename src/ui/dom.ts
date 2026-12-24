/** Small DOM and text helpers shared by all screens. */

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
}

export function hexCss(hex: number): string {
  return `#${hex.toString(16).padStart(6, '0')}`;
}

export function starText(n: number): string {
  return '★'.repeat(n) + '☆'.repeat(3 - n);
}
