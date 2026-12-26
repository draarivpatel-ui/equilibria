import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildVerdict } from '../src/ui/verdict.js';
import {
  runBikeShareSimulation,
  runERSimulation,
  runReservoirSimulation,
  BIKE_SHARE_DEFAULTS,
  ER_DEFAULTS,
  RESERVOIR_DEFAULTS,
} from '../src/engine/models.js';
import { findFlipThreshold } from '../src/engine/sensitivity.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');

// Mirror of the quick-sensitivity flip search the app runs on load.
function quickFlipThreshold(runner, defaults, param, low, high, units) {
  return findFlipThreshold(runner, defaults, param, low, high, 1e-6, { steps: 80, units });
}

// ============================================================================
// VERDICT SENTENCE: REAL COMPUTED NUMBERS
// ============================================================================

describe('Verdict Banner: Bike-Share Default Scenario', () => {
  const result = runBikeShareSimulation();
  const sensitivity = {
    flipThreshold: quickFlipThreshold(runBikeShareSimulation, BIKE_SHARE_DEFAULTS, 'returnRate', 0.3, 1.2, 'return ratio'),
  };
  const verdict = buildVerdict(result, sensitivity, { benefitUnits: '$/day' });

  test('produces a single sentence ending with a period', () => {
    assert.ok(typeof verdict === 'string');
    assert.ok(verdict.endsWith('.'));
    assert.ok(!verdict.slice(0, -1).includes('. '), 'must be one sentence');
  });

  test('names the winning policy from the live model result', () => {
    assert.ok(verdict.includes(`${result.recommendation.name} wins right now`));
    assert.ok(verdict.includes('Targeted Rebalancing wins right now'));
  });

  test('states the real win margin in $/day', () => {
    const sorted = [...result.policies].sort((a, b) => b.netBenefit - a.netBenefit);
    const margin = sorted[0].netBenefit - sorted[1].netBenefit;
    assert.ok(verdict.includes(`leading ${sorted[1].name} by $${margin.toFixed(2)}/day`));
    assert.ok(verdict.includes('$16.48/day'));
  });

  test('states the exact flip parameter value from the sensitivity result', () => {
    const flip = sensitivity.flipThreshold.primaryFlip;
    assert.ok(verdict.includes(`when returnRate rises above ${flip.value.toFixed(4)}`));
    assert.ok(verdict.includes('0.8614'));
    assert.ok(verdict.includes('flips to Status Quo'));
  });

  test('contains no em or en dashes', () => {
    assert.ok(!verdict.includes('\u2014'));
    assert.ok(!verdict.includes('\u2013'));
  });
});

describe('Verdict Banner: ER Surge Default Scenario', () => {
  const result = runERSimulation();
  const sensitivity = {
    flipThreshold: quickFlipThreshold(runERSimulation, ER_DEFAULTS, 'surgeMultiplier', 1.0, 3.0, 'x baseline'),
  };
  const verdict = buildVerdict(result, sensitivity, { benefitUnits: '$/day' });

  test('uses honest cost-minimization language when all policies have negative net benefit', () => {
    assert.ok(verdict.includes('Lowest daily cost: Divert Non-Emergency'));
    assert.ok(verdict.includes('saves $121.22/day vs Status Quo'));
    assert.ok(!verdict.includes('wins right now'));
  });

  test('states the flip direction and value below the current parameter', () => {
    assert.ok(verdict.includes('when surgeMultiplier drops below 1.4936'));
    assert.ok(verdict.includes('flips to Status Quo'));
  });
});

describe('Verdict Banner: Reservoir Default Scenario', () => {
  const result = runReservoirSimulation();
  const sensitivity = {
    flipThreshold: quickFlipThreshold(runReservoirSimulation, RESERVOIR_DEFAULTS, 'baseWithdrawal', 10, 70, 'AF/day'),
  };
  const verdict = buildVerdict(result, sensitivity, { benefitUnits: '$/year' });

  test('names the winner and real margin in $/year', () => {
    assert.ok(verdict.includes('Status Quo wins right now'));
    assert.ok(verdict.includes('leading Trigger-Based Rationing by $270.80k/year'));
  });

  test('reports the no-flip range and the computed rationing trigger', () => {
    assert.ok(sensitivity.flipThreshold.noFlip);
    assert.ok(verdict.includes('no policy flip occurs across baseWithdrawal 10 to 70 AF/day'));
    const trigger = result.metrics.thresholds.rationingWithdrawal;
    assert.ok(verdict.includes(`rationing trigger tips at ${trigger.toFixed(2)} AF/day`));
    assert.ok(verdict.includes('45.07 AF/day'));
  });
});

// ============================================================================
// VERDICT SENTENCE: EDGE CASES
// ============================================================================

describe('Verdict Banner: Edge Cases', () => {
  test('returns null when no model result is loaded', () => {
    assert.equal(buildVerdict(null, null), null);
    assert.equal(buildVerdict({}, null), null);
    assert.equal(buildVerdict({ recommendation: null, policies: [] }, null), null);
  });

  test('handles a single-policy result without a runner-up', () => {
    const result = {
      recommendation: { id: 'only', name: 'Only Policy', netBenefit: 10 },
      policies: [{ id: 'only', name: 'Only Policy', netBenefit: 10 }],
      units: { benefit: '$/day' },
      metrics: {},
    };
    const verdict = buildVerdict(result, null, {});
    assert.ok(verdict.includes('Only Policy wins right now by $10.00/day'));
    assert.ok(!verdict.includes('leading'));
  });

  test('flip above current value reads rises above and names the to-policy', () => {
    const result = {
      recommendation: { id: 'a', name: 'Policy A', netBenefit: 100 },
      policies: [
        { id: 'a', name: 'Policy A', netBenefit: 100 },
        { id: 'b', name: 'Policy B', netBenefit: 90 },
      ],
      units: { benefit: '$/day' },
      metrics: {},
    };
    const sensitivity = {
      flipThreshold: {
        noFlip: false,
        parameter: 'rate',
        units: 'ratio',
        currentValue: 5,
        flips: [{ value: 7, fromPolicy: 'a', fromPolicyName: 'Policy A', toPolicy: 'b', toPolicyName: 'Policy B' }],
        primaryFlip: { value: 7, fromPolicy: 'a', fromPolicyName: 'Policy A', toPolicy: 'b', toPolicyName: 'Policy B' },
      },
    };
    const verdict = buildVerdict(result, sensitivity, {});
    assert.ok(verdict.includes('the decision flips to Policy B when rate rises above 7.0000 ratio'));
  });

  test('flip below current value reads drops below and names the from-policy', () => {
    const result = {
      recommendation: { id: 'b', name: 'Policy B', netBenefit: 100 },
      policies: [
        { id: 'a', name: 'Policy A', netBenefit: 90 },
        { id: 'b', name: 'Policy B', netBenefit: 100 },
      ],
      units: { benefit: '$/day' },
      metrics: {},
    };
    const sensitivity = {
      flipThreshold: {
        noFlip: false,
        parameter: 'rate',
        units: '',
        currentValue: 5,
        flips: [{ value: 3, fromPolicy: 'a', fromPolicyName: 'Policy A', toPolicy: 'b', toPolicyName: 'Policy B' }],
        primaryFlip: { value: 3, fromPolicy: 'a', fromPolicyName: 'Policy A', toPolicy: 'b', toPolicyName: 'Policy B' },
      },
    };
    const verdict = buildVerdict(result, sensitivity, {});
    assert.ok(verdict.includes('the decision flips to Policy A when rate drops below 3.0000'));
  });

  test('no-flip without thresholds reports only the tested range', () => {
    const result = {
      recommendation: { id: 'a', name: 'Policy A', netBenefit: 100 },
      policies: [
        { id: 'a', name: 'Policy A', netBenefit: 100 },
        { id: 'b', name: 'Policy B', netBenefit: 90 },
      ],
      units: { benefit: '$/day' },
      metrics: {},
    };
    const sensitivity = {
      flipThreshold: { noFlip: true, parameter: 'x', units: 'u', range: { low: 0, high: 1 }, flips: [] },
    };
    const verdict = buildVerdict(result, sensitivity, {});
    assert.ok(verdict.includes('no policy flip occurs across x 0 to 1 u.'));
  });
});

// ============================================================================
// UX SHELL: NEW FILES AND FIRST-PAINT STRUCTURE
// ============================================================================

describe('First-10-Seconds UX Shell', () => {
  test('verdict.js and walkthrough.js exist', () => {
    assert.ok(existsSync(join(ROOT, 'src/ui/verdict.js')));
    assert.ok(existsSync(join(ROOT, 'src/ui/walkthrough.js')));
  });

  test('index.html has the verdict banner and Show me button', () => {
    const html = readFileSync(join(ROOT, 'index.html'), 'utf-8');
    assert.ok(html.includes('id="verdict-banner"'));
    assert.ok(html.includes('id="show-me-btn"'));
  });

  test('decision card is not hidden on first paint and has no dash placeholders', () => {
    const html = readFileSync(join(ROOT, 'index.html'), 'utf-8');
    const cardMatch = html.match(/id="decision-card"\s+class="([^"]*)"/);
    assert.ok(cardMatch, 'decision card found');
    assert.ok(!cardMatch[1].split(/\s+/).includes('hidden'), 'decision card must not start hidden');
    assert.ok(!html.includes('class="decision-value highlight">-'), 'no dash placeholder');
  });

  test('h1 Equilibria stands alone with no tagline or eyebrow classes', () => {
    const html = readFileSync(join(ROOT, 'index.html'), 'utf-8');
    assert.ok(!/class="[^"]*(eyebrow|kicker|tagline)/i.test(html));
    const logoMatch = html.match(/<div class="logo">([\s\S]*?)<\/div>\s*<\/div>/);
    assert.ok(logoMatch, 'logo block found');
    assert.ok(!/<p[\s>]/.test(logoMatch[1]), 'no paragraph inside the logo block');
  });

  test('sw.js uses equilibria-v6 and precaches the new UI modules', () => {
    const sw = readFileSync(join(ROOT, 'sw.js'), 'utf-8');
    assert.ok(sw.includes('equilibria-v6'));
    assert.ok(sw.includes("'./src/ui/verdict.js'"));
    assert.ok(sw.includes("'./src/ui/walkthrough.js'"));
    assert.ok(sw.includes("'./src/ui/params.js'"));
    assert.ok(sw.includes("'./src/ui/format.js'"));
    assert.ok(sw.includes("'./src/ui/chart-contrast.js'"));
    assert.ok(sw.includes("'./src/ui/sensitivity-panel.js'"));
  });

  test('every precached path exists on disk', () => {
    const sw = readFileSync(join(ROOT, 'sw.js'), 'utf-8');
    const arrayMatch = sw.match(/PRECACHE_URLS\s*=\s*\[([\s\S]*?)\];/);
    assert.ok(arrayMatch, 'PRECACHE_URLS found');
    const entries = [...arrayMatch[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
    assert.ok(entries.length > 0);
    for (const entry of entries) {
      const rel = entry === './' ? 'index.html' : entry.replace(/^\.\//, '');
      assert.ok(existsSync(join(ROOT, rel)), `precache path missing: ${entry}`);
    }
  });

  test('new UI modules contain no em or en dashes', () => {
    for (const rel of ['src/ui/verdict.js', 'src/ui/walkthrough.js', 'src/ui/app.js', 'index.html']) {
      const content = readFileSync(join(ROOT, rel), 'utf-8');
      assert.ok(!content.includes('\u2014'), `${rel} has an em dash`);
      assert.ok(!content.includes('\u2013'), `${rel} has an en dash`);
    }
  });
});
