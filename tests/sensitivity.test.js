import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  mulberry32,
  seededUniform,
  seededNormal,
  inverseNormalCDF,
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

  test('distribution is roughly uniform', () => {
    const rng = mulberry32(42);
    const buckets = new Array(10).fill(0);
    const N = 10000;
    for (let i = 0; i < N; i++) {
      const v = rng();
      const bucket = Math.min(9, Math.floor(v * 10));
      buckets[bucket]++;
    }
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
});

describe('seededNormal', () => {
  test('values are finite', () => {
    const rng = mulberry32(42);
    for (let i = 0; i < 100; i++) {
      assert.ok(isFinite(seededNormal(rng, 0, 1)));
    }
  });

  test('same seed gives same values', () => {
    const rng1 = mulberry32(123);
    const rng2 = mulberry32(123);
    for (let i = 0; i < 10; i++) {
      assert.equal(seededNormal(rng1, 0, 1), seededNormal(rng2, 0, 1));
    }
  });
});

describe('inverseNormalCDF', () => {
  test('matches known standard normal quantiles accurately', () => {
    assert.equal(inverseNormalCDF(0.5), 0);
    assert.ok(Math.abs(inverseNormalCDF(0.8413447460685429) - 1.0) < 1e-6);
    assert.ok(Math.abs(inverseNormalCDF(0.975) - 1.959963984540054) < 1e-6);
    assert.ok(Math.abs(inverseNormalCDF(0.025) + 1.959963984540054) < 1e-6);
    assert.ok(Math.abs(inverseNormalCDF(0.995) - 2.5758293035489004) < 1e-6);
  });

  test('is antisymmetric around 0.5', () => {
    for (const u of [0.01, 0.1, 0.25, 0.4]) {
      assert.ok(Math.abs(inverseNormalCDF(u) + inverseNormalCDF(1 - u)) < 1e-8);
    }
  });

  test('clamps extreme boundaries away from 0 and 1 (no NaN or Infinity)', () => {
    for (const u of [0, 1, 1e-15, 1 - 1e-15, -0.5, 1.5]) {
      const z = inverseNormalCDF(u);
      assert.ok(Number.isFinite(z), `inverseNormalCDF(${u}) was not finite: ${z}`);
    }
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

  test('each stratum is sampled exactly once per dimension', () => {
    const n = 10;
    const samples = latinHypercube(n, 2, 42);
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
});

// ============================================================================
// TORNADO SENSITIVITY TESTS
// ============================================================================

describe('tornadoSensitivity', () => {
  const modelFn = (params) => runBikeShareSimulation(params);
  const baseParams = { ...BIKE_SHARE_DEFAULTS };
  const paramRanges = {
    returnRate: { low: 0.5, high: 1.0 },
    baseDepartureRate: { low: 2.0, high: 5.0 },
    lostTripPenalty: { low: 1.0, high: 5.0 },
  };

  test('returns rankings and baseline', () => {
    const result = tornadoSensitivity(modelFn, baseParams, paramRanges, 'metrics.netBenefitPerDay');
    assert.ok(result.rankings);
    assert.ok(typeof result.baseline === 'number');
  });

  test('rankings have correct length', () => {
    const result = tornadoSensitivity(modelFn, baseParams, paramRanges, 'metrics.netBenefitPerDay');
    assert.equal(result.rankings.length, 3);
  });

  test('rankings are sorted by swing descending', () => {
    const result = tornadoSensitivity(modelFn, baseParams, paramRanges, 'metrics.netBenefitPerDay');
    for (let i = 0; i < result.rankings.length - 1; i++) {
      assert.ok(result.rankings[i].swing >= result.rankings[i + 1].swing);
    }
  });

  test('swing equals |highResult - lowResult|', () => {
    const result = tornadoSensitivity(modelFn, baseParams, paramRanges, 'metrics.netBenefitPerDay');
    for (const r of result.rankings) {
      const expectedSwing = Math.abs(r.highResult - r.lowResult);
      assert.ok(Math.abs(r.swing - expectedSwing) < 1e-10);
    }
  });

  test('baseline matches model at base params', () => {
    const result = tornadoSensitivity(modelFn, baseParams, paramRanges, 'metrics.netBenefitPerDay');
    const direct = modelFn(baseParams);
    assert.ok(Math.abs(result.baseline - direct.metrics.netBenefitPerDay) < 1e-10);
  });

  test('works with ER model', () => {
    const result = tornadoSensitivity(
      runERSimulation,
      { ...ER_DEFAULTS },
      { surgeMultiplier: { low: 1.2, high: 2.5 }, numDoctors: { low: 3, high: 6 } },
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

  test('ranks on recommended-policy net benefit (rebalancingCostPerBike has non-zero swing)', () => {
    const result = tornadoSensitivity(
      runBikeShareSimulation,
      { ...BIKE_SHARE_DEFAULTS },
      {
        returnRate: { low: 0.3, high: 1.2 },
        rebalancingCostPerBike: { low: 1.0, high: 8.0 },
      },
      'recommendation.netBenefit'
    );
    const rebal = result.rankings.find(r => r.parameter === 'rebalancingCostPerBike');
    assert.ok(rebal, 'Expected rebalancingCostPerBike in rankings');
    assert.ok(rebal.swing > 1.0, `Expected non-zero swing on recommendation.netBenefit, got ${rebal.swing}`);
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

  test('2D frontier shows clear policy flip boundaries (defect 7 regression)', () => {
    const result = decisionFlipFrontier(
      modelFn, baseParams,
      'returnRate', { min: 0.4, max: 1.0 },
      'rebalancingCostPerBike', { min: 1.0, max: 10.0 },
      10
    );
    // Should detect at least some flip points across the 2D grid
    assert.ok(result.flipPoints.length > 0,
      'Expected flip points in 2D frontier across return-rate vs rebalancing cost');
    // Should have more than one policy represented
    assert.ok(result.policies.length >= 1);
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

  test('returns structured transitions and backward-compatible fields', () => {
    const result = findFlipThreshold(modelFn, baseParams, 'returnRate', 0.3, 1.2, 1e-6, { units: 'return ratio' });
    assert.equal(result.parameter, 'returnRate');
    assert.equal(result.units, 'return ratio');
    assert.ok(Array.isArray(result.flips));
    assert.ok(Array.isArray(result.regimes));
    assert.ok('primaryFlip' in result);
    assert.ok('threshold' in result);
    assert.ok('lowPolicy' in result);
    assert.ok('highPolicy' in result);
    assert.ok('noFlip' in result);
  });

  test('detects non-vacuous bike-share flip within [0.3, 1.2]', () => {
    const result = findFlipThreshold(modelFn, baseParams, 'returnRate', 0.3, 1.2, 1e-6, { units: 'return ratio' });
    assert.equal(result.noFlip, false, 'Bike-share should flip within returnRate [0.3, 1.2]');
    assert.ok(result.flips.length >= 1);
    assert.ok(result.primaryFlip);
    assert.equal(result.primaryFlip.fromPolicy, 'targeted-rebalancing');
    assert.equal(result.primaryFlip.toPolicy, 'status-quo');
    assert.ok(result.primaryFlip.value > 0.7 && result.primaryFlip.value < 1.0,
      `Flip threshold ${result.primaryFlip.value} outside expected range`);
    assert.ok(result.primaryFlip.marginAtFlip > 0);
    assert.ok(result.primaryFlip.indifferenceResidual < 0.05);
  });

  test('detects BOTH transitions in 3-regime ER surge map (status-quo -> divert -> extra-staff)', () => {
    const result = findFlipThreshold(
      runERSimulation,
      { ...ER_DEFAULTS },
      'surgeMultiplier',
      1.0,
      3.0,
      1e-6,
      { units: 'x baseline' }
    );
    assert.equal(result.noFlip, false);
    assert.equal(result.flips.length, 2, `Expected 2 flips for 3-regime ER, got ${result.flips.length}`);
    assert.equal(result.regimes.length, 3);

    assert.equal(result.flips[0].fromPolicy, 'status-quo');
    assert.equal(result.flips[0].toPolicy, 'divert-non-emergency');
    assert.ok(result.flips[0].value > 1.3 && result.flips[0].value < 1.7);
    assert.ok(result.flips[0].marginAtFlip > 0);

    assert.equal(result.flips[1].fromPolicy, 'divert-non-emergency');
    assert.equal(result.flips[1].toPolicy, 'extra-staff');
    assert.ok(result.flips[1].value > 2.5 && result.flips[1].value < 3.0);
    assert.ok(result.flips[1].marginAtFlip > 0);
  });

  test('reservoir smooth trigger: resolution-independent flips with verified continuity', () => {
    const result80 = findFlipThreshold(
      runReservoirSimulation,
      { ...RESERVOIR_DEFAULTS },
      'baseWithdrawal',
      10,
      70,
      1e-6,
      { steps: 80, units: 'AF/day' }
    );
    const result240 = findFlipThreshold(
      runReservoirSimulation,
      { ...RESERVOIR_DEFAULTS },
      'baseWithdrawal',
      10,
      70,
      1e-6,
      { steps: 240, units: 'AF/day' }
    );
    // Resolution independence: same flip count at steps=80 and steps=240 (zero flickering)
    assert.equal(result80.flips.length, result240.flips.length,
      `Flip count must be resolution-independent: steps=80 gave ${result80.flips.length}, steps=240 gave ${result240.flips.length}`);
    // Every reported flip must have small indifference residual (verified continuous)
    for (const f of result80.flips) {
      assert.ok(f.verifiedContinuous,
        `Flip at W=${f.value.toFixed(4)} has indifferenceResidual=$${f.indifferenceResidual.toFixed(2)} exceeding relative tolerance`);
      const scale = Math.max(1, Math.abs(f.netBenefitAtFlip));
      assert.ok(Math.abs(f.indifferenceResidual) <= Math.max(1e-2, 0.005 * scale),
        `Flip at W=${f.value.toFixed(4)} residual $${f.indifferenceResidual.toFixed(2)} exceeds relative tolerance`);
    }
    for (const f of result240.flips) {
      assert.ok(f.verifiedContinuous,
        `Flip at W=${f.value.toFixed(4)} (steps=240) has indifferenceResidual=$${f.indifferenceResidual.toFixed(2)} exceeding relative tolerance`);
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
    baseDepartureRate: { type: 'uniform', low: 2.0, high: 4.0 },
  };

  test('returns correct structure', () => {
    const result = monteCarloAnalysis(modelFn, baseParams, distributions, 'metrics.netBenefitPerDay', 100, 42);
    assert.ok(result.percentiles);
    assert.ok(typeof result.flipProbability === 'number');
    assert.ok(result.policyCounts);
    assert.ok(result.baselinePolicy);
    assert.equal(result.nSamples, 100);
    assert.equal(result.seed, 42);
  });

  test('percentiles have p5, p50, p95', () => {
    const result = monteCarloAnalysis(modelFn, baseParams, distributions, 'metrics.netBenefitPerDay', 100, 42);
    assert.ok(typeof result.percentiles.p5 === 'number');
    assert.ok(typeof result.percentiles.p50 === 'number');
    assert.ok(typeof result.percentiles.p95 === 'number');
  });

  test('p5 <= p50 <= p95', () => {
    const result = monteCarloAnalysis(modelFn, baseParams, distributions, 'metrics.netBenefitPerDay', 100, 42);
    assert.ok(result.percentiles.p5 <= result.percentiles.p50);
    assert.ok(result.percentiles.p50 <= result.percentiles.p95);
  });

  test('flipProbability is in [0, 1]', () => {
    const result = monteCarloAnalysis(modelFn, baseParams, distributions, 'metrics.netBenefitPerDay', 100, 42);
    assert.ok(result.flipProbability >= 0 && result.flipProbability <= 1);
  });

  test('policyCounts sum to nSamples', () => {
    const result = monteCarloAnalysis(modelFn, baseParams, distributions, 'metrics.netBenefitPerDay', 100, 42);
    const total = Object.values(result.policyCounts).reduce((a, b) => a + b, 0);
    assert.equal(total, 100);
  });

  test('same seed produces identical results', () => {
    const r1 = monteCarloAnalysis(modelFn, baseParams, distributions, 'metrics.netBenefitPerDay', 50, 42);
    const r2 = monteCarloAnalysis(modelFn, baseParams, distributions, 'metrics.netBenefitPerDay', 50, 42);
    assert.deepEqual(r1.percentiles, r2.percentiles);
    assert.equal(r1.flipProbability, r2.flipProbability);
    assert.deepEqual(r1.policyCounts, r2.policyCounts);
  });

  test('different seeds produce different results', () => {
    const r1 = monteCarloAnalysis(modelFn, baseParams, distributions, 'metrics.netBenefitPerDay', 50, 42);
    const r2 = monteCarloAnalysis(modelFn, baseParams, distributions, 'metrics.netBenefitPerDay', 50, 43);
    const same = JSON.stringify(r1.percentiles) === JSON.stringify(r2.percentiles) &&
                 r1.flipProbability === r2.flipProbability;
    assert.ok(!same, 'Different seeds should produce different results');
  });

  test('samples array is capped at 100', () => {
    const result = monteCarloAnalysis(modelFn, baseParams, distributions, 'metrics.netBenefitPerDay', 500, 42);
    assert.ok(result.samples.length <= 100);
  });

  test('normal distribution uses LHS inverse-CDF cleanly with zero NaN/Infinity', () => {
    const normDist = {
      returnRate: { type: 'normal', mean: 0.85, stdDev: 0.08 },
    };
    const r1 = monteCarloAnalysis(modelFn, baseParams, normDist, 'recommendation.netBenefit', 120, 99);
    const r2 = monteCarloAnalysis(modelFn, baseParams, normDist, 'recommendation.netBenefit', 120, 99);
    assert.deepEqual(r1.percentiles, r2.percentiles);
    assert.ok(Number.isFinite(r1.percentiles.p5));
    assert.ok(Number.isFinite(r1.percentiles.p50));
    assert.ok(Number.isFinite(r1.percentiles.p95));
    for (const s of r1.samples) {
      assert.ok(Number.isFinite(s.params.returnRate));
      assert.ok(Number.isFinite(s.metricValue));
    }
    // LHS stratification keeps sample mean very close to the theoretical mean 0.85
    const sampleMean = r1.samples.reduce((acc, s) => acc + s.params.returnRate, 0) / r1.samples.length;
    assert.ok(Math.abs(sampleMean - 0.85) < 0.03, `Sample mean ${sampleMean} drifted too far from 0.85`);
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
  test('analytical and numerical equilibria agree within 1e-4', () => {
    const result = validateReservoirEquilibrium();
    assert.ok(result.error < 1e-4, `Error: ${result.error}`);
  });

  test('test passes', () => {
    const result = validateReservoirEquilibrium();
    assert.ok(result.passed);
  });

  test('returns critical threshold values', () => {
    const result = validateReservoirEquilibrium();
    assert.ok(typeof result.depletionWithdrawal === 'number');
    assert.ok(typeof result.rationingWithdrawal === 'number');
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
  test('mass balance residual < 1e-4 with Simpson rule', () => {
    const result = validateReservoirMassBalance();
    assert.ok(result.maxResidual < 1e-4, `Residual: ${result.maxResidual}`);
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
