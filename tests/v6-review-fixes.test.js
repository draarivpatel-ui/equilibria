import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  runBikeShareSimulation,
  runERSimulation,
  runReservoirSimulation,
  BIKE_SHARE_DEFAULTS,
  ER_DEFAULTS,
  RESERVOIR_DEFAULTS,
} from '../src/engine/models.js';
import { findFlipThreshold } from '../src/engine/sensitivity.js';
import { generateDecisionBrief, createJsonExport } from '../src/engine/export.js';
import { buildVerdict } from '../src/ui/verdict.js';
import { formatFlipTransition } from '../src/ui/format.js';
import {
  SERIES_LABEL_TOKENS,
  labelTokenForColor,
  contrastRatio,
  pickOnColorText,
} from '../src/ui/chart-contrast.js';
import {
  SENSITIVITY_CONFIG,
  computeQuickSensitivity,
  computeFullSensitivity,
  computeFrontierUpdate,
} from '../src/ui/sensitivity-panel.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');

function readRepo(rel) {
  return readFileSync(join(ROOT, rel), 'utf-8');
}

// Parse CSS custom properties from a theme block (mirrors scripts/check.js).
function parseThemeVars(css, selectorRegex) {
  const match = css.match(selectorRegex);
  if (!match) return null;
  const vars = {};
  const varRegex = /--([a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{6})/g;
  let m;
  while ((m = varRegex.exec(match[1])) !== null) {
    vars[m[1]] = m[2];
  }
  return vars;
}

// ============================================================================
// BLOCKER 1: wqBaseMinutes GUARDED AGAINST INFINITY
// ============================================================================

describe('Blocker 1: Unstable ER Queue Metrics Never Render Infinity', () => {
  test('numDoctors = 3 at default arrival rate makes rho_base = 1 (unstable)', () => {
    const result = runERSimulation({ numDoctors: 3 });
    assert.equal(result.metrics.rhoBase, 1.0);
    assert.equal(result.metrics.wqBaseMinutes, null);
    assert.equal(result.metrics.wqBaseStatus, 'unstable');
  });

  test('arrivalRate >= 2 * numDoctors also guards cleanly', () => {
    const result = runERSimulation({ baseArrivalRate: 8.0, numDoctors: 3 });
    assert.ok(result.metrics.rhoBase > 1);
    assert.equal(result.metrics.wqBaseMinutes, null);
    assert.equal(result.metrics.wqBaseStatus, 'unstable');
  });

  test('default ER params stay stable with a finite wqBaseMinutes', () => {
    const result = runERSimulation();
    assert.ok(result.metrics.rhoBase < 1);
    assert.equal(typeof result.metrics.wqBaseMinutes, 'number');
    assert.ok(isFinite(result.metrics.wqBaseMinutes));
    assert.equal(result.metrics.wqBaseStatus, 'stable');
  });

  test('no metric number is non-finite under unstable staffing', () => {
    const result = runERSimulation({ numDoctors: 3 });
    const checkMetrics = (metrics, label) => {
      for (const [key, val] of Object.entries(metrics)) {
        if (typeof val === 'number') {
          assert.ok(isFinite(val), `${label}.${key} = ${val} must be finite`);
        } else if (val === null) {
          assert.ok(
            key === 'wqBaseMinutes' || key === 'wqSurgeMinutes' || key === 'steadyStateEquilibriumError',
            `${label}.${key} unexpectedly null`
          );
        }
      }
    };
    checkMetrics(result.metrics, 'root');
    for (const pol of result.policies) checkMetrics(pol.metrics, pol.id);
  });

  test('Markdown brief renders an explicit unstable status, never Infinity or NaN', () => {
    const result = runERSimulation({ numDoctors: 3 });
    const md = generateDecisionBrief(result, null, null);
    assert.ok(md.includes('Unstable (utilization >= 1)'));
    assert.ok(md.includes('| Wq Base Status | unstable |'));
    assert.ok(!md.includes('Infinity'));
    assert.ok(!md.includes('NaN'));
  });

  test('JSON export uses null plus an explicit status string, never Infinity', () => {
    const result = runERSimulation({ numDoctors: 3 });
    const json = createJsonExport({
      model: 'er-surge',
      params: result.params,
      metrics: result.metrics,
      recommendation: result.recommendation,
      policies: result.policies,
    });
    assert.ok(!json.includes('Infinity'));
    const parsed = JSON.parse(json);
    assert.equal(parsed.metrics.wqBaseMinutes, null);
    assert.equal(parsed.metrics.wqBaseStatus, 'unstable');
    assert.equal(parsed.version, '8.0.0');
  });

  test('JSON sanitizer converts any stray non-finite number to null', () => {
    const json = createJsonExport({ a: Infinity, b: -Infinity, c: NaN, d: [Infinity, 1], e: { f: NaN } });
    assert.ok(!json.includes('Infinity'));
    assert.ok(!json.includes('NaN'));
    const parsed = JSON.parse(json);
    assert.equal(parsed.a, null);
    assert.equal(parsed.b, null);
    assert.equal(parsed.c, null);
    assert.deepEqual(parsed.d, [null, 1]);
    assert.equal(parsed.e.f, null);
  });

  test('app.js renders the explicit unstable status in the Key Metrics card', () => {
    const app = readRepo('src/ui/app.js');
    assert.ok(app.includes('Unstable (utilization >= 1)'));
    assert.ok(app.includes('wqBaseMinutes'));
    assert.ok(app.includes('wqSurgeMinutes'));
  });
});

// ============================================================================
// BLOCKER 2: FLIP TRANSITION DIRECTION AGREES EVERYWHERE
// ============================================================================

describe('Blocker 2: formatFlipTransition Direction Order', () => {
  const flip = {
    value: 3,
    fromPolicy: 'a',
    fromPolicyName: 'Policy A',
    toPolicy: 'b',
    toPolicyName: 'Policy B',
  };

  test('drops below (current value above the flip) reverses the stored order', () => {
    const ft = { parameter: 'rate', units: 'ratio', currentValue: 5 };
    const formatted = formatFlipTransition(flip, ft, '$/day');
    assert.equal(formatted.direction, 'drops below');
    assert.equal(formatted.text, 'rate drops below 3.0000 ratio: Policy B -> Policy A');
  });

  test('rises above (current value below the flip) keeps the stored order', () => {
    const ft = { parameter: 'rate', units: 'ratio', currentValue: 1 };
    const formatted = formatFlipTransition(flip, ft, '$/day');
    assert.equal(formatted.direction, 'rises above');
    assert.equal(formatted.text, 'rate rises above 3.0000 ratio: Policy A -> Policy B');
  });

  test('ER defaults: Decision Card transition agrees with the verdict banner', () => {
    const result = runERSimulation();
    const ft = findFlipThreshold(
      runERSimulation, ER_DEFAULTS, 'surgeMultiplier', 1.0, 3.0, 1e-6,
      { steps: 80, units: 'x baseline' }
    );
    const primary = ft.primaryFlip;
    assert.equal(primary.value.toFixed(4), '1.4936');

    const formatted = formatFlipTransition(primary, ft, '$/day');
    assert.equal(formatted.direction, 'drops below');
    // Current policy (above threshold) -> below-threshold policy
    assert.ok(formatted.text.includes('Divert Non-Emergency -> Status Quo'));

    const verdict = buildVerdict(result, { flipThreshold: ft }, { benefitUnits: '$/day' });
    assert.ok(verdict.includes('flips to Status Quo when surgeMultiplier drops below 1.4936'));
    // The banner's flip target is the card text's destination policy
    assert.ok(formatted.text.endsWith('-> Status Quo'));
  });

  test('ER upper flip reads rises above with the correct order', () => {
    const ft = findFlipThreshold(
      runERSimulation, ER_DEFAULTS, 'surgeMultiplier', 1.0, 3.0, 1e-6,
      { steps: 80, units: 'x baseline' }
    );
    const upper = ft.flips[1];
    assert.equal(upper.value.toFixed(4), '2.8004');
    const formatted = formatFlipTransition(upper, ft, '$/day');
    assert.equal(formatted.direction, 'rises above');
    assert.ok(formatted.text.includes('Divert Non-Emergency -> Hire Extra Staff'));
  });

  test('bike-share defaults: card and banner agree on rises above', () => {
    const result = runBikeShareSimulation();
    const ft = findFlipThreshold(
      runBikeShareSimulation, BIKE_SHARE_DEFAULTS, 'returnRate', 0.3, 1.2, 1e-6,
      { steps: 80, units: 'return ratio' }
    );
    const formatted = formatFlipTransition(ft.primaryFlip, ft, '$/day');
    assert.equal(formatted.direction, 'rises above');
    assert.ok(formatted.text.includes('Targeted Rebalancing -> Status Quo'));

    const verdict = buildVerdict(result, { flipThreshold: ft }, { benefitUnits: '$/day' });
    assert.ok(verdict.includes('flips to Status Quo when returnRate rises above 0.8614'));
  });

  test('Markdown brief annotates below/above instead of an ambiguous arrow', () => {
    const result = runERSimulation();
    const ft = findFlipThreshold(
      runERSimulation, ER_DEFAULTS, 'surgeMultiplier', 1.0, 3.0, 1e-6,
      { steps: 80, units: 'x baseline' }
    );
    const md = generateDecisionBrief(result, { flipThreshold: ft }, null);
    assert.ok(md.includes('**Status Quo** below, **Divert Non-Emergency** above'));
    assert.ok(md.includes('transition as surgeMultiplier increases'));
  });
});

// ============================================================================
// BLOCKER 3: SENSITIVITY TAB STATE SEPARATION
// ============================================================================

describe('Blocker 3: Quick Payload and Full Tab Payload Stay Separate', () => {
  test('quick payload deliberately lacks frontier and paramRanges', () => {
    const quick = computeQuickSensitivity('bike-share', runBikeShareSimulation, { ...BIKE_SHARE_DEFAULTS });
    assert.ok(quick.tornado);
    assert.ok(quick.flipThreshold);
    assert.ok(quick.monteCarlo);
    assert.equal(quick.paramRanges, undefined);
    assert.equal(quick.frontier, undefined);
  });

  test('full payload carries frontier, paramRanges, and axis names', () => {
    const full = computeFullSensitivity('bike-share', runBikeShareSimulation, { ...BIKE_SHARE_DEFAULTS });
    assert.ok(full.tornado);
    assert.ok(full.frontier);
    assert.ok(full.monteCarlo);
    assert.ok(full.flipThreshold);
    assert.ok(full.paramRanges);
    assert.equal(full.frontierParam1, 'returnRate');
    assert.equal(full.frontierParam2, 'rebalancingCostPerBike');
    assert.equal(full.stale, false);
    assert.deepEqual(full.paramsSnapshot, { ...BIKE_SHARE_DEFAULTS });
  });

  test('params snapshot lets the app detect real parameter changes only', () => {
    const full = computeFullSensitivity('er-surge', runERSimulation, { ...ER_DEFAULTS });
    // Identical params: no staleness
    assert.equal(JSON.stringify({ ...ER_DEFAULTS }), JSON.stringify(full.paramsSnapshot));
    // Slider override: staleness detectable
    const moved = { ...ER_DEFAULTS, numDoctors: 3 };
    assert.notEqual(JSON.stringify(moved), JSON.stringify(full.paramsSnapshot));
  });

  test('reviewer repro: quick re-run after slider move cannot clobber the tab payload', () => {
    const full = computeFullSensitivity('bike-share', runBikeShareSimulation, { ...BIKE_SHARE_DEFAULTS });
    const paramRangesBefore = full.paramRanges;
    const frontierBefore = full.frontier;

    // Decision tab re-runs on a slider move (returnRate override)
    const merged = { ...BIKE_SHARE_DEFAULTS, returnRate: 1.0 };
    const quick = computeQuickSensitivity('bike-share', runBikeShareSimulation, merged);

    // The tab payload is a separate object and is untouched
    assert.equal(full.paramRanges, paramRangesBefore);
    assert.equal(full.frontier, frontierBefore);
    assert.notEqual(quick, full);

    // The frontier Update path still works from the tab payload's ranges
    const frontier = computeFrontierUpdate(
      runBikeShareSimulation, merged, full.paramRanges, 'returnRate', 'rebalancingCostPerBike'
    );
    assert.ok(frontier);
    assert.equal(frontier.grid.length, 16);
    assert.equal(frontier.grid[0].length, 16);
  });

  test('recompute uses the active merged parameters (slider overrides)', () => {
    const merged = { ...BIKE_SHARE_DEFAULTS, returnRate: 1.0 };
    const full = computeFullSensitivity('bike-share', runBikeShareSimulation, merged);
    assert.equal(full.flipThreshold.currentValue, 1.0);
    // At returnRate 1.0 the recommendation differs from the 0.85 baseline
    const baseline = computeFullSensitivity('bike-share', runBikeShareSimulation, { ...BIKE_SHARE_DEFAULTS });
    assert.equal(baseline.flipThreshold.currentValue, 0.85);
    assert.notEqual(
      full.monteCarlo.flipProbability,
      baseline.monteCarlo.flipProbability
    );
  });

  test('frontier update with an unknown param returns null instead of crashing', () => {
    const full = computeFullSensitivity('er-surge', runERSimulation, { ...ER_DEFAULTS });
    assert.equal(
      computeFrontierUpdate(runERSimulation, { ...ER_DEFAULTS }, full.paramRanges, 'bogusParam', 'numDoctors'),
      null
    );
    assert.equal(
      computeFrontierUpdate(runERSimulation, { ...ER_DEFAULTS }, undefined, 'surgeMultiplier', 'numDoctors'),
      null
    );
    assert.equal(
      computeFrontierUpdate(runERSimulation, { ...ER_DEFAULTS }, null, 'surgeMultiplier', 'numDoctors'),
      null
    );
  });

  test('ER full payload recomputes cleanly with merged slider params', () => {
    const merged = { ...ER_DEFAULTS, numDoctors: 5 };
    const full = computeFullSensitivity('er-surge', runERSimulation, merged);
    assert.equal(full.flipThreshold.currentValue, 1.6);
    assert.ok(full.paramRanges.numDoctors);
    const frontier = computeFrontierUpdate(
      runERSimulation, merged, full.paramRanges, 'surgeMultiplier', 'numDoctors'
    );
    assert.ok(frontier);
  });

  test('every scenario config wires flip search to frontier axis 1', () => {
    for (const [modelId, cfg] of Object.entries(SENSITIVITY_CONFIG)) {
      assert.ok(cfg.paramRanges[cfg.frontierParam1], `${modelId} frontierParam1 missing from paramRanges`);
      assert.ok(cfg.paramRanges[cfg.frontierParam2], `${modelId} frontierParam2 missing from paramRanges`);
      assert.ok(cfg.frontierRange1.min < cfg.frontierRange1.max);
      assert.ok(cfg.frontierRange2.min < cfg.frontierRange2.max);
      assert.ok(cfg.flipUnits.length > 0);
    }
  });

  test('app.js keeps the two payloads in separate state fields', () => {
    const app = readRepo('src/ui/app.js');
    assert.ok(app.includes('sensitivityTabResult'));
    assert.ok(app.includes('computeQuickSensitivity'));
    assert.ok(app.includes('computeFullSensitivity'));
    assert.ok(app.includes('computeFrontierUpdate'));
    assert.ok(app.includes('sensitivity-stale-note'));
    // runSensitivity must not write the quick payload field anymore
    const runSensBody = app.match(/function runSensitivity\(\) \{([\s\S]*?)\n\}/);
    assert.ok(runSensBody, 'runSensitivity found');
    assert.ok(!runSensBody[1].includes('state.sensitivityResult ='), 'runSensitivity must not clobber the quick payload');
  });
});

// ============================================================================
// BLOCKER 4: WCAG AA CHART LABEL CONTRAST IN BOTH THEMES
// ============================================================================

describe('Blocker 4: Chart Label Tokens Meet WCAG AA in Both Themes', () => {
  const css = readRepo('src/ui/styles.css');
  const dark = parseThemeVars(css, /:root\s*\{([\s\S]*?)\}/);
  const light = parseThemeVars(css, /\[data-theme="light"\]\s*\{([\s\S]*?)\}/);
  const LABEL_TOKENS = [
    'chart-label-amber',
    'chart-label-green',
    'chart-label-red',
    'chart-label-blue',
    'chart-label-neutral',
    'chart-label-violet',
    'chart-label-pink',
  ];

  test('both theme blocks define every chart label token and the chart background', () => {
    assert.ok(dark, 'dark theme block found');
    assert.ok(light, 'light theme block found');
    for (const theme of [dark, light]) {
      assert.ok(theme['bg-tertiary'], 'chart background token present');
      for (const token of LABEL_TOKENS) {
        assert.ok(theme[token], `missing --${token}`);
      }
    }
  });

  test('every chart label token scores >= 4.5:1 against the chart background', () => {
    const ratios = {};
    for (const [name, theme] of [['dark', dark], ['light', light]]) {
      for (const token of LABEL_TOKENS) {
        const ratio = contrastRatio(theme[token], theme['bg-tertiary']);
        ratios[`${name}.${token}`] = ratio;
        assert.ok(
          ratio >= 4.5,
          `${name} --${token} on --bg-tertiary = ${ratio.toFixed(2)}:1 (below AA 4.5:1)`
        );
      }
    }
    // Expose the exact computed ratios for the report
    console.log('    chart label contrast ratios:', JSON.stringify(
      Object.fromEntries(Object.entries(ratios).map(([k, v]) => [k, Number(v.toFixed(2))]))
    ));
  });

  test('every mapped series color resolves to a token defined in both themes', () => {
    for (const [color, token] of Object.entries(SERIES_LABEL_TOKENS)) {
      const varName = token.replace(/^--/, '');
      assert.ok(dark[varName], `dark theme missing ${token} for ${color}`);
      assert.ok(light[varName], `light theme missing ${token} for ${color}`);
    }
  });

  test('labelTokenForColor normalizes case and rejects unknown colors', () => {
    assert.equal(labelTokenForColor('#F59E0B'), '--chart-label-amber');
    assert.equal(labelTokenForColor(' #22c55e '), '--chart-label-green');
    assert.equal(labelTokenForColor('#123456'), null);
    assert.equal(labelTokenForColor(null), null);
  });

  test('all POLICY_COLORS and marker colors in app.js have label tokens', () => {
    const app = readRepo('src/ui/app.js');
    const block = app.match(/const POLICY_COLORS = \{([\s\S]*?)\};/);
    assert.ok(block, 'POLICY_COLORS block found');
    const colors = [...block[1].matchAll(/'(#[0-9a-fA-F]{6})'/g)].map((m) => m[1]);
    assert.ok(colors.length >= 5);
    for (const color of colors) {
      assert.ok(labelTokenForColor(color), `no label token for policy color ${color}`);
    }
    // Marker colors used by the hero evidence chart
    for (const marker of ['#ef4444', '#f59e0b']) {
      assert.ok(labelTokenForColor(marker), `no label token for marker color ${marker}`);
    }
  });

  test('in-bar share labels pick a text color with >= 4.5:1 contrast', () => {
    for (const bar of ['#f59e0b', '#22c55e', '#ef4444', '#3b82f6', '#64748b']) {
      const text = pickOnColorText(bar);
      const ratio = contrastRatio(text, bar);
      assert.ok(ratio >= 4.5, `bar ${bar} with ${text} = ${ratio.toFixed(2)}:1`);
    }
  });

  test('charts.js never fills text with raw series colors', () => {
    const charts = readRepo('src/ui/charts.js');
    // The old text-label patterns must be gone (shaded regime rects, heatmap
    // cells, marker lines, and legend swatches legitimately keep raw colors
    // as graphics, not text).
    assert.ok(!charts.includes('fill: reg.color || textColor'), 'regime label must not use raw series color');
    assert.ok(
      !charts.includes("'text-anchor': anchor,\n        fill: color,"),
      'marker label must not use raw series color'
    );
    assert.ok(!charts.includes("fill: '#22c55e'"), 'no hardcoded green text fill');
    assert.ok(!charts.includes("fill: 'white'"), 'no hardcoded white in-bar text fill');
    assert.ok(charts.includes('labelFill('), 'labels resolve through labelFill');
    assert.ok(charts.includes('pickOnColorText('), 'in-bar labels resolve through pickOnColorText');
  });
});

// ============================================================================
// POLISH 5: WALKTHROUGH PRESERVES SLIDER OVERRIDES
// ============================================================================

describe('Polish 5: Walkthrough Preserves Slider Overrides', () => {
  test('walkthrough saves and restores paramOverrides via restoreParams', () => {
    const walkthrough = readRepo('src/ui/walkthrough.js');
    assert.ok(walkthrough.includes('paramOverrides'), 'walkthrough saves overrides');
    assert.ok(walkthrough.includes('ctx.restoreParams'), 'walkthrough restores overrides');
    const app = readRepo('src/ui/app.js');
    assert.ok(app.includes('restoreParams'), 'app provides restoreParams callback');
  });

  test('popover is a body child above the spotlight so buttons stay clickable', () => {
    const walkthrough = readRepo('src/ui/walkthrough.js');
    // The popover must not live inside the dim overlay: the spotlighted
    // target (z-index 1002) would cover the overlay (1000) and swallow
    // clicks on the Next/Done/Exit buttons.
    assert.ok(walkthrough.includes('document.body.appendChild(popover)'), 'popover appended to body');
    assert.ok(!walkthrough.includes('overlay.appendChild(popover)'), 'popover not inside overlay');
    const stopBody = walkthrough.match(/function stop\(\) \{([\s\S]*?)\n  \}/);
    assert.ok(stopBody, 'stop() found');
    assert.ok(stopBody[1].includes('popover.remove()'), 'stop() removes the popover explicitly');
  });
});

// ============================================================================
// POLISH 6: TIE WORDING IN THE VERDICT BANNER
// ============================================================================

describe('Polish 6: Tied Policies Read as a Tie', () => {
  function syntheticResult(aBenefit, bBenefit, units = '$/day') {
    return {
      recommendation: { id: 'a', name: 'Policy A', netBenefit: aBenefit },
      policies: [
        { id: 'a', name: 'Policy A', netBenefit: aBenefit },
        { id: 'b', name: 'Policy B', netBenefit: bBenefit },
      ],
      units: { benefit: units },
      metrics: {},
    };
  }

  test('exact tie reads Tied with a $0.00 difference, never wins language', () => {
    const v = buildVerdict(syntheticResult(100, 100), null, {});
    assert.ok(v.includes('Tied: Policy A and Policy B (difference $0.00/day)'));
    assert.ok(!v.includes('wins right now'));
    assert.ok(!v.includes('leading'));
  });

  test('sub-cent difference (within $0.01) still reads as a tie', () => {
    const v = buildVerdict(syntheticResult(100, 99.996), null, {});
    assert.ok(v.includes('Tied: Policy A and Policy B'));
    assert.ok(v.includes('(difference $0.00/day)'));
  });

  test('difference of $0.02 or more keeps the normal wins language', () => {
    const v = buildVerdict(syntheticResult(100, 99.98), null, {});
    assert.ok(v.includes('Policy A wins right now'));
    assert.ok(v.includes('leading Policy B by $0.02/day'));
    assert.ok(!v.includes('Tied'));
  });

  test('tie wording scales to annual units', () => {
    const v = buildVerdict(syntheticResult(100, 100, '$/year'), null, {});
    assert.ok(v.includes('(difference $0.00/year)'));
  });

  test('all-negative tie reads Tied, not a $0.00 savings claim', () => {
    const v = buildVerdict(syntheticResult(-50, -50), null, {});
    assert.ok(v.includes('Tied: Policy A and Policy B'));
    assert.ok(!v.includes('Lowest daily cost'));
    assert.ok(!v.includes('saves $0.00'));
  });

  test('real default scenarios are unaffected (margins far above one cent)', () => {
    const bike = buildVerdict(runBikeShareSimulation(), null, { benefitUnits: '$/day' });
    assert.ok(bike.includes('wins right now'));
    const er = buildVerdict(runERSimulation(), null, { benefitUnits: '$/day' });
    assert.ok(er.includes('Lowest daily cost'));
    const res = buildVerdict(runReservoirSimulation(), null, { benefitUnits: '$/year' });
    assert.ok(res.includes('wins right now'));
  });
});

// ============================================================================
// POLISH 7: SLIM SCENARIO PARAMETERS PANEL + VERSION SYNC
// ============================================================================

describe('Polish 7 and Version Sync', () => {
  test('Scenario Parameters panel has no helper subtitle line', () => {
    const html = readRepo('index.html');
    const panel = html.match(/id="scenario-params-panel"[\s\S]*?id="scenario-params-grid"/);
    assert.ok(panel, 'scenario params panel found');
    assert.ok(!panel[0].includes('panel-note'), 'no helper note inside the panel');
    assert.ok(!panel[0].includes('What flips the recommendation'), 'helper copy removed');
  });

  test('sensitivity tab carries the stale-analysis notice element', () => {
    const html = readRepo('index.html');
    assert.ok(html.includes('id="sensitivity-stale-note"'));
  });

  test('version strings are synced at 8.0.0 / equilibria-v8', () => {
    const html = readRepo('index.html');
    assert.ok(html.includes('Equilibria v8.0.0'));
    const pkg = JSON.parse(readRepo('package.json'));
    assert.equal(pkg.version, '8.0.0');
    const sw = readRepo('sw.js');
    assert.ok(sw.includes('equilibria-v8'));
    assert.ok(!sw.includes('equilibria-v6'));
    const exportJs = readRepo('src/engine/export.js');
    assert.ok(exportJs.includes("version: '8.0.0'"));
  });

  test('new UI modules contain no em or en dashes', () => {
    for (const rel of [
      'src/ui/format.js',
      'src/ui/chart-contrast.js',
      'src/ui/sensitivity-panel.js',
      'src/ui/app.js',
      'src/ui/charts.js',
      'src/ui/verdict.js',
      'src/ui/walkthrough.js',
      'src/engine/models.js',
      'src/engine/export.js',
      'index.html',
      'sw.js',
    ]) {
      const content = readRepo(rel);
      assert.ok(!content.includes('\u2014'), `${rel} has an em dash`);
      assert.ok(!content.includes('\u2013'), `${rel} has an en dash`);
    }
  });
});
