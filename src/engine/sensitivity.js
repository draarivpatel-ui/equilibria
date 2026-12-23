/**
 * Equilibria Sensitivity & Validation Engine
 * Tornado diagrams, 2D decision-flip frontiers, seeded Monte Carlo,
 * and analytical validation suite. Zero unseeded randomness.
 */

import { integrateRK4, integrateAdaptive, estimateConvergenceOrder, linfinityDiff } from './ode.js';
import {
  runBikeShareSimulation,
  runERSimulation,
  runReservoirSimulation,
  BIKE_SHARE_DEFAULTS,
  ER_DEFAULTS,
  RESERVOIR_DEFAULTS,
  erlangC,
  erlangWq,
  reservoirAnalyticalEquilibrium,
  reservoirCriticalThresholds,
  checkBikeShareConservation,
  checkReservoirMassBalance,
  bikeShareDerivative,
  erDerivative,
  reservoirDerivative,
} from './models.js';

// ============================================================================
// SEEDED PRNG: Mulberry32 (deterministic, zero unseeded randomness)
// ============================================================================

/**
 * Mulberry32 seeded PRNG. Deterministic across runs.
 * @param {number} seed - integer seed
 * @returns {Function} () => float in [0, 1)
 */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Seeded random sample from uniform distribution [low, high].
 */
export function seededUniform(rng, low, high) {
  return low + (high - low) * rng();
}

/**
 * Seeded random sample from normal distribution via Box-Muller.
 */
export function seededNormal(rng, mean, stdDev) {
  const u1 = rng();
  const u2 = rng();
  const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  return mean + stdDev * z;
}

// ============================================================================
// LATIN HYPERCUBE SAMPLING
// ============================================================================

/**
 * Generate Latin Hypercube samples for k parameters, n samples.
 * @param {number} n - number of samples
 * @param {number} k - number of parameters
 * @param {number} seed - PRNG seed
 * @returns {number[][]} n x k matrix of samples in [0, 1)
 */
export function latinHypercube(n, k, seed) {
  const rng = mulberry32(seed);
  const samples = [];

  for (let i = 0; i < n; i++) {
    samples.push(new Array(k).fill(0));
  }

  for (let j = 0; j < k; j++) {
    // Create permuted sequence for parameter j
    const perm = [];
    for (let i = 0; i < n; i++) perm.push(i);
    // Fisher-Yates shuffle with seeded RNG
    for (let i = n - 1; i > 0; i--) {
      const j2 = Math.floor(rng() * (i + 1));
      [perm[i], perm[j2]] = [perm[j2], perm[i]];
    }
    // Assign stratified samples
    for (let i = 0; i < n; i++) {
      samples[i][j] = (perm[i] + rng()) / n;
    }
  }

  return samples;
}

// ============================================================================
// ONE-AT-A-TIME TORNADO SENSITIVITY
// ============================================================================

/**
 * Run one-at-a-time sensitivity analysis (Tornado diagram).
 * For each parameter, vary from low to high while holding others at baseline.
 * Rank parameters by swing in the decision metric.
 *
 * @param {Function} modelFn - function(params) => { metrics: { ... } }
 * @param {object} baseParams - baseline parameter values
 * @param {object} paramRanges - { paramName: { low, high } }
 * @param {string} metricKey - which metric to track (e.g., 'netSocialValue')
 * @returns {{ rankings: Array, baseline: number }}
 */
export function tornadoSensitivity(modelFn, baseParams, paramRanges, metricKey) {
  const baselineResult = modelFn(baseParams);
  const baseline = extractMetric(baselineResult, metricKey);

  const rankings = [];

  for (const [param, range] of Object.entries(paramRanges)) {
    const lowParams = { ...baseParams, [param]: range.low };
    const highParams = { ...baseParams, [param]: range.high };

    const lowResult = modelFn(lowParams);
    const highResult = modelFn(highParams);

    const lowValue = extractMetric(lowResult, metricKey);
    const highValue = extractMetric(highResult, metricKey);

    const swing = Math.abs(highValue - lowValue);
    const lowDelta = lowValue - baseline;
    const highDelta = highValue - baseline;

    rankings.push({
      parameter: param,
      lowValue: range.low,
      highValue: range.high,
      lowResult: lowValue,
      highResult: highValue,
      lowDelta,
      highDelta,
      swing,
      baselineValue: baseline,
    });
  }

  // Sort by swing descending
  rankings.sort((a, b) => b.swing - a.swing);

  return { rankings, baseline };
}

/**
 * Extract a numeric metric from a model result object.
 * Supports dot notation like 'metrics.netSocialValue'.
 */
function extractMetric(result, key) {
  const parts = key.split('.');
  let val = result;
  for (const part of parts) {
    val = val[part];
    if (val === undefined) return 0;
  }
  return typeof val === 'number' ? val : 0;
}

// ============================================================================
// 2D DECISION-FLIP FRONTIER MAP
// ============================================================================

/**
 * Compute 2D decision-flip frontier over two parameters.
 * Grid sweep identifying where the recommended policy changes.
 *
 * @param {Function} modelFn - function(params) => result with .recommendation.id
 * @param {object} baseParams - baseline parameters
 * @param {string} param1 - first parameter name
 * @param {{min: number, max: number}} range1 - range for param1
 * @param {string} param2 - second parameter name
 * @param {{min: number, max: number}} range2 - range for param2
 * @param {number} resolution - grid resolution per axis
 * @returns {{ grid: number[][], policies: string[], param1Values: number[], param2Values: number[], flipPoints: Array }}
 */
export function decisionFlipFrontier(modelFn, baseParams, param1, range1, param2, range2, resolution = 20) {
  const param1Values = [];
  const param2Values = [];

  for (let i = 0; i <= resolution; i++) {
    param1Values.push(range1.min + (range1.max - range1.min) * i / resolution);
    param2Values.push(range2.min + (range2.max - range2.min) * i / resolution);
  }

  const grid = [];
  const policySet = new Set();
  const flipPoints = [];

  for (let i = 0; i <= resolution; i++) {
    const row = [];
    for (let j = 0; j <= resolution; j++) {
      const params = {
        ...baseParams,
        [param1]: param1Values[i],
        [param2]: param2Values[j],
      };
      const result = modelFn(params);
      const policyId = result.recommendation?.id ?? 'unknown';
      row.push(policyId);
      policySet.add(policyId);
    }
    grid.push(row);
  }

  // Find flip points: cells where neighbor has different policy
  for (let i = 0; i <= resolution; i++) {
    for (let j = 0; j <= resolution; j++) {
      const current = grid[i][j];
      // Check right neighbor
      if (j < resolution && grid[i][j + 1] !== current) {
        flipPoints.push({
          param1Value: param1Values[i],
          param2Value: (param2Values[j] + param2Values[j + 1]) / 2,
          fromPolicy: current,
          toPolicy: grid[i][j + 1],
          direction: param2,
        });
      }
      // Check bottom neighbor
      if (i < resolution && grid[i + 1][j] !== current) {
        flipPoints.push({
          param1Value: (param1Values[i] + param1Values[i + 1]) / 2,
          param2Value: param2Values[j],
          fromPolicy: current,
          toPolicy: grid[i + 1][j],
          direction: param1,
        });
      }
    }
  }

  return {
    grid,
    policies: Array.from(policySet),
    param1Values,
    param2Values,
    flipPoints,
    param1,
    param2,
  };
}

/**
 * Find the exact decision-flip threshold for a single parameter.
 * Binary search for the critical value where recommendation changes.
 *
 * @param {Function} modelFn - function(params) => result
 * @param {object} baseParams - baseline parameters
 * @param {string} param - parameter to sweep
 * @param {number} low - low bound
 * @param {number} high - high bound
 * @param {number} tol - convergence tolerance
 * @returns {{ threshold: number, lowPolicy: string, highPolicy: string }}
 */
export function findFlipThreshold(modelFn, baseParams, param, low, high, tol = 1e-6) {
  const lowResult = modelFn({ ...baseParams, [param]: low });
  const highResult = modelFn({ ...baseParams, [param]: high });
  const lowPolicy = lowResult.recommendation?.id ?? 'unknown';
  const highPolicy = highResult.recommendation?.id ?? 'unknown';

  if (lowPolicy === highPolicy) {
    return { threshold: null, lowPolicy, highPolicy, noFlip: true };
  }

  // Binary search for flip point
  let lo = low;
  let hi = high;
  while (hi - lo > tol) {
    const mid = (lo + hi) / 2;
    const midResult = modelFn({ ...baseParams, [param]: mid });
    const midPolicy = midResult.recommendation?.id ?? 'unknown';
    if (midPolicy === lowPolicy) {
      lo = mid;
    } else {
      hi = mid;
    }
  }

  return {
    threshold: (lo + hi) / 2,
    lowPolicy,
    highPolicy,
    noFlip: false,
  };
}

// ============================================================================
// MONTE CARLO WITH SEEDED PRNG
// ============================================================================

/**
 * Run Monte Carlo simulation with Latin Hypercube sampling.
 * Produces percentile bands and recommendation flip probability.
 *
 * @param {Function} modelFn - function(params) => result
 * @param {object} baseParams - baseline parameters
 * @param {object} paramDistributions - { param: { type: 'uniform'|'normal', low, high, mean, stdDev } }
 * @param {string} metricKey - metric to track for percentiles
 * @param {number} nSamples - number of Monte Carlo samples
 * @param {number} seed - PRNG seed
 * @returns {{ percentiles: object, flipProbability: number, policyCounts: object, samples: Array }}
 */
export function monteCarloAnalysis(modelFn, baseParams, paramDistributions, metricKey, nSamples = 500, seed = 12345) {
  const paramNames = Object.keys(paramDistributions);
  const k = paramNames.length;

  // Generate Latin Hypercube samples
  const lhsSamples = latinHypercube(nSamples, k, seed);

  const metricValues = [];
  const policyCounts = {};
  const baselineResult = modelFn(baseParams);
  const baselinePolicy = baselineResult.recommendation?.id ?? 'unknown';
  let flipCount = 0;

  const samples = [];

  for (let i = 0; i < nSamples; i++) {
    const params = { ...baseParams };
    const sampleParams = {};

    for (let j = 0; j < k; j++) {
      const name = paramNames[j];
      const dist = paramDistributions[name];
      const u = lhsSamples[i][j];

      let value;
      if (dist.type === 'normal') {
        // Convert uniform to normal via inverse CDF approximation
        // Using Box-Muller with the LHS uniform value
        const rng = mulberry32(seed + i * 1000 + j);
        value = seededNormal(rng, dist.mean, dist.stdDev);
      } else {
        // Uniform distribution
        value = dist.low + (dist.high - dist.low) * u;
      }

      params[name] = value;
      sampleParams[name] = value;
    }

    const result = modelFn(params);
    const metricValue = extractMetric(result, metricKey);
    const policyId = result.recommendation?.id ?? 'unknown';

    metricValues.push(metricValue);
    policyCounts[policyId] = (policyCounts[policyId] ?? 0) + 1;

    if (policyId !== baselinePolicy) flipCount++;

    samples.push({
      params: sampleParams,
      metricValue,
      policyId,
    });
  }

  // Compute percentiles
  metricValues.sort((a, b) => a - b);
  const p5 = percentile(metricValues, 5);
  const p50 = percentile(metricValues, 50);
  const p95 = percentile(metricValues, 95);

  return {
    percentiles: { p5, p50, p95 },
    flipProbability: flipCount / nSamples,
    policyCounts,
    baselinePolicy,
    nSamples,
    seed,
    samples: samples.slice(0, 100), // keep first 100 for inspection
  };
}

/**
 * Compute percentile from sorted array.
 */
function percentile(sortedArr, p) {
  const idx = (p / 100) * (sortedArr.length - 1);
  const lower = Math.floor(idx);
  const upper = Math.ceil(idx);
  if (lower === upper) return sortedArr[lower];
  const frac = idx - lower;
  return sortedArr[lower] * (1 - frac) + sortedArr[upper] * frac;
}

// ============================================================================
// ANALYTICAL VALIDATION SUITE
// ============================================================================

/**
 * Validate RK4 against exact exponential decay: dy/dt = -ky, y(0) = y0
 * Exact: y(t) = y0 * exp(-k*t)
 */
export function validateExponentialDecay() {
  const k = 1.5;
  const y0 = [10.0];
  const t0 = 0;
  const t1 = 5.0;

  const f = (t, y) => [-k * y[0]];
  const exact = (t) => [y0[0] * Math.exp(-k * t)];

  const convResult = estimateConvergenceOrder(f, y0, t0, t1, exact);

  // Also compute L-infinity error at finest grid
  const numerical = integrateRK4(f, y0, t0, t1, 0.001);
  const yFinal = numerical.y[numerical.y.length - 1];
  const yExact = exact(t1);
  const linfError = Math.abs(yFinal[0] - yExact[0]);

  return {
    test: 'exponential-decay',
    convergenceOrder: convResult.order,
    expectedOrder: 4.0,
    orderError: Math.abs(convResult.order - 4.0),
    linfinityError: linfError,
    errors: convResult.errors,
    hValues: convResult.hValues,
    passed: convResult.order > 3.8 && convResult.order < 4.2 && linfError < 1e-8,
  };
}

/**
 * Validate RK4 against logistic growth: dy/dt = r*y*(1 - y/K)
 * Exact: y(t) = K / (1 + ((K - y0)/y0) * exp(-r*t))
 */
export function validateLogisticGrowth() {
  const r = 0.8;
  const K = 100.0;
  const y0 = [10.0];
  const t0 = 0;
  const t1 = 10.0;

  const f = (t, y) => [r * y[0] * (1 - y[0] / K)];
  const exact = (t) => {
    const A = (K - y0[0]) / y0[0];
    return [K / (1 + A * Math.exp(-r * t))];
  };

  const convResult = estimateConvergenceOrder(f, y0, t0, t1, exact);

  const numerical = integrateRK4(f, y0, t0, t1, 0.001);
  const yFinal = numerical.y[numerical.y.length - 1];
  const yExact = exact(t1);
  const linfError = Math.abs(yFinal[0] - yExact[0]);

  return {
    test: 'logistic-growth',
    convergenceOrder: convResult.order,
    expectedOrder: 4.0,
    orderError: Math.abs(convResult.order - 4.0),
    linfinityError: linfError,
    errors: convResult.errors,
    hValues: convResult.hValues,
    passed: convResult.order > 3.8 && convResult.order < 4.2 && linfError < 1e-6,
  };
}

/**
 * Validate harmonic oscillator: y'' = -omega^2 * y
 * As system: dy1/dt = y2, dy2/dt = -omega^2 * y1
 * Exact: y1(t) = y1(0)*cos(omega*t) + (y2(0)/omega)*sin(omega*t)
 */
export function validateHarmonicOscillator() {
  const omega = 2.0;
  const y0 = [1.0, 0.0]; // [position, velocity]
  const t0 = 0;
  const t1 = 10.0;

  const f = (t, y) => [y[1], -omega * omega * y[0]];
  const exact = (t) => [
    y0[0] * Math.cos(omega * t) + (y0[1] / omega) * Math.sin(omega * t),
    -y0[0] * omega * Math.sin(omega * t) + y0[1] * Math.cos(omega * t),
  ];

  const convResult = estimateConvergenceOrder(f, y0, t0, t1, exact);

  const numerical = integrateRK4(f, y0, t0, t1, 0.001);
  const yFinal = numerical.y[numerical.y.length - 1];
  const yExact = exact(t1);
  const linfError = Math.max(
    Math.abs(yFinal[0] - yExact[0]),
    Math.abs(yFinal[1] - yExact[1])
  );

  // Energy conservation check
  let maxEnergyDrift = 0;
  const E0 = 0.5 * y0[1] * y0[1] + 0.5 * omega * omega * y0[0] * y0[0];
  for (const state of numerical.y) {
    const E = 0.5 * state[1] * state[1] + 0.5 * omega * omega * state[0] * state[0];
    const drift = Math.abs(E - E0);
    if (drift > maxEnergyDrift) maxEnergyDrift = drift;
  }

  return {
    test: 'harmonic-oscillator',
    convergenceOrder: convResult.order,
    expectedOrder: 4.0,
    orderError: Math.abs(convResult.order - 4.0),
    linfinityError: linfError,
    energyDrift: maxEnergyDrift,
    errors: convResult.errors,
    hValues: convResult.hValues,
    passed: convResult.order > 3.8 && convResult.order < 4.2 && linfError < 1e-6,
  };
}

/**
 * Validate Erlang-C against known values and identities.
 */
export function validateErlangC() {
  const results = [];

  // Test 1: M/M/1 special case (c=1)
  // Erlang-C for c=1: P(wait) = rho
  const lambda1 = 3.0;
  const mu1 = 5.0;
  const rho1 = lambda1 / mu1;
  const ec1 = erlangC(lambda1, mu1, 1);
  results.push({
    test: 'erlang-c-mm1',
    computed: ec1,
    expected: rho1,
    error: Math.abs(ec1 - rho1),
    passed: Math.abs(ec1 - rho1) < 1e-10,
  });

  // Test 2: Known value: lambda=4, mu=2, c=3
  // rho = 4/6 = 2/3, a = 2
  // Erlang-C should give a specific value
  const lambda2 = 4.0;
  const mu2 = 2.0;
  const c2 = 3;
  const ec2 = erlangC(lambda2, mu2, c2);
  // Manual computation:
  // a = 2, rho = 2/3
  // sum_{k=0}^{2} 2^k/k! = 1 + 2 + 2 = 5
  // lastTerm = (2^3/6) / (1 - 2/3) = (8/6) / (1/3) = 4
  // P(wait) = 4 / (5 + 4) = 4/9
  const expected2 = 4 / 9;
  results.push({
    test: 'erlang-c-known-value',
    computed: ec2,
    expected: expected2,
    error: Math.abs(ec2 - expected2),
    passed: Math.abs(ec2 - expected2) < 1e-10,
  });

  // Test 3: Stability boundary: rho -> 1, Erlang-C -> 1
  const lambda3 = 9.9;
  const mu3 = 2.0;
  const c3 = 5;
  const ec3 = erlangC(lambda3, mu3, c3);
  results.push({
    test: 'erlang-c-near-instability',
    computed: ec3,
    expected: 1.0,
    error: Math.abs(ec3 - 1.0),
    passed: ec3 > 0.9 && ec3 <= 1.0,
  });

  // Test 4: rho >= 1 returns 1.0
  const ec4 = erlangC(15.0, 2.0, 5);
  results.push({
    test: 'erlang-c-unstable',
    computed: ec4,
    expected: 1.0,
    error: Math.abs(ec4 - 1.0),
    passed: ec4 === 1.0,
  });

  // Test 5: Wq via Little's Law consistency
  const lambda5 = 6.0;
  const mu5 = 2.0;
  const c5 = 4;
  const wq5 = erlangWq(lambda5, mu5, c5);
  const ec5 = erlangC(lambda5, mu5, c5);
  const rho5 = lambda5 / (c5 * mu5);
  // Wq = (P(wait) * rho) / (lambda * (1 - rho))
  const expectedWq5 = (ec5 * rho5) / (lambda5 * (1 - rho5));
  results.push({
    test: 'erlang-wq-littles-law',
    computed: wq5,
    expected: expectedWq5,
    error: Math.abs(wq5 - expectedWq5),
    passed: Math.abs(wq5 - expectedWq5) < 1e-10,
  });

  return {
    test: 'erlang-c-suite',
    results,
    allPassed: results.every(r => r.passed),
  };
}

/**
 * Validate reservoir analytical equilibrium against numerical steady-state.
 * Tests the ACTUAL simulated ODE: |S_rk4(T) - S_analytical| < 1e-4.
 */
export function validateReservoirEquilibrium() {
  // Use constant inflow (no seasonal variation) for clean analytical comparison
  const params = { ...RESERVOIR_DEFAULTS, seasonalAmplitude: 0, _skipPolicies: true };
  const analyticalSteadyState = reservoirAnalyticalEquilibrium(params);

  // Run numerical simulation to steady state (long time) using the
  // same clamped integrator as runReservoirSimulation
  const longParams = { ...params, simDays: 5000, dt: 0.5 };
  const simResult = runReservoirSimulation(longParams);
  const numericalSteadyState = simResult.metrics.finalStorage;

  const error = Math.abs(numericalSteadyState - analyticalSteadyState);

  // Also compute critical thresholds
  const thresholds = reservoirCriticalThresholds(params);

  return {
    test: 'reservoir-equilibrium',
    analytical: analyticalSteadyState,
    numerical: numericalSteadyState,
    error,
    relativeError: analyticalSteadyState > 0 ? error / analyticalSteadyState : 0,
    depletionWithdrawal: thresholds.depletionWithdrawal,
    rationingWithdrawal: thresholds.rationingWithdrawal,
    passed: error < 1e-4,
  };
}

/**
 * Validate bike-share conservation invariant.
 */
export function validateBikeShareConservation() {
  const result = runBikeShareSimulation();
  const residual = checkBikeShareConservation(result.trajectory, result.params);

  return {
    test: 'bike-share-conservation',
    maxResidual: residual,
    passed: residual < 1e-10,
  };
}

/**
 * Validate reservoir mass balance with Simpson's rule (O(h^4)).
 * Residual must match RK4 precision (< 1e-4).
 */
export function validateReservoirMassBalance() {
  const result = runReservoirSimulation();
  const residual = checkReservoirMassBalance(result.trajectory, result.params);

  return {
    test: 'reservoir-mass-balance',
    maxResidual: residual,
    passed: residual < 1e-4,
  };
}

/**
 * Validate adaptive step-halving Richardson error estimation.
 */
export function validateAdaptiveStepping() {
  const k = 2.0;
  const y0 = [1.0];
  const t0 = 0;
  const t1 = 2.0;

  const f = (t, y) => [-k * y[0]];
  const exact = (t) => [y0[0] * Math.exp(-k * t)];

  // Fixed step for comparison
  const fixed = integrateRK4(f, y0, t0, t1, 0.1);
  const fixedFinal = fixed.y[fixed.y.length - 1][0];
  const exactFinal = exact(t1)[0];
  const fixedError = Math.abs(fixedFinal - exactFinal);

  // Adaptive step
  const adaptive = integrateAdaptive(f, y0, t0, t1, { h0: 0.1, tol: 1e-10 });
  const adaptiveFinal = adaptive.y[adaptive.y.length - 1][0];
  const adaptiveError = Math.abs(adaptiveFinal - exactFinal);

  return {
    test: 'adaptive-stepping',
    fixedError,
    adaptiveError,
    adaptiveSteps: adaptive.t.length,
    fixedSteps: fixed.t.length,
    errorReduction: fixedError / adaptiveError,
    passed: adaptiveError < fixedError && adaptiveError < 1e-8,
  };
}

/**
 * Run the full validation suite.
 */
export function runFullValidationSuite() {
  const results = [
    validateExponentialDecay(),
    validateLogisticGrowth(),
    validateHarmonicOscillator(),
    validateErlangC(),
    validateReservoirEquilibrium(),
    validateBikeShareConservation(),
    validateReservoirMassBalance(),
    validateAdaptiveStepping(),
  ];

  const allPassed = results.every(r => r.passed ?? r.allPassed ?? false);

  return {
    results,
    allPassed,
    summary: {
      totalTests: results.length,
      passed: results.filter(r => r.passed ?? r.allPassed ?? false).length,
      failed: results.filter(r => !(r.passed ?? r.allPassed ?? false)).length,
    },
  };
}
