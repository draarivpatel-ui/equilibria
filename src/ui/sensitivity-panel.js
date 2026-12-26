/**
 * Equilibria Sensitivity Panel Computation
 * Pure computation behind the Decision-tab quick sensitivity payload and
 * the full Sensitivity-tab analysis. Keeping the two payloads in separate
 * modules functions (and separate app state fields) prevents the Decision
 * tab's quick re-run from clobbering the Sensitivity tab's frontier and
 * paramRanges, which previously crashed the frontier Update button after
 * any slider move. Zero dependencies. No DOM access, unit-testable in Node.
 */

import {
  tornadoSensitivity,
  decisionFlipFrontier,
  findFlipThreshold,
  monteCarloAnalysis,
} from '../engine/sensitivity.js';

/**
 * Per-scenario sensitivity configuration: tornado/Monte Carlo parameter
 * ranges, frontier axes, and the flip-threshold search window. The flip
 * search always uses frontierParam1 over frontierRange1, which matches the
 * Decision-tab flip parameter for every scenario.
 */
export const SENSITIVITY_CONFIG = {
  'bike-share': {
    paramRanges: {
      returnRate: { low: 0.3, high: 1.2 },
      baseDepartureRate: { low: 2.0, high: 5.0 },
      lostTripPenalty: { low: 1.0, high: 5.0 },
      rebalancingCostPerBike: { low: 1.0, high: 8.0 },
    },
    frontierParam1: 'returnRate',
    frontierParam2: 'rebalancingCostPerBike',
    frontierRange1: { min: 0.3, max: 1.2 },
    frontierRange2: { min: 1.0, max: 8.0 },
    flipUnits: 'return ratio',
    quickMonteCarloSamples: 200,
    quickSeed: 42,
    fullMonteCarloSamples: 500,
    fullSeed: 12345,
  },
  'er-surge': {
    paramRanges: {
      surgeMultiplier: { low: 1.0, high: 3.0 },
      baseArrivalRate: { low: 4.0, high: 10.0 },
      numDoctors: { low: 3, high: 6 },
      serviceRate: { low: 1.5, high: 3.0 },
    },
    frontierParam1: 'surgeMultiplier',
    frontierParam2: 'numDoctors',
    frontierRange1: { min: 1.0, max: 3.0 },
    frontierRange2: { min: 2, max: 8 },
    flipUnits: 'x baseline',
    quickMonteCarloSamples: 200,
    quickSeed: 42,
    fullMonteCarloSamples: 500,
    fullSeed: 12345,
  },
  'reservoir': {
    paramRanges: {
      baseWithdrawal: { low: 20, high: 60 },
      baseInflow: { low: 30, high: 70 },
      evapCoeff: { low: 15, high: 45 },
      evapExponent: { low: 1.0, high: 2.0 },
    },
    frontierParam1: 'baseWithdrawal',
    frontierParam2: 'baseInflow',
    frontierRange1: { min: 10, max: 70 },
    frontierRange2: { min: 20, max: 80 },
    flipUnits: 'AF/day',
    quickMonteCarloSamples: 200,
    quickSeed: 42,
    fullMonteCarloSamples: 500,
    fullSeed: 12345,
  },
};

const METRIC_KEY = 'recommendation.netBenefit';

function uniformDistributions(paramRanges) {
  const distributions = {};
  for (const [param, range] of Object.entries(paramRanges)) {
    distributions[param] = { type: 'uniform', low: range.low, high: range.high };
  }
  return distributions;
}

/**
 * Quick sensitivity payload for the Decision tab (decision card, verdict
 * banner, hero evidence chart, exports). Deliberately contains ONLY
 * tornado, flipThreshold, and monteCarlo: no frontier, no paramRanges.
 * Runs on every simulation re-run, so it stays cheap (200 MC samples).
 *
 * @param {string} modelId scenario id
 * @param {Function} runner model simulation function
 * @param {object} baseParams effective params (defaults merged with live overrides)
 */
export function computeQuickSensitivity(modelId, runner, baseParams) {
  const cfg = SENSITIVITY_CONFIG[modelId];
  const tornado = tornadoSensitivity(runner, baseParams, cfg.paramRanges, METRIC_KEY);
  const flipThreshold = findFlipThreshold(
    runner,
    baseParams,
    cfg.frontierParam1,
    cfg.frontierRange1.min,
    cfg.frontierRange1.max,
    1e-6,
    { steps: 80, units: cfg.flipUnits }
  );
  const monteCarlo = monteCarloAnalysis(
    runner,
    baseParams,
    uniformDistributions(cfg.paramRanges),
    METRIC_KEY,
    cfg.quickMonteCarloSamples,
    cfg.quickSeed
  );
  return { tornado, flipThreshold, monteCarlo };
}

/**
 * Full Sensitivity-tab payload: tornado, 2D frontier, Monte Carlo (500
 * samples), flip threshold, plus the frontier axis names and paramRanges
 * the frontier Update button needs. Stored in its own app state field so
 * Decision-tab quick re-runs never overwrite it.
 *
 * @param {string} modelId scenario id
 * @param {Function} runner model simulation function
 * @param {object} baseParams effective params (defaults merged with live overrides)
 */
export function computeFullSensitivity(modelId, runner, baseParams) {
  const cfg = SENSITIVITY_CONFIG[modelId];
  const tornado = tornadoSensitivity(runner, baseParams, cfg.paramRanges, METRIC_KEY);
  const frontier = decisionFlipFrontier(
    runner,
    baseParams,
    cfg.frontierParam1,
    cfg.frontierRange1,
    cfg.frontierParam2,
    cfg.frontierRange2,
    15
  );
  const monteCarlo = monteCarloAnalysis(
    runner,
    baseParams,
    uniformDistributions(cfg.paramRanges),
    METRIC_KEY,
    cfg.fullMonteCarloSamples,
    cfg.fullSeed
  );
  const flipThreshold = findFlipThreshold(
    runner,
    baseParams,
    cfg.frontierParam1,
    cfg.frontierRange1.min,
    cfg.frontierRange1.max,
    1e-6,
    { steps: 80, units: cfg.flipUnits }
  );
  return {
    tornado,
    frontier,
    monteCarlo,
    flipThreshold,
    frontierParam1: cfg.frontierParam1,
    frontierParam2: cfg.frontierParam2,
    paramRanges: cfg.paramRanges,
    // Snapshot of the exact params this analysis was computed from, so the
    // app can tell whether a later re-run actually changed the inputs.
    paramsSnapshot: { ...baseParams },
    stale: false,
  };
}

/**
 * Recompute only the 2D frontier for the Update button, using the active
 * merged parameters and the tab payload's own paramRanges. Returns null
 * (instead of throwing on undefined ranges) when a param name is unknown.
 *
 * @param {Function} runner model simulation function
 * @param {object} baseParams effective params (defaults merged with live overrides)
 * @param {object} paramRanges ranges from the full sensitivity payload
 * @param {string} param1 first frontier axis parameter name
 * @param {string} param2 second frontier axis parameter name
 */
export function computeFrontierUpdate(runner, baseParams, paramRanges, param1, param2) {
  const range1 = paramRanges ? paramRanges[param1] : undefined;
  const range2 = paramRanges ? paramRanges[param2] : undefined;
  if (!range1 || !range2) return null;
  return decisionFlipFrontier(
    runner,
    baseParams,
    param1,
    { min: range1.low, max: range1.high },
    param2,
    { min: range2.low, max: range2.high },
    15
  );
}
