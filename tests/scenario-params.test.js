import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  runBikeShareSimulation,
  runERSimulation,
  runReservoirSimulation,
  reservoirAnalyticalEquilibrium,
  bikeShareDerivative,
  BIKE_SHARE_DEFAULTS,
  ER_DEFAULTS,
  RESERVOIR_DEFAULTS,
} from '../src/engine/models.js';
import { findFlipThreshold } from '../src/engine/sensitivity.js';
import { generateDecisionBrief, createJsonExport, trajectoryToCsv } from '../src/engine/export.js';
import { buildVerdict } from '../src/ui/verdict.js';
import { SLIDER_DEFS, formatSliderValue, sliderReadout } from '../src/ui/params.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');

// Snapshot the preset defaults at module load so later tests can prove that
// live parameter overrides never mutate them.
const DEFAULTS_SNAPSHOT = JSON.stringify({
  bikeShare: BIKE_SHARE_DEFAULTS,
  er: ER_DEFAULTS,
  reservoir: RESERVOIR_DEFAULTS,
});

// Vendor name patterns built dynamically so this test file does not itself
// contain any of the scanned strings.
const VENDOR_PATTERNS = [
  'mis' + 'tral',
  'gem' + 'ini',
  'cla' + 'ude',
  'open' + 'ai',
  'g' + 'pt',
  'anthr' + 'opic',
  'code' + 'x',
];

const MODEL_DEFAULTS_MAP = {
  'bike-share': BIKE_SHARE_DEFAULTS,
  'er-surge': ER_DEFAULTS,
  'reservoir': RESERVOIR_DEFAULTS,
};

function collectAllFiles(dir, excludeDirs = ['node_modules', '.git']) {
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!excludeDirs.includes(entry.name)) {
        files.push(...collectAllFiles(fullPath, excludeDirs));
      }
    } else {
      files.push(fullPath);
    }
  }
  return files;
}

function assertNoVendorNames(content, label) {
  const lower = content.toLowerCase();
  for (const pattern of VENDOR_PATTERNS) {
    assert.ok(!lower.includes(pattern), `${label} contains a leaked AI vendor name`);
  }
}

// ============================================================================
// SLIDER DEFINITIONS
// ============================================================================

describe('Scenario Parameter Slider Definitions', () => {
  test('exposes exactly three sliders for each of the three scenarios', () => {
    assert.deepEqual(Object.keys(SLIDER_DEFS).sort(), ['bike-share', 'er-surge', 'reservoir']);
    for (const modelId of Object.keys(SLIDER_DEFS)) {
      assert.equal(SLIDER_DEFS[modelId].length, 3, `${modelId} must have 3 sliders`);
    }
  });

  test('every slider param exists in the model defaults and the default lies in range', () => {
    for (const [modelId, defs] of Object.entries(SLIDER_DEFS)) {
      const defaults = MODEL_DEFAULTS_MAP[modelId];
      for (const def of defs) {
        assert.ok(typeof defaults[def.param] === 'number', `${modelId}.${def.param} missing from defaults`);
        assert.ok(defaults[def.param] >= def.min, `${modelId}.${def.param} default below min`);
        assert.ok(defaults[def.param] <= def.max, `${modelId}.${def.param} default above max`);
        assert.ok(def.min < def.max, `${modelId}.${def.param} empty range`);
        assert.ok(def.step > 0, `${modelId}.${def.param} invalid step`);
        assert.ok(def.units.length > 0, `${modelId}.${def.param} missing units`);
        assert.ok(def.label.length > 0, `${modelId}.${def.param} missing label`);
      }
    }
  });

  test('slider params match the exact models.js parameter names', () => {
    const expected = {
      'bike-share': ['returnRate', 'baseDepartureRate', 'couplingStrength'],
      'er-surge': ['surgeMultiplier', 'baseArrivalRate', 'numDoctors'],
      'reservoir': ['baseInflow', 'baseWithdrawal', 'evapCoeff'],
    };
    for (const [modelId, params] of Object.entries(expected)) {
      assert.deepEqual(SLIDER_DEFS[modelId].map(d => d.param), params);
    }
  });

  test('readout formats values with exact units', () => {
    const def = SLIDER_DEFS['bike-share'][0];
    assert.equal(formatSliderValue(def, 0.85), '0.85');
    assert.equal(sliderReadout(def, 0.85), '0.85 return ratio');
    const erDef = SLIDER_DEFS['er-surge'][0];
    assert.equal(sliderReadout(erDef, 1.6), '1.60 x baseline');
    const resDef = SLIDER_DEFS['reservoir'][1];
    assert.equal(sliderReadout(resDef, 40), '40 AF/day');
  });
});

// ============================================================================
// (a) CUSTOM PARAMETER OVERRIDES
// ============================================================================

describe('Custom Parameter Overrides Shift Outcomes', () => {
  test('bike-share returnRate override shifts metrics and crosses the flip threshold', () => {
    const base = runBikeShareSimulation();
    assert.equal(base.recommendation.id, 'targeted-rebalancing');

    const ft = findFlipThreshold(
      runBikeShareSimulation, BIKE_SHARE_DEFAULTS, 'returnRate', 0.3, 1.2, 1e-6,
      { steps: 80, units: 'return ratio' }
    );
    assert.equal(ft.flips.length, 1);
    const flip = ft.flips[0];
    assert.equal(flip.value.toFixed(4), '0.8614');

    // Overrides on each side of the flip threshold reproduce the two regimes
    const below = runBikeShareSimulation({ returnRate: flip.value - 0.02 });
    const above = runBikeShareSimulation({ returnRate: flip.value + 0.02 });
    assert.equal(below.recommendation.id, flip.fromPolicy);
    assert.equal(above.recommendation.id, flip.toPolicy);
    assert.equal(above.recommendation.id, 'status-quo');

    // Low return rate override measurably shifts outcomes
    const low = runBikeShareSimulation({ returnRate: 0.5 });
    assert.ok(low.metrics.emptyStationFraction > base.metrics.emptyStationFraction);
    assert.notEqual(low.metrics.netBenefitPerDay, base.metrics.netBenefitPerDay);
  });

  test('ER surge multiplier override crosses the single genuine flip threshold cleanly', () => {
    const ft = findFlipThreshold(
      runERSimulation, ER_DEFAULTS, 'surgeMultiplier', 1.0, 3.0, 1e-6,
      { steps: 80, units: 'x baseline' }
    );
    // P0-1 fix: only the genuine 1.4936 flip remains (fake 2.8004 flip eliminated)
    assert.equal(ft.flips.length, 1);
    assert.equal(ft.flips[0].value.toFixed(4), '1.4936');
    assert.equal(ft.flips[0].fromPolicy, 'status-quo');
    assert.equal(ft.flips[0].toPolicy, 'divert-non-emergency');

    const low = runERSimulation({ surgeMultiplier: 1.2 });
    const mid = runERSimulation({ surgeMultiplier: 1.6 });
    const high = runERSimulation({ surgeMultiplier: 2.9 });
    assert.equal(low.recommendation.id, 'status-quo');
    assert.equal(mid.recommendation.id, 'divert-non-emergency');
    // Above the flip, Divert Non-Emergency still wins (no fake second flip to extra-staff)
    assert.equal(high.recommendation.id, 'divert-non-emergency');

    // Staffing capacity override shifts the queue outcome
    const staffed = runERSimulation({ numDoctors: 6 });
    const base = runERSimulation();
    assert.ok(staffed.metrics.peakQueue < base.metrics.peakQueue);
    assert.notEqual(staffed.metrics.avgWaitMinutes, base.metrics.avgWaitMinutes);
  });

  test('reservoir overrides shift the analytical equilibrium and net value', () => {
    const base = runReservoirSimulation({ _skipSteadyStateCheck: true });
    assert.equal(base.metrics.analyticalEquilibrium.toFixed(2), '480.75');

    const wetter = runReservoirSimulation({ baseInflow: 60, _skipSteadyStateCheck: true });
    assert.notEqual(wetter.metrics.analyticalEquilibrium.toFixed(2), '480.75');
    assert.equal(
      wetter.metrics.analyticalEquilibrium,
      reservoirAnalyticalEquilibrium({ baseInflow: 60 })
    );

    const thirstier = runReservoirSimulation({ evapCoeff: 45, _skipSteadyStateCheck: true });
    assert.notEqual(
      thirstier.metrics.analyticalEquilibrium.toFixed(2),
      base.metrics.analyticalEquilibrium.toFixed(2)
    );
    assert.notEqual(thirstier.metrics.netValue, base.metrics.netValue);

    const withdrawn = runReservoirSimulation({ baseWithdrawal: 48, _skipSteadyStateCheck: true });
    assert.ok(withdrawn.metrics.thresholds.isBelowRationing);
    assert.notEqual(withdrawn.metrics.netValue, base.metrics.netValue);
  });

  test('overrides never mutate the preset default objects', () => {
    // Run a battery of overridden simulations
    runBikeShareSimulation({ returnRate: 0.95, baseDepartureRate: 4.5, couplingStrength: 0.8 });
    runERSimulation({ surgeMultiplier: 2.5, baseArrivalRate: 8.0, numDoctors: 5 });
    runReservoirSimulation({ baseInflow: 65, baseWithdrawal: 55, evapCoeff: 40, _skipSteadyStateCheck: true });

    assert.equal(JSON.stringify({
      bikeShare: BIKE_SHARE_DEFAULTS,
      er: ER_DEFAULTS,
      reservoir: RESERVOIR_DEFAULTS,
    }), DEFAULTS_SNAPSHOT);
  });

  test('reset restores the exact baseline numbers after overrides', () => {
    // Simulate slider overrides, then Reset defaults (empty override set)
    runBikeShareSimulation({ returnRate: 0.95 });
    runERSimulation({ surgeMultiplier: 2.9 });
    runReservoirSimulation({ baseWithdrawal: 60, _skipSteadyStateCheck: true });

    const bs = runBikeShareSimulation({ ...BIKE_SHARE_DEFAULTS });
    assert.equal(bs.metrics.rCrit.toFixed(4), '0.8211');
    assert.equal(bs.params.returnRate, BIKE_SHARE_DEFAULTS.returnRate);
    assert.equal(bs.recommendation.id, 'targeted-rebalancing');

    const er = runERSimulation({ ...ER_DEFAULTS });
    assert.ok(Math.abs(er.metrics.lambdaSurge - 9.6) < 1e-9);
    assert.equal(er.metrics.rhoBase, 0.75);
    assert.equal(er.recommendation.id, 'divert-non-emergency');

    const res = runReservoirSimulation({ ...RESERVOIR_DEFAULTS, _skipSteadyStateCheck: true });
    assert.equal(res.metrics.analyticalEquilibrium.toFixed(2), '480.75');
    assert.equal(res.params.baseWithdrawal, RESERVOIR_DEFAULTS.baseWithdrawal);
  });
});

// ============================================================================
// (b) ZERO AI VENDOR NAMES IN REPO, HTML, AND EXPORTS
// ============================================================================

describe('Zero AI Vendor Names in Runtime & Exports', () => {
  test('no vendor names anywhere in runtime code, tests, scripts, or HTML shell (docs name tools per GIL rule)', () => {
    const allowedDocs = new Set(['README.md', 'DEVPOST_SUBMISSION_PACK.md']);
    const files = collectAllFiles(ROOT);
    assert.ok(files.length > 0);
    for (const file of files) {
      const rel = file.replace(ROOT + '/', '');
      if (allowedDocs.has(rel)) continue;
      let content;
      try {
        content = readFileSync(file, 'utf-8');
      } catch {
        continue;
      }
      assertNoVendorNames(content, rel);
    }
  });

  test('r_crit balances the network total while individual asymmetric stations still drift', () => {
    const bs = runBikeShareSimulation({ ...BIKE_SHARE_DEFAULTS });
    const rCrit = bs.metrics.rCrit;
    assert.equal(rCrit.toFixed(4), '0.8211');
    const bMinVec = Array(BIKE_SHARE_DEFAULTS.numStations).fill(BIKE_SHARE_DEFAULTS.serviceThreshold);
    const deriv = bikeShareDerivative(0, bMinVec, { ...BIKE_SHARE_DEFAULTS, returnRate: rCrit });
    const netSum = deriv.reduce((a, b) => a + b, 0);
    assert.ok(Math.abs(netSum) < 1e-12, `network sum at r_crit must be 0, got ${netSum}`);
    assert.ok(Math.min(...deriv) < -0.1, `at least one station still drains at r_crit: ${deriv}`);
    assert.ok(Math.max(...deriv) > 0.05, `at least one station still gains at r_crit: ${deriv}`);
  });

  test('rendered HTML shell contains no vendor names and keeps the clean disclosure', () => {
    const html = readFileSync(join(ROOT, 'index.html'), 'utf-8');
    assertNoVendorNames(html, 'index.html');
    assert.ok(html.includes('AI coding assistants'));
  });

  test('Markdown brief, JSON export, and CSV export contain no vendor names', () => {
    const er = runERSimulation();
    const md = generateDecisionBrief(er, null, null);
    const json = createJsonExport({
      model: 'er-surge',
      params: er.params,
      metrics: er.metrics,
      recommendation: er.recommendation,
      policies: er.policies,
    });
    const csv = trajectoryToCsv(er.trajectory, ['patients_in_system']);

    assertNoVendorNames(md, 'markdown brief');
    assertNoVendorNames(json, 'JSON export');
    assertNoVendorNames(csv, 'CSV export');
    assert.ok(md.includes('AI coding assistants'));
  });
});

// ============================================================================
// (c) ER SURGE VERDICT USES COST-SAVING LANGUAGE
// ============================================================================

describe('ER Surge Verdict Copy Uses Cost-Saving Language', () => {
  const result = runERSimulation();
  const sensitivity = {
    flipThreshold: findFlipThreshold(
      runERSimulation, ER_DEFAULTS, 'surgeMultiplier', 1.0, 3.0, 1e-6,
      { steps: 80, units: 'x baseline' }
    ),
  };
  const verdict = buildVerdict(result, sensitivity, { benefitUnits: '$/day' });

  test('all default ER policies sit on a negative net benefit cost basis', () => {
    assert.ok(result.policies.every(p => typeof p.netBenefit === 'number' && p.netBenefit < 0));
  });

  test('verdict phrases the recommendation as lowest daily cost with savings vs status quo', () => {
    assert.ok(verdict.includes('Lowest daily cost: Divert Non-Emergency'));
    assert.ok(verdict.includes('saves $121.22 per day vs Status Quo'));
    assert.ok(!verdict.includes('wins right now'));
  });

  test('verdict keeps the exact flip threshold sentence and ends with a period', () => {
    assert.ok(verdict.includes('when the surge multiplier drops below 1.4936'));
    assert.ok(verdict.includes('flips to Status Quo'));
    assert.ok(verdict.endsWith('.'));
  });

  test('verdict contains no em or en dashes', () => {
    assert.ok(!verdict.includes('\u2014'));
    assert.ok(!verdict.includes('\u2013'));
  });

  test('cost wording scales to annual units', () => {
    const synthetic = {
      recommendation: { id: 'b', name: 'Policy B', netBenefit: -50 },
      policies: [
        { id: 'status-quo', name: 'Status Quo', netBenefit: -80 },
        { id: 'b', name: 'Policy B', netBenefit: -50 },
      ],
      units: { benefit: '$/year' },
      metrics: {},
    };
    const v = buildVerdict(synthetic, null, {});
    assert.ok(v.includes('Lowest annual cost: Policy B'));
    assert.ok(v.includes('saves $30 per year vs Status Quo'));
    assert.ok(!v.includes('wins right now'));
  });

  test('all-negative result without a status quo policy omits the savings clause', () => {
    const synthetic = {
      recommendation: { id: 'b', name: 'Policy B', netBenefit: -50 },
      policies: [
        { id: 'a', name: 'Policy A', netBenefit: -80 },
        { id: 'b', name: 'Policy B', netBenefit: -50 },
      ],
      units: { benefit: '$/day' },
      metrics: {},
    };
    const v = buildVerdict(synthetic, null, {});
    assert.ok(v.includes('Lowest daily cost: Policy B'));
    assert.ok(!v.includes('saves'));
  });

  test('positive net benefit results keep the wins language', () => {
    const synthetic = {
      recommendation: { id: 'a', name: 'Policy A', netBenefit: 100 },
      policies: [
        { id: 'a', name: 'Policy A', netBenefit: 100 },
        { id: 'b', name: 'Policy B', netBenefit: 90 },
      ],
      units: { benefit: '$/day' },
      metrics: {},
    };
    const v = buildVerdict(synthetic, null, {});
    assert.ok(v.includes('Policy A wins right now'));
    assert.ok(v.includes('leading Policy B by $10 per day'));
  });
});
