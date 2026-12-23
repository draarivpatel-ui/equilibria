import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  mulberry32,
  seededUniform,
  seededNormal,
  latinHypercube,
  tornadoSensitivity,
  decisionFlipFrontier,
  findFlipThreshold,
  monteCarloAnalysis,
  validateExponentialDecay,
  validateLogisticGrowth,
  validateHarmonicOscillator,
  validateErlangC,
  validateReservoirEquilibrium,
  validateBikeShareConservation,
  validateReservoirMassBalance,
  validateAdaptiveStepping,
  runFullValidationSuite,
} from '../src/engine/sensitivity.js';
import {
  runBikeShareSimulation,
  runERSimulation,
  runReservoirSimulation,
  BIKE_SHARE_DEFAULTS,
  ER_DEFAULTS,
  RESERVOIR_DEFAULTS,
} from '../src/engine/models.js';

// ============================================================================
// MULBERRY32 PRNG TESTS
// ============================================================================

describe('mulberry32', () => {
  test('same seed produces same sequence', () => {
    const rng1 = mulberry32(42);
    const rng2 = mulberry32(42);
    for (let i = 0; i < 100; i++) {
      assert.equal(rng1(), rng2());
    }
  });

  test('different seeds produce different sequences', () => {
    const rng1 = mulberry32(42);
    const rng2 = mulberry32(43);
    const seq1 = Array.from({ length: 10 }, () => rng1());
    const seq2 = Array.from({ length: 10 }, () => rng2());
    assert.notDeepEqual(seq1, seq2);
  });

  test('values are in [0, 1)', () => {
    const rng = mulberry32(12345);
    for (let i = 0; i < 1000; i++) {
      const v = rng();
      assert.ok(v >= 0 && v < 1, `Value ${v} out of range`);
    }
  });

  test('sequence is deterministic across calls', () => {
    const rng = mulberry32(999);
    const first = rng();
    const rng2 = mulberry32(999);
    assert.equal(rng2(), first);
  });

  test('seed 0 works', () => {
    const rng = mulberry32(0);
    const v = rng();
    assert.ok(v >= 0 && v < 1);
  });

  test('large seed works', () => {
    const rng = mulberry32(2147483647);
    const v = rng();
    assert.ok(v >= 0 && v < 1);
  });

  test('distribution is roughly uniform', () => {
    const rng = mulberry32(42);
    const buckets = new Array(10).fill(0);
    const N = 10000;
    for (let i = 0; i < N; i++) {
      const v = rng();
      const bucket = Math.min(9, Math.floor(v * 10));
      buckets[bucket]++;
    }
    // Each bucket should have roughly N/10 = 1000 samples
    for (const count of buckets) {
      assert.ok(count > 800 && count < 1200, `Bucket count ${count} outside expected range`);
    }
  });
});

describe('seededUniform', () => {
  test('values are in [low, high)', () => {
    const rng = mulberry32(42);
    for (let i = 0; i < 100; i++) {
      const v = seededUniform(rng, 5, 10);
      assert.ok(v >= 5 && v < 10);
    }
  });

  test('same seed gives same values', () => {
    const rng1 = mulberry32(123);
    const rng2 = mulberry32(123);
    for (let i = 0; i < 10; i++) {
      assert.equal(seededUniform(rng1, 0, 1), seededUniform(rng2, 0, 1));
    }
  });

  test('negative ranges work', () => {
    const rng = mulberry32(42);
    const v = seededUniform(rng, -10, -5);
    assert.ok(v >= -10 && v < -5);
  });
});

describe('seededNormal', () => {
  test('values are finite', () => {
    const rng = mulberry32(42);
    for (let i = 0; i < 100; i++) {
      const v = seededNormal(rng, 0, 1);
      assert.ok(isFinite(v));
    }
  });

  test('same seed gives same values', () => {
    const rng1 = mulberry32(123);
    const rng2 = mulberry32(123);
    for (let i = 0; i < 10; i++) {
      assert.equal(seededNormal(rng1, 0, 1), seededNormal(rng2, 0, 1));
    }
  });

  test('mean and stdDev shift distribution', () => {
    const rng = mulberry32(42);
    const samples = Array.from({ length: 1000 }, () => seededNormal(rng, 100, 15));
    const mean = samples.reduce((a, b) => a + b, 0) / samples.length;
    assert.ok(Math.abs(mean - 100) < 5, `Mean ${mean} too far from 100`);
  });
});

// ============================================================================
// LATIN HYPERCUBE TESTS
// ============================================================================

describe('latinHypercube', () => {
  test('returns correct dimensions', () => {
    const samples = latinHypercube(100, 3, 42);
    assert.equal(samples.length, 100);
    assert.equal(samples[0].length, 3);
  });

  test('all values in [0, 1)', () => {
    const samples = latinHypercube(50, 4, 123);
    for (const row of samples) {
      for (const v of row) {
        assert.ok(v >= 0 && v < 1);
      }
    }
  });

  test('same seed produces same samples', () => {
    const s1 = latinHypercube(20, 2, 42);
    const s2 = latinHypercube(20, 2, 42);
    assert.deepEqual(s1, s2);
  });

  test('different seeds produce different samples', () => {
    const s1 = latinHypercube(20, 2, 42);
    const s2 = latinHypercube(20, 2, 43);
    assert.notDeepEqual(s1, s2);
  });

  test('each stratum is sampled exactly once per dimension', () => {
    const n = 10;
    const samples = latinHypercube(n, 2, 42);
    // For each dimension, check that each stratum [i/n, (i+1)/n) has exactly one sample
    for (let dim = 0; dim < 2; dim++) {
      const strata = new Array(n).fill(0);
      for (const row of samples) {
        const stratum = Math.floor(row[dim] * n);
        strata[stratum]++;
      }
      for (let i = 0; i < n; i++) {
        assert.equal(strata[i], 1, `Stratum ${i} in dim ${dim} has ${strata[i]} samples`);
      }
    }
  });

  test('single sample works', () => {
    const samples = latinHypercube(1, 3, 42);
    assert.equal(samples.length, 1);
    assert.equal(samples[0].length, 3);
  });
});

// ============================================================================
// TORNADO SENSITIVITY TESTS
// ============================================================================

describe('tornadoSensitivity', () => {
  const modelFn = (params) => runBikeShareSimulation(params);
  const baseParams = { ...BIKE_SHARE_DEFAULTS };
  const paramRanges = {
    returnRate: { low: 0.5, high: 1.0 },
    baseArrivalRate: { low: 1.5, high: 4.0 },
    lostTripCost: { low: 4.0, high: 15.0 },
  };

  test('returns rankings and baseline', () => {
    const result = tornadoSensitivity(modelFn, baseParams, paramRanges, 'metrics.netSocialValue');
    assert.ok(result.rankings);
    assert.ok(typeof result.baseline === 'number');
  });

  test('rankings have correct length', () => {
    const result = tornadoSensitivity(modelFn, baseParams, paramRanges, 'metrics.netSocialValue');
    assert.equal(result.rankings.length, 3);
  });

  test('rankings are sorted by swing descending', () => {
    const result = tornadoSensitivity(modelFn, baseParams, paramRanges, 'metrics.netSocialValue');
    for (let i = 0; i < result.rankings.length - 1; i++) {
      assert.ok(result.rankings[i].swing >= result.rankings[i + 1].swing);
    }
  });

  test('each ranking has required fields', () => {
    const result = tornadoSensitivity(modelFn, baseParams, paramRanges, 'metrics.netSocialValue');
    for (const r of result.rankings) {
      assert.ok(r.parameter);
      assert.ok(typeof r.lowValue === 'number');
      assert.ok(typeof r.highValue === 'number');
      assert.ok(typeof r.lowResult === 'number');
      assert.ok(typeof r.highResult === 'number');
      assert.ok(typeof r.lowDelta === 'number');
      assert.ok(typeof r.highDelta === 'number');
      assert.ok(typeof r.swing === 'number');
      assert.ok(typeof r.baselineValue === 'number');
    }
  });

  test('swing equals |highResult - lowResult|', () => {
    const result = tornadoSensitivity(modelFn, baseParams, paramRanges, 'metrics.netSocialValue');
    for (const r of result.rankings) {
      const expectedSwing = Math.abs(r.highResult - r.lowResult);
      assert.ok(Math.abs(r.swing - expectedSwing) < 1e-10);
    }
  });

  test('baseline matches model at base params', () => {
    const result = tornadoSensitivity(modelFn, baseParams, paramRanges, 'metrics.netSocialValue');
    const direct = modelFn(baseParams);
    assert.ok(Math.abs(result.baseline - direct.metrics.netSocialValue) < 1e-10);
  });

  test('works with ER model', () => {
    const result = tornadoSensitivity(
      runERSimulation,
      { ...ER_DEFAULTS },
      { surgeMultiplier: { low: 1.2, high: 2.5 }, numServers: { low: 3, high: 6 } },
      'metrics.waitCostPerDay'
    );
    assert.equal(result.rankings.length, 2);
  });

  test('works with reservoir model', () => {
    const result = tornadoSensitivity(
      runReservoirSimulation,
      { ...RESERVOIR_DEFAULTS },
      { baseWithdrawal: { low: 20, high: 60 }, baseInflow: { low: 30, high: 70 } },
      'metrics.netValue'
    );
    assert.equal(result.rankings.length, 2);
  });
});

// ============================================================================
// DECISION FLIP FRONTIER TESTS
// ============================================================================

describe('decisionFlipFrontier', () => {
  const modelFn = (params) => runBikeShareSimulation(params);
  const baseParams = { ...BIKE_SHARE_DEFAULTS };

  test('returns correct structure', () => {
    const result = decisionFlipFrontier(
      modelFn, baseParams,
      'returnRate', { min: 0.5, max: 1.0 },
      'rebalancingCostPerBike', { min: 1.0, max: 10.0 },
      5
    );
    assert.ok(result.grid);
    assert.ok(result.policies);
    assert.ok(result.param1Values);
    assert.ok(result.param2Values);
    assert.ok(result.flipPoints);
  });

  test('grid dimensions match resolution', () => {
    const res = 5;
    const result = decisionFlipFrontier(
      modelFn, baseParams,
      'returnRate', { min: 0.5, max: 1.0 },
      'rebalancingCostPerBike', { min: 1.0, max: 10.0 },
      res
    );
    assert.equal(result.grid.length, res + 1);
    assert.equal(result.grid[0].length, res + 1);
  });

  test('param values span the range', () => {
    const result = decisionFlipFrontier(
      modelFn, baseParams,
      'returnRate', { min: 0.5, max: 1.0 },
      'rebalancingCostPerBike', { min: 1.0, max: 10.0 },
      10
    );
    assert.equal(result.param1Values[0], 0.5);
    assert.equal(result.param1Values[result.param1Values.length - 1], 1.0);
    assert.equal(result.param2Values[0], 1.0);
    assert.equal(result.param2Values[result.param2Values.length - 1], 10.0);
  });

  test('all grid cells contain valid policy ids', () => {
    const result = decisionFlipFrontier(
      modelFn, baseParams,
      'returnRate', { min: 0.5, max: 1.0 },
      'rebalancingCostPerBike', { min: 1.0, max: 10.0 },
      5
    );
    const validIds = ['status-quo', 'targeted-rebalancing', 'full-fleet-expansion'];
    for (const row of result.grid) {
      for (const cell of row) {
        assert.ok(validIds.includes(cell), `Invalid policy: ${cell}`);
      }
    }
  });

  test('policies array contains unique policies from grid', () => {
    const result = decisionFlipFrontier(
      modelFn, baseParams,
      'returnRate', { min: 0.5, max: 1.0 },
      'rebalancingCostPerBike', { min: 1.0, max: 10.0 },
      5
    );
    const gridPolicies = new Set(result.grid.flat());
    for (const p of result.policies) {
      assert.ok(gridPolicies.has(p));
    }
  });

  test('param1 and param2 names are recorded', () => {
    const result = decisionFlipFrontier(
      modelFn, baseParams,
      'returnRate', { min: 0.5, max: 1.0 },
      'rebalancingCostPerBike', { min: 1.0, max: 10.0 },
      5
    );
    assert.equal(result.param1, 'returnRate');
    assert.equal(result.param2, 'rebalancingCostPerBike');
  });
});

// ============================================================================
// FIND FLIP THRESHOLD TESTS
// ============================================================================

describe('findFlipThreshold', () => {
  const modelFn = (params) => runBikeShareSimulation(params);
  const baseParams = { ...BIKE_SHARE_DEFAULTS };

  test('returns object with required fields', () => {
    const result = findFlipThreshold(modelFn, baseParams, 'returnRate', 0.3, 1.0);
    assert.ok('threshold' in result);
    assert.ok('lowPolicy' in result);
    assert.ok('highPolicy' in result);
    assert.ok('noFlip' in result);
  });

  test('detects no flip when policy is stable', () => {
    // Very narrow range where policy likely doesn't change
    const result = findFlipThreshold(modelFn, baseParams, 'returnRate', 0.83, 0.84);
    // Either noFlip or a threshold very close to the range
    assert.ok(result.noFlip || (result.threshold >= 0.83 && result.threshold <= 0.84));
  });

  test('threshold is within search range when flip detected', () => {
    const result = findFlipThreshold(modelFn, baseParams, 'returnRate', 0.3, 1.0);
    if (!result.noFlip) {
      assert.ok(result.threshold >= 0.3 && result.threshold <= 1.0);
    }
  });

  test('lowPolicy and highPolicy are different when flip detected', () => {
    const result = findFlipThreshold(modelFn, baseParams, 'returnRate', 0.3, 1.0);
    if (!result.noFlip) {
      assert.notEqual(result.lowPolicy, result.highPolicy);
    }
  });

  test('binary search converges', () => {
    const result = findFlipThreshold(modelFn, baseParams, 'returnRate', 0.3, 1.0, 1e-8);
    if (!result.noFlip) {
      // Verify by checking policies just above and below threshold
      const eps = 1e-5;
      const below = modelFn({ ...baseParams, returnRate: result.threshold - eps });
      const above = modelFn({ ...baseParams, returnRate: result.threshold + eps });
      // Policies should differ (or be very close to flipping)
      assert.ok(below.recommendation.id !== above.recommendation.id ||
                Math.abs(result.threshold - 0.3) < 0.01 ||
                Math.abs(result.threshold - 1.0) < 0.01);
    }
  });
});

// ============================================================================
// MONTE CARLO TESTS
// ============================================================================

describe('monteCarloAnalysis', () => {
  const modelFn = (params) => runBikeShareSimulation(params);
  const baseParams = { ...BIKE_SHARE_DEFAULTS };
  const distributions = {
    returnRate: { type: 'uniform', low: 0.6, high: 1.0 },
    baseArrivalRate: { type: 'uniform', low: 2.0, high: 3.5 },
  };

  test('returns correct structure', () => {
    const result = monteCarloAnalysis(modelFn, baseParams, distributions, 'metrics.netSocialValue', 100, 42);
    assert.ok(result.percentiles);
    assert.ok(typeof result.flipProbability === 'number');
    assert.ok(result.policyCounts);
    assert.ok(result.baselinePolicy);
    assert.equal(result.nSamples, 100);
    assert.equal(result.seed, 42);
  });

  test('percentiles have p5, p50, p95', () => {
    const result = monteCarloAnalysis(modelFn, baseParams, distributions, 'metrics.netSocialValue', 100, 42);
    assert.ok(typeof result.percentiles.p5 === 'number');
    assert.ok(typeof result.percentiles.p50 === 'number');
    assert.ok(typeof result.percentiles.p95 === 'number');
  });

  test('p5 <= p50 <= p95', () => {
    const result = monteCarloAnalysis(modelFn, baseParams, distributions, 'metrics.netSocialValue', 100, 42);
    assert.ok(result.percentiles.p5 <= result.percentiles.p50);
    assert.ok(result.percentiles.p50 <= result.percentiles.p95);
  });

  test('flipProbability is in [0, 1]', () => {
    const result = monteCarloAnalysis(modelFn, baseParams, distributions, 'metrics.netSocialValue', 100, 42);
    assert.ok(result.flipProbability >= 0 && result.flipProbability <= 1);
  });

  test('policyCounts sum to nSamples', () => {
    const result = monteCarloAnalysis(modelFn, baseParams, distributions, 'metrics.netSocialValue', 100, 42);
    const total = Object.values(result.policyCounts).reduce((a, b) => a + b, 0);
    assert.equal(total, 100);
  });

  test('same seed produces identical results', () => {
    const r1 = monteCarloAnalysis(modelFn, baseParams, distributions, 'metrics.netSocialValue', 50, 42);
    const r2 = monteCarloAnalysis(modelFn, baseParams, distributions, 'metrics.netSocialValue', 50, 42);
    assert.deepEqual(r1.percentiles, r2.percentiles);
    assert.equal(r1.flipProbability, r2.flipProbability);
    assert.deepEqual(r1.policyCounts, r2.policyCounts);
  });

  test('different seeds produce different results', () => {
    const r1 = monteCarloAnalysis(modelFn, baseParams, distributions, 'metrics.netSocialValue', 50, 42);
    const r2 = monteCarloAnalysis(modelFn, baseParams, distributions, 'metrics.netSocialValue', 50, 43);
    // Results should differ (with high probability)
    const same = JSON.stringify(r1.percentiles) === JSON.stringify(r2.percentiles) &&
                 r1.flipProbability === r2.flipProbability;
    assert.ok(!same, 'Different seeds should produce different results');
  });

  test('samples array is capped at 100', () => {
    const result = monteCarloAnalysis(modelFn, baseParams, distributions, 'metrics.netSocialValue', 500, 42);
    assert.ok(result.samples.length <= 100);
  });

  test('each sample has params, metricValue, policyId', () => {
    const result = monteCarloAnalysis(modelFn, baseParams, distributions, 'metrics.netSocialValue', 10, 42);
    for (const s of result.samples) {
      assert.ok(s.params);
      assert.ok(typeof s.metricValue === 'number');
      assert.ok(s.policyId);
    }
  });

  test('zero flip probability when distribution is narrow', () => {
    const narrowDist = {
      returnRate: { type: 'uniform', low: 0.849, high: 0.851 },
    };
    const result = monteCarloAnalysis(modelFn, baseParams, narrowDist, 'metrics.netSocialValue', 50, 42);
    // Very narrow distribution around default should give same policy
    assert.ok(result.flipProbability < 0.5);
  });
});

// ============================================================================
// VALIDATION SUITE TESTS
// ============================================================================

describe('validateExponentialDecay', () => {
  test('convergence order is approximately 4', () => {
    const result = validateExponentialDecay();
    assert.ok(result.convergenceOrder > 3.8 && result.convergenceOrder < 4.2,
      `Order: ${result.convergenceOrder}`);
  });

  test('L-infinity error is small', () => {
    const result = validateExponentialDecay();
    assert.ok(result.linfinityError < 1e-8, `Error: ${result.linfinityError}`);
  });

  test('test passes', () => {
    const result = validateExponentialDecay();
    assert.ok(result.passed);
  });

  test('returns required fields', () => {
    const result = validateExponentialDecay();
    assert.equal(result.test, 'exponential-decay');
    assert.ok(Array.isArray(result.errors));
    assert.ok(Array.isArray(result.hValues));
    assert.equal(result.expectedOrder, 4.0);
  });
});

describe('validateLogisticGrowth', () => {
  test('convergence order is approximately 4', () => {
    const result = validateLogisticGrowth();
    assert.ok(result.convergenceOrder > 3.8 && result.convergenceOrder < 4.2,
      `Order: ${result.convergenceOrder}`);
  });

  test('test passes', () => {
    const result = validateLogisticGrowth();
    assert.ok(result.passed);
  });
});

describe('validateHarmonicOscillator', () => {
  test('convergence order is approximately 4', () => {
    const result = validateHarmonicOscillator();
    assert.ok(result.convergenceOrder > 3.8 && result.convergenceOrder < 4.2,
      `Order: ${result.convergenceOrder}`);
  });

  test('energy drift is small', () => {
    const result = validateHarmonicOscillator();
    assert.ok(result.energyDrift < 1e-6, `Energy drift: ${result.energyDrift}`);
  });

  test('test passes', () => {
    const result = validateHarmonicOscillator();
    assert.ok(result.passed);
  });
});

describe('validateErlangC', () => {
  test('all sub-tests pass', () => {
    const result = validateErlangC();
    assert.ok(result.allPassed);
  });

  test('returns results array', () => {
    const result = validateErlangC();
    assert.ok(Array.isArray(result.results));
    assert.ok(result.results.length >= 5);
  });

  test('each sub-test has required fields', () => {
    const result = validateErlangC();
    for (const r of result.results) {
      assert.ok(r.test);
      assert.ok(typeof r.computed === 'number');
      assert.ok(typeof r.expected === 'number');
      assert.ok(typeof r.error === 'number');
      assert.ok(typeof r.passed === 'boolean');
    }
  });

  test('M/M/1 identity holds', () => {
    const result = validateErlangC();
    const mm1 = result.results.find(r => r.test === 'erlang-c-mm1');
    assert.ok(mm1 && mm1.passed);
  });

  test('known value test passes', () => {
    const result = validateErlangC();
    const known = result.results.find(r => r.test === 'erlang-c-known-value');
    assert.ok(known && known.passed);
  });
});

describe('validateReservoirEquilibrium', () => {
  test('analytical and numerical equilibria agree', () => {
    const result = validateReservoirEquilibrium();
    assert.ok(result.error < 1.0, `Error: ${result.error}`);
  });

  test('test passes', () => {
    const result = validateReservoirEquilibrium();
    assert.ok(result.passed);
  });

  test('returns saddle-node critical withdrawal', () => {
    const result = validateReservoirEquilibrium();
    assert.ok(typeof result.saddleNodeCriticalWithdrawal === 'number');
  });
});

describe('validateBikeShareConservation', () => {
  test('conservation residual is near zero', () => {
    const result = validateBikeShareConservation();
    assert.ok(result.maxResidual < 1e-10, `Residual: ${result.maxResidual}`);
  });

  test('test passes', () => {
    const result = validateBikeShareConservation();
    assert.ok(result.passed);
  });
});

describe('validateReservoirMassBalance', () => {
  test('mass balance residual is small', () => {
    const result = validateReservoirMassBalance();
    assert.ok(result.maxResidual < 5.0, `Residual: ${result.maxResidual}`);
  });

  test('test passes', () => {
    const result = validateReservoirMassBalance();
    assert.ok(result.passed);
  });
});

describe('validateAdaptiveStepping', () => {
  test('adaptive error is smaller than fixed error', () => {
    const result = validateAdaptiveStepping();
    assert.ok(result.adaptiveError < result.fixedError);
  });

  test('adaptive error is small', () => {
    const result = validateAdaptiveStepping();
    assert.ok(result.adaptiveError < 1e-8, `Error: ${result.adaptiveError}`);
  });

  test('test passes', () => {
    const result = validateAdaptiveStepping();
    assert.ok(result.passed);
  });

  test('error reduction factor is greater than 1', () => {
    const result = validateAdaptiveStepping();
    assert.ok(result.errorReduction > 1);
  });
});

describe('runFullValidationSuite', () => {
  test('returns results and summary', () => {
    const result = runFullValidationSuite();
    assert.ok(Array.isArray(result.results));
    assert.ok(result.summary);
    assert.ok(typeof result.allPassed === 'boolean');
  });

  test('summary counts are correct', () => {
    const result = runFullValidationSuite();
    const { totalTests, passed, failed } = result.summary;
    assert.equal(totalTests, passed + failed);
    assert.equal(totalTests, result.results.length);
  });

  test('all tests pass', () => {
    const result = runFullValidationSuite();
    assert.ok(result.allPassed, 'Not all validation tests passed');
    assert.equal(result.summary.failed, 0);
  });

  test('runs at least 8 validation tests', () => {
    const result = runFullValidationSuite();
    assert.ok(result.results.length >= 8);
  });
});
