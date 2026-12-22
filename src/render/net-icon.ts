/** Fischernetz: a round net with knots and a float (48x48 viewBox). */
export function netSvg(): string {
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
