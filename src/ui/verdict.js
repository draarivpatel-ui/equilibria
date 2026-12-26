/**
 * Equilibria Verdict Banner Builder
 * Pure function that turns live model and sensitivity results into one
 * plain-English sentence: what policy wins right now, by how much, and
 * the exact parameter value where the decision flips. Never hardcoded.
 */

function formatMoney(value) {
  const abs = Math.abs(value);
  if (abs >= 1e6) return `$${(abs / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `$${(abs / 1e3).toFixed(2)}k`;
  return `$${abs.toFixed(2)}`;
}

function unitsPhrase(units) {
  // '$/day' becomes '/day' so '$16.48' + '/day' reads as '$16.48/day'.
  if (typeof units !== 'string' || units.length === 0) return '';
  return units.startsWith('$') ? units.slice(1) : ` ${units}`;
}

/**
 * Build the one-sentence verdict for the current live state.
 * @param {object|null} modelResult result from a model runner (state.modelResult)
 * @param {object|null} sensitivityResult quick sensitivity (state.sensitivityResult)
 * @param {object} meta model metadata with optional benefitUnits fallback
 * @returns {string|null} the verdict sentence, or null when no result is loaded
 */
export function buildVerdict(modelResult, sensitivityResult, meta = {}) {
  if (!modelResult || !modelResult.recommendation ||
      !Array.isArray(modelResult.policies) || modelResult.policies.length === 0) {
    return null;
  }

  const benefitUnits = (modelResult.units && modelResult.units.benefit) || meta.benefitUnits || '$/day';
  const phrase = unitsPhrase(benefitUnits);
  const recommendation = modelResult.recommendation;

  const others = modelResult.policies
    .filter((p) => p.id !== recommendation.id)
    .sort((a, b) => b.netBenefit - a.netBenefit);
  const runnerUp = others.length > 0 ? others[0] : null;
  const margin = runnerUp
    ? recommendation.netBenefit - runnerUp.netBenefit
    : recommendation.netBenefit;

  let sentence = `${recommendation.name} wins right now`;
  if (runnerUp) {
    sentence += `, leading ${runnerUp.name} by ${formatMoney(margin)}${phrase}`;
  } else {
    sentence += ` by ${formatMoney(margin)}${phrase}`;
  }

  const ft = sensitivityResult && sensitivityResult.flipThreshold;
  if (ft && !ft.noFlip && Array.isArray(ft.flips) && ft.flips.length > 0) {
    const flip = ft.primaryFlip || ft.flips[0];
    const current = typeof ft.currentValue === 'number' && isFinite(ft.currentValue)
      ? ft.currentValue
      : null;
    const direction = current !== null && flip.value < current ? 'drops below' : 'rises above';
    const flipWinner = direction === 'rises above'
      ? (flip.toPolicyName || flip.toPolicy)
      : (flip.fromPolicyName || flip.fromPolicy);
    const paramUnits = ft.units ? ` ${ft.units}` : '';
    sentence += `; the decision flips to ${flipWinner} when ${ft.parameter} ${direction} ${flip.value.toFixed(4)}${paramUnits}`;
  } else if (ft && ft.noFlip) {
    const rangeStr = ft.range
      ? ` across ${ft.parameter} ${ft.range.low} to ${ft.range.high}${ft.units ? ` ${ft.units}` : ''}`
      : '';
    const thresholds = modelResult.metrics && modelResult.metrics.thresholds;
    if (thresholds && typeof thresholds.rationingWithdrawal === 'number') {
      const triggerUnits = ft.units ? ` ${ft.units}` : '';
      sentence += `; no policy flip occurs${rangeStr}, and the rationing trigger tips at ${thresholds.rationingWithdrawal.toFixed(2)}${triggerUnits}`;
    } else {
      sentence += `; no policy flip occurs${rangeStr}`;
    }
  }

  sentence += '.';
  return sentence;
}
