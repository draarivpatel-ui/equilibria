/**
 * Equilibria Display Formatting
 * Pure number/currency/flip-transition formatters shared by the app
 * controller. Zero dependencies. No DOM access, so this module is
 * unit-testable in Node.
 */

/**
 * Human-readable names for raw parameter keys, shown in all user-facing
 * Decision copy instead of camelCase code identifiers.
 */
export const HUMAN_PARAM_NAMES = {
  returnRate: 'the return rate',
  baseDepartureRate: 'the base departure rate',
  couplingStrength: 'the coupling strength',
  surgeMultiplier: 'the surge multiplier',
  baseArrivalRate: 'the base arrival rate',
  numDoctors: 'the number of doctors',
  baseInflow: 'the mean inflow',
  baseWithdrawal: 'the base withdrawal',
  evapCoeff: 'the evaporation rate',
  evapExponent: 'the evaporation exponent',
  serviceRate: 'the service rate',
  lostTripPenalty: 'the lost trip penalty',
  rebalancingCostPerBike: 'the rebalancing cost per bike',
};

/**
 * Resolve a raw parameter key to its human-readable name.
 */
export function humanParamName(key) {
  return HUMAN_PARAM_NAMES[key] || key;
}

/**
 * Format a number for compact display (k/M suffixes, fixed decimals).
 * Used on chart axes and dense metric grids where space is tight.
 */
export function formatNumber(n) {
  if (typeof n !== 'number') return String(n);
  if (Math.abs(n) >= 1e6) return (n / 1e6).toFixed(2) + 'M';
  if (Math.abs(n) >= 1e3) return (n / 1e3).toFixed(2) + 'k';
  if (Number.isInteger(n)) return String(n);
  return n.toFixed(4);
}

/**
 * Format a number with thousands separators for human-readable prose.
 */
export function formatNumberHuman(n) {
  if (typeof n !== 'number') return String(n);
  return n.toLocaleString('en-US', { maximumFractionDigits: 2 });
}

/**
 * Convert a units string like '$/day' or '$/year' to a spoken phrase.
 */
function unitsToPhrase(units) {
  if (typeof units !== 'string' || units.length === 0) return '';
  if (units === '$/day') return 'per day';
  if (units === '$/year') return 'per year';
  return units.startsWith('$') ? units.slice(1) : units;
}

/**
 * Format a signed currency value as clean human prose, e.g.
 * "+$1,259 per day" or "-$5,771,829 per year". Never produces a
 * double-dollar string like "+$1.26k $/day".
 */
export function formatSignedCurrency(val, units) {
  const sign = val >= 0 ? '+' : '-';
  const phrase = unitsToPhrase(units);
  const num = formatNumberHuman(Math.abs(val));
  return phrase ? `${sign}$${num} ${phrase}` : `${sign}$${num}`;
}

/**
 * Format a plain (unsigned) currency value as clean human prose.
 */
export function formatCurrency(val, units) {
  const phrase = unitsToPhrase(units);
  const num = formatNumberHuman(Math.abs(val));
  return phrase ? `$${num} ${phrase}` : `$${num}`;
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
 * Uses natural English ("switches from A to B") instead of code arrows,
 * human parameter names instead of camelCase keys, and clean currency.
 *
 * findFlipThreshold stores fromPolicy/toPolicy as the transition seen when
 * the parameter INCREASES through the flip (below-threshold policy first,
 * above-threshold policy second). The live direction depends on where the
 * current parameter value sits relative to the flip:
 *   - current value below the flip ("rises above"): the stored order is the
 *     live transition (below-policy to above-policy).
 *   - current value above the flip ("drops below"): the live transition is
 *     reversed (above-policy to below-policy), so the names are swapped.
 *
 * @param {object} flip single flip entry from findFlipThreshold
 * @param {object} ft full flip-threshold result (parameter, units, currentValue)
 * @param {string} benefitUnits e.g. '$/day'
 * @returns {{direction: string, text: string, marginStr: string, verifiedStr: string}}
 */
export function formatFlipTransition(flip, ft, benefitUnits) {
  const paramName = humanParamName(ft.parameter || 'parameter');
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
    ? `${formatCurrency(flip.marginAtFlip, benefitUnits)} margin`
    : '';
  const verifiedStr = flip.verifiedContinuous === false ? ' (discontinuous)' : '';
  return {
    direction,
    text: `${paramName} ${direction} ${flip.value.toFixed(4)}${paramUnits}: switches from ${fromName} to ${toName}`,
    marginStr,
    verifiedStr,
  };
}
