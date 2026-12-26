/**
 * Equilibria Verdict Banner Builder
 * Pure function that turns live model and sensitivity results into one
 * plain-English sentence: what policy wins right now, by how much, and
 * the exact parameter value where the decision flips. Never hardcoded.
 */

import { humanParamName, formatNumberHuman } from './format.js';

function formatMoney(value) {
  return `$${formatNumberHuman(Math.abs(value))}`;
}

function unitsPhrase(units) {
  // '$/day' becomes ' per day' so '$16.48' + ' per day' reads naturally.
  if (typeof units !== 'string' || units.length === 0) return '';
  if (units === '$/day') return ' per day';
  if (units === '$/year') return ' per year';
  return units.startsWith('$') ? ` ${units.slice(1)}` : ` ${units}`;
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

  // Honest framing: when every policy has negative net benefit the decision
  // is cost minimization, not a "win". Phrase the verdict as the lowest-cost
  // option and its savings versus the status quo instead of claiming a
  // negative number "wins right now".
  const allNegative = modelResult.policies.every(
    (p) => typeof p.netBenefit === 'number' && p.netBenefit < 0
  );

  // Honest framing: when the top two policies are within one cent, report a
  // tie instead of claiming one "wins right now, leading by $0.00".
  const TIE_TOLERANCE = 0.01;
  const tied = runnerUp !== null && Math.abs(margin) < TIE_TOLERANCE;

  let sentence;
  if (tied) {
    sentence = `Tied: ${recommendation.name} and ${runnerUp.name} (difference ${formatMoney(margin)}${phrase})`;
  } else if (allNegative) {
    const costWord = /year/i.test(benefitUnits) ? 'annual' : 'daily';
    const statusQuo = modelResult.policies.find((p) => p.id === 'status-quo');
    const savings = statusQuo && statusQuo.id !== recommendation.id
      ? recommendation.netBenefit - statusQuo.netBenefit
      : null;
    sentence = `Lowest ${costWord} cost: ${recommendation.name}`;
    if (savings !== null && savings > 0) {
      sentence += ` (saves ${formatMoney(savings)}${phrase} vs ${statusQuo.name})`;
    }
  } else {
    sentence = `${recommendation.name} wins right now`;
    if (runnerUp) {
      sentence += `, leading ${runnerUp.name} by ${formatMoney(margin)}${phrase}`;
    } else {
      sentence += ` by ${formatMoney(margin)}${phrase}`;
    }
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
    const paramName = humanParamName(ft.parameter);
    sentence += `; the decision flips to ${flipWinner} when ${paramName} ${direction} ${flip.value.toFixed(4)}${paramUnits}`;
  } else if (ft && ft.noFlip) {
    const paramName = humanParamName(ft.parameter);
    const rangeStr = ft.range
      ? ` across ${paramName} ${ft.range.low} to ${ft.range.high}${ft.units ? ` ${ft.units}` : ''}`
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
