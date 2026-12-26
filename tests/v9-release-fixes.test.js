import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
  runBikeShareSimulation,
  runERSimulation,
  runReservoirSimulation,
  BIKE_SHARE_DEFAULTS,
  ER_DEFAULTS,
  RESERVOIR_DEFAULTS,
} from '../src/engine/models.js';
import { findFlipThreshold } from '../src/engine/sensitivity.js';
import { buildVerdict } from '../src/ui/verdict.js';
import {
  formatSignedCurrency,
  formatCurrency,
  formatFlipTransition,
  humanParamName,
  HUMAN_PARAM_NAMES,
} from '../src/ui/format.js';

// ============================================================================
// PART B-1: NO DOUBLE CURRENCY/UNIT STRINGS
// ============================================================================

describe('Part B-1: No double currency/unit strings', () => {
  test('formatSignedCurrency never produces "$... $\/..." patterns', () => {
    const cases = [
      [1258.95, '$/day'],
      [-362.08, '$/day'],
      [5771829, '$/year'],
      [-100, '$/day'],
      [16.48, '$/day'],
      [0, '$/day'],
      [1234567.89, '$/year'],
    ];
    for (const [val, units] of cases) {
      const out = formatSignedCurrency(val, units);
      // No double-dollar: never "$" followed by stuff then another "$"
      assert.ok(!/\$\S*\s*\$\//.test(out), `Double-dollar detected: "${out}"`);
      // No raw units string like "$/day" or "$/year" in the output
      assert.ok(!out.includes('$/day'), `Raw $/day in: "${out}"`);
      assert.ok(!out.includes('$/year'), `Raw $/year in: "${out}"`);
    }
  });

  test('formatSignedCurrency produces clean human prose', () => {
    assert.equal(formatSignedCurrency(1258.95, '$/day'), '+$1,258.95 per day');
    assert.equal(formatSignedCurrency(-362.08, '$/day'), '-$362.08 per day');
    assert.equal(formatSignedCurrency(5771829, '$/year'), '+$5,771,829 per year');
    assert.equal(formatSignedCurrency(-100, '$/day'), '-$100 per day');
  });

  test('formatCurrency produces clean human prose', () => {
    assert.equal(formatCurrency(16.48, '$/day'), '$16.48 per day');
    assert.equal(formatCurrency(121.22, '$/day'), '$121.22 per day');
    assert.equal(formatCurrency(155205.97, '$/year'), '$155,205.97 per year');
  });

  test('verdict banners for all 3 scenarios contain no double-dollar strings', () => {
    const scenarios = [
      [runBikeShareSimulation, BIKE_SHARE_DEFAULTS, 'returnRate', 0.3, 1.2, 'return ratio', '$/day'],
      [runERSimulation, ER_DEFAULTS, 'surgeMultiplier', 1.0, 3.0, 'x baseline', '$/day'],
      [runReservoirSimulation, RESERVOIR_DEFAULTS, 'baseWithdrawal', 10, 70, 'AF/day', '$/year'],
    ];
    for (const [runner, defaults, param, lo, hi, units, benefitUnits] of scenarios) {
      const result = runner();
      const ft = findFlipThreshold(runner, defaults, param, lo, hi, 1e-6, { steps: 80, units });
      const verdict = buildVerdict(result, { flipThreshold: ft }, { benefitUnits });
      assert.ok(!/\$\S*\s*\$\//.test(verdict), `Double-dollar in verdict: "${verdict}"`);
      assert.ok(!verdict.includes('$/day'), `Raw $/day in verdict: "${verdict}"`);
      assert.ok(!verdict.includes('$/year'), `Raw $/year in verdict: "${verdict}"`);
    }
  });
});

// ============================================================================
// PART B-2: NO RAW CAMELCASE PARAM NAMES IN USER-FACING COPY
// ============================================================================

describe('Part B-2: No camelCase param names in user-facing copy', () => {
  const CAMELCASE_PARAMS = [
    'returnRate', 'baseDepartureRate', 'couplingStrength', 'surgeMultiplier',
    'baseArrivalRate', 'numDoctors', 'baseInflow', 'baseWithdrawal', 'evapCoeff',
  ];

  test('humanParamName maps every raw param to plain English', () => {
    assert.equal(humanParamName('returnRate'), 'the return rate');
    assert.equal(humanParamName('baseDepartureRate'), 'the base departure rate');
    assert.equal(humanParamName('couplingStrength'), 'the coupling strength');
    assert.equal(humanParamName('surgeMultiplier'), 'the surge multiplier');
    assert.equal(humanParamName('baseArrivalRate'), 'the base arrival rate');
    assert.equal(humanParamName('numDoctors'), 'the number of doctors');
    assert.equal(humanParamName('baseInflow'), 'the mean inflow');
    assert.equal(humanParamName('baseWithdrawal'), 'the base withdrawal');
    assert.equal(humanParamName('evapCoeff'), 'the evaporation rate');
  });

  test('verdict banners for all 3 scenarios contain no camelCase param names', () => {
    const scenarios = [
      [runBikeShareSimulation, BIKE_SHARE_DEFAULTS, 'returnRate', 0.3, 1.2, 'return ratio', '$/day'],
      [runERSimulation, ER_DEFAULTS, 'surgeMultiplier', 1.0, 3.0, 'x baseline', '$/day'],
      [runReservoirSimulation, RESERVOIR_DEFAULTS, 'baseWithdrawal', 10, 70, 'AF/day', '$/year'],
    ];
    for (const [runner, defaults, param, lo, hi, units, benefitUnits] of scenarios) {
      const result = runner();
      const ft = findFlipThreshold(runner, defaults, param, lo, hi, 1e-6, { steps: 80, units });
      const verdict = buildVerdict(result, { flipThreshold: ft }, { benefitUnits });
      for (const camel of CAMELCASE_PARAMS) {
        assert.ok(!verdict.includes(camel), `camelCase "${camel}" in verdict: "${verdict}"`);
      }
    }
  });

  test('formatFlipTransition text contains no camelCase param names', () => {
    const scenarios = [
      [runBikeShareSimulation, BIKE_SHARE_DEFAULTS, 'returnRate', 0.3, 1.2, 'return ratio'],
      [runERSimulation, ER_DEFAULTS, 'surgeMultiplier', 1.0, 3.0, 'x baseline'],
      [runReservoirSimulation, RESERVOIR_DEFAULTS, 'baseWithdrawal', 10, 70, 'AF/day'],
    ];
    for (const [runner, defaults, param, lo, hi, units] of scenarios) {
      const ft = findFlipThreshold(runner, defaults, param, lo, hi, 1e-6, { steps: 80, units });
      for (const flip of ft.flips) {
        const formatted = formatFlipTransition(flip, ft, '$/day');
        for (const camel of CAMELCASE_PARAMS) {
          assert.ok(!formatted.text.includes(camel), `camelCase "${camel}" in flip text: "${formatted.text}"`);
        }
      }
    }
  });
});

// ============================================================================
// PART B-3: NO "->" ARROWS IN USER-FACING PROSE
// ============================================================================

describe('Part B-3: No -> arrows in user-facing prose', () => {
  test('formatFlipTransition never contains "->"', () => {
    const scenarios = [
      [runBikeShareSimulation, BIKE_SHARE_DEFAULTS, 'returnRate', 0.3, 1.2, 'return ratio'],
      [runERSimulation, ER_DEFAULTS, 'surgeMultiplier', 1.0, 3.0, 'x baseline'],
      [runReservoirSimulation, RESERVOIR_DEFAULTS, 'baseWithdrawal', 10, 70, 'AF/day'],
    ];
    for (const [runner, defaults, param, lo, hi, units] of scenarios) {
      const ft = findFlipThreshold(runner, defaults, param, lo, hi, 1e-6, { steps: 80, units });
      for (const flip of ft.flips) {
        const formatted = formatFlipTransition(flip, ft, '$/day');
        assert.ok(!formatted.text.includes('->'), `Arrow in flip text: "${formatted.text}"`);
        assert.ok(formatted.text.includes('switches from'), `Expected "switches from" in: "${formatted.text}"`);
      }
    }
  });

  test('verdict banners for all 3 scenarios contain no "->"', () => {
    const scenarios = [
      [runBikeShareSimulation, BIKE_SHARE_DEFAULTS, 'returnRate', 0.3, 1.2, 'return ratio', '$/day'],
      [runERSimulation, ER_DEFAULTS, 'surgeMultiplier', 1.0, 3.0, 'x baseline', '$/day'],
      [runReservoirSimulation, RESERVOIR_DEFAULTS, 'baseWithdrawal', 10, 70, 'AF/day', '$/year'],
    ];
    for (const [runner, defaults, param, lo, hi, units, benefitUnits] of scenarios) {
      const result = runner();
      const ft = findFlipThreshold(runner, defaults, param, lo, hi, 1e-6, { steps: 80, units });
      const verdict = buildVerdict(result, { flipThreshold: ft }, { benefitUnits });
      assert.ok(!verdict.includes('->'), `Arrow in verdict: "${verdict}"`);
    }
  });
});

// ============================================================================
// PART B-4: NO "residual" TEXT IN DECISION-VIEW FORMATTERS
// ============================================================================

describe('Part B-4: No residual text in Decision-view formatters', () => {
  test('formatFlipTransition output has no residualStr field', () => {
    const ft = findFlipThreshold(
      runERSimulation, ER_DEFAULTS, 'surgeMultiplier', 1.0, 3.0, 1e-6,
      { steps: 80, units: 'x baseline' }
    );
    const formatted = formatFlipTransition(ft.primaryFlip, ft, '$/day');
    assert.equal(formatted.residualStr, undefined, 'residualStr must not exist on Decision-view output');
    assert.ok(!formatted.text.toLowerCase().includes('residual'), `residual in text: "${formatted.text}"`);
    assert.ok(!formatted.marginStr.toLowerCase().includes('residual'), `residual in margin: "${formatted.marginStr}"`);
  });

  test('verdict banners contain no residual text', () => {
    const scenarios = [
      [runBikeShareSimulation, BIKE_SHARE_DEFAULTS, 'returnRate', 0.3, 1.2, 'return ratio', '$/day'],
      [runERSimulation, ER_DEFAULTS, 'surgeMultiplier', 1.0, 3.0, 'x baseline', '$/day'],
      [runReservoirSimulation, RESERVOIR_DEFAULTS, 'baseWithdrawal', 10, 70, 'AF/day', '$/year'],
    ];
    for (const [runner, defaults, param, lo, hi, units, benefitUnits] of scenarios) {
      const result = runner();
      const ft = findFlipThreshold(runner, defaults, param, lo, hi, 1e-6, { steps: 80, units });
      const verdict = buildVerdict(result, { flipThreshold: ft }, { benefitUnits });
      assert.ok(!verdict.toLowerCase().includes('residual'), `residual in verdict: "${verdict}"`);
    }
  });
});

// ============================================================================
// V9 VERSION SYNC
// ============================================================================

describe('v9 version sync', () => {
  test('HUMAN_PARAM_NAMES covers all slider params', () => {
    const required = [
      'returnRate', 'baseDepartureRate', 'couplingStrength',
      'surgeMultiplier', 'baseArrivalRate', 'numDoctors',
      'baseInflow', 'baseWithdrawal', 'evapCoeff',
    ];
    for (const key of required) {
      assert.ok(HUMAN_PARAM_NAMES[key], `Missing human name for ${key}`);
    }
  });
});
