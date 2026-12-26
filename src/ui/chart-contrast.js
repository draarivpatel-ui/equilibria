/**
 * Equilibria Chart Label Contrast
 * Pure contrast math and the series-color to CSS-token map used to keep
 * every chart text label at WCAG AA (>= 4.5:1) against the chart
 * background in both themes. Zero dependencies. No DOM access, so this
 * module is unit-testable in Node.
 *
 * Raw series colors (e.g. #f59e0b amber, #22c55e green, #ef4444 red) are
 * tuned for lines and swatches, not small text: on the light chart
 * background they score as low as 1.96:1. Text labels therefore resolve
 * through dedicated --chart-label-* tokens defined per theme in
 * styles.css, each verified at >= 4.5:1 against --bg-tertiary (the chart
 * container background) in both light and dark themes.
 */

/**
 * Map a raw series/marker color to its dedicated chart label CSS token.
 * Keys are lowercase hex; unknown colors return null (callers fall back
 * to the neutral label token or secondary text color).
 */
export const SERIES_LABEL_TOKENS = {
  '#f59e0b': '--chart-label-amber',
  '#22c55e': '--chart-label-green',
  '#ef4444': '--chart-label-red',
  '#3b82f6': '--chart-label-blue',
  '#64748b': '--chart-label-neutral',
  '#475569': '--chart-label-neutral',
  '#8b5cf6': '--chart-label-violet',
  '#ec4899': '--chart-label-pink',
};

/**
 * Resolve the label token for a raw series color.
 * @param {string} color raw hex color
 * @returns {string|null} CSS variable name or null when unmapped
 */
export function labelTokenForColor(color) {
  if (typeof color !== 'string') return null;
  return SERIES_LABEL_TOKENS[color.trim().toLowerCase()] || null;
}

/**
 * Relative luminance of a #rrggbb color (WCAG 2.x formula).
 */
export function relativeLuminance(hex) {
  const c = String(hex).replace('#', '');
  const rgb = [0, 2, 4]
    .map((i) => parseInt(c.substr(i, 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}

/**
 * WCAG contrast ratio between two #rrggbb colors (1:1 to 21:1).
 */
export function contrastRatio(a, b) {
  const l1 = relativeLuminance(a);
  const l2 = relativeLuminance(b);
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * Pick a readable text color (#ffffff or #0f172a) for text drawn directly
 * on top of a filled bar/swatch of the given color, whichever scores
 * higher contrast. Used for the Monte Carlo in-bar share labels.
 */
export function pickOnColorText(bgHex) {
  const white = contrastRatio('#ffffff', bgHex);
  const ink = contrastRatio('#0f172a', bgHex);
  return white >= ink ? '#ffffff' : '#0f172a';
}
