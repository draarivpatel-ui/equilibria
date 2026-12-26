/**
 * Equilibria Display Formatting
 * Pure number/currency/flip-transition formatters shared by the app
 * controller. Zero dependencies. No DOM access, so this module is
 * unit-testable in Node.
 */

/**
 * Format a number for compact display (k/M suffixes, fixed decimals).
 */
export function formatNumber(n) {
  if (typeof n !== 'number') return String(n);
  if (Math.abs(n) >= 1e6) return (n / 1e6).toFixed(2) + 'M';
  if (Math.abs(n) >= 1e3) return (n / 1e3).toFixed(2) + 'k';
  if (Number.isInteger(n)) return String(n);
  return n.toFixed(4);
}

/**
 * Format a signed currency value with explicit units, e.g. "+$16.48 $/day".
 */
export function formatSignedCurrency(val, units) {
  const sign = val >= 0 ? '+' : '-';
  return `${sign}$${formatNumber(Math.abs(val))} ${units}`;
}

/**
 * Format a human-readable metric key name.
 */
export function formatMetricName(key) {
  return key
    .replace(/([A-Z])/g, ' $1')
    .replace(/^./, s => s.toUpperCase())
    .replace(/_/g, ' ')
    .trim();
}

/**
 * Format one decision-flip transition for the Decision Card and summary.
 *
 * findFlipThreshold stores fromPolicy/toPolicy as the transition seen when
 * the parameter INCREASES through the flip (below-threshold policy first,
 * above-threshold policy second). The live direction depends on where the
 * current parameter value sits relative to the flip:
 *   - current value below the flip ("rises above"): the stored order is the
 *     live transition (below-policy -> above-policy).
 *   - current value above the flip ("drops below"): the live transition is
 *     reversed (above-policy -> below-policy), so the names are swapped.
 * This keeps the Decision Card, summary, and verdict banner in exact
 * agreement about which policy you move from and which you move to.
 *
 * @param {object} flip single flip entry from findFlipThreshold
 * @param {object} ft full flip-threshold result (parameter, units, currentValue)
 * @param {string} benefitUnits e.g. '$/day'
 * @returns {{direction: string, text: string, marginStr: string, residualStr: string, verifiedStr: string}}
 */
export function formatFlipTransition(flip, ft, benefitUnits) {
  const paramName = ft.parameter || 'parameter';
  const paramUnits = ft.units ? ` ${ft.units}` : '';
  const cur = ft.currentValue;
  let direction = 'crosses';
  if (typeof cur === 'number' && isFinite(cur)) {
    direction = flip.value >= cur ? 'rises above' : 'drops below';
  }
  const belowName = flip.fromPolicyName || flip.fromPolicy;
  const aboveName = flip.toPolicyName || flip.toPolicy;
  const fromName = direction === 'drops below' ? aboveName : belowName;
  const toName = direction === 'drops below' ? belowName : aboveName;
  const marginStr = typeof flip.marginAtFlip === 'number'
    ? `$${formatNumber(flip.marginAtFlip)} ${benefitUnits} margin`
    : '';
  const residualStr = typeof flip.indifferenceResidual === 'number'
    ? `residual $${formatNumber(flip.indifferenceResidual)}`
    : '';
  const verifiedStr = flip.verifiedContinuous === false ? ' (discontinuous)' : '';
  return {
    direction,
    text: `${paramName} ${direction} ${flip.value.toFixed(4)}${paramUnits}: ${fromName} -> ${toName}`,
    marginStr,
    residualStr,
    verifiedStr,
  };
}
