import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { runBikeShareSimulation, runERSimulation, runReservoirSimulation } from '../src/engine/models.js';
import { runFullValidationSuite, monteCarloAnalysis } from '../src/engine/sensitivity.js';
import { createJsonExport, verifyJsonDigest, generateDecisionBrief } from '../src/engine/export.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');

// ============================================================================
// FILE EXISTENCE TESTS
// ============================================================================

describe('Project Files', () => {
  test('index.html exists', () => {
    assert.ok(existsSync(join(ROOT, 'index.html')));
  });

  test('sw.js exists', () => {
    assert.ok(existsSync(join(ROOT, 'sw.js')));
  });

  test('.nojekyll exists and is 0 bytes', () => {
    const path = join(ROOT, '.nojekyll');
    assert.ok(existsSync(path));
    assert.equal(statSync(path).size, 0);
  });

  test('LICENSE exists', () => {
    assert.ok(existsSync(join(ROOT, 'LICENSE')));
  });

  test('package.json exists', () => {
    assert.ok(existsSync(join(ROOT, 'package.json')));
  });

  test('README.md exists', () => {
    assert.ok(existsSync(join(ROOT, 'README.md')));
  });

  test('DEVPOST_SUBMISSION_PACK.md exists', () => {
    assert.ok(existsSync(join(ROOT, 'DEVPOST_SUBMISSION_PACK.md')));
  });

  test('src/engine/ode.js exists', () => {
    assert.ok(existsSync(join(ROOT, 'src/engine/ode.js')));
  });

  test('src/engine/models.js exists', () => {
    assert.ok(existsSync(join(ROOT, 'src/engine/models.js')));
  });

  test('src/engine/sensitivity.js exists', () => {
    assert.ok(existsSync(join(ROOT, 'src/engine/sensitivity.js')));
  });

  test('src/engine/export.js exists', () => {
    assert.ok(existsSync(join(ROOT, 'src/engine/export.js')));
  });

  test('src/ui/app.js exists', () => {
    assert.ok(existsSync(join(ROOT, 'src/ui/app.js')));
  });

  test('src/ui/charts.js exists', () => {
    assert.ok(existsSync(join(ROOT, 'src/ui/charts.js')));
  });

  test('src/ui/styles.css exists', () => {
    assert.ok(existsSync(join(ROOT, 'src/ui/styles.css')));
  });
});

// ============================================================================
// NO EXTERNAL URL TESTS
// ============================================================================

describe('Zero External URLs', () => {
  const filesToCheck = [
    'index.html',
    'sw.js',
    'src/ui/app.js',
    'src/ui/charts.js',
    'src/ui/styles.css',
    'src/engine/ode.js',
    'src/engine/models.js',
    'src/engine/sensitivity.js',
    'src/engine/export.js',
  ];

  for (const file of filesToCheck) {
    test(`${file} has no external http(s) URLs`, () => {
      const content = readFileSync(join(ROOT, file), 'utf-8');
      // Allow SVG namespace and localhost/relative
      const externalUrls = content.match(/https?:\/\/(?!www\.w3\.org|localhost|127\.0\.0\.1)[^\s"'<>)]+/g);
      assert.ok(!externalUrls, `Found external URLs: ${externalUrls}`);
    });
  }

  test('index.html has no CDN references', () => {
    const content = readFileSync(join(ROOT, 'index.html'), 'utf-8');
    const cdnPatterns = ['cdn.', 'unpkg', 'jsdelivr', 'cdnjs', 'googleapis'];
    for (const pattern of cdnPatterns) {
      assert.ok(!content.includes(pattern), `Found CDN reference: ${pattern}`);
    }
  });
});

// ============================================================================
// NO MATH.RANDOM TESTS
// ============================================================================

describe('Zero unseeded Math.random', () => {
  const filesToCheck = [
    'src/engine/ode.js',
    'src/engine/models.js',
    'src/engine/sensitivity.js',
    'src/engine/export.js',
    'src/ui/app.js',
    'src/ui/charts.js',
    'sw.js',
  ];

  // Build pattern dynamically to avoid self-detection
  const randomPattern = 'Math' + '.random(';

  for (const file of filesToCheck) {
    test(`${file} has no unseeded Math.random`, () => {
      const content = readFileSync(join(ROOT, file), 'utf-8');
      // Check for actual unseeded random calls (with opening paren), not comments
      assert.ok(!content.includes(randomPattern), 'Found unseeded random call');
    });
  }
});

// ============================================================================
// NO EM/EN DASH TESTS
// ============================================================================

describe('Zero Em/En Dashes in Docs', () => {
  test('README.md has no em dashes', () => {
    const content = readFileSync(join(ROOT, 'README.md'), 'utf-8');
    assert.ok(!content.includes('\u2014'), 'Found em dash');
    assert.ok(!content.includes('\u2013'), 'Found en dash');
  });

  test('DEVPOST_SUBMISSION_PACK.md has no em dashes', () => {
    const content = readFileSync(join(ROOT, 'DEVPOST_SUBMISSION_PACK.md'), 'utf-8');
    assert.ok(!content.includes('\u2014'), 'Found em dash');
    assert.ok(!content.includes('\u2013'), 'Found en dash');
  });
});

// ============================================================================
// NO PERSONAL DETAILS TESTS
// ============================================================================

describe('Zero Personal Details', () => {
  const filesToCheck = [
    'README.md',
    'DEVPOST_SUBMISSION_PACK.md',
    'index.html',
    'src/ui/app.js',
    'src/engine/ode.js',
    'src/engine/models.js',
    'src/engine/sensitivity.js',
    'src/engine/export.js',
    'package.json',
    'sw.js',
  ];

  // Build pattern dynamically to avoid self-detection
  const userPathPattern = '/Us' + 'ers/';

  for (const file of filesToCheck) {
    test(`${file} has no absolute user paths`, () => {
      const content = readFileSync(join(ROOT, file), 'utf-8');
      assert.ok(!content.includes(userPathPattern), 'Found absolute user path');
    });
  }
});

// ============================================================================
// SERVICE WORKER TESTS
// ============================================================================

describe('Service Worker', () => {
  const swContent = readFileSync(join(ROOT, 'sw.js'), 'utf-8');

  test('uses cache name equilibria-v10', () => {
    assert.ok(swContent.includes('equilibria-v10'));
  });

  test('cleanup is prefix-scoped', () => {
    assert.ok(swContent.includes("startsWith('equilibria-')") ||
              swContent.includes('startsWith(CACHE_PREFIX)'));
  });

  test('does not delete non-prefixed caches', () => {
    // The filter should check startsWith before deleting
    assert.ok(swContent.includes('CACHE_PREFIX') || swContent.includes("'equilibria-'"));
  });

  test('has install event listener', () => {
    assert.ok(swContent.includes("addEventListener('install'"));
  });

  test('has activate event listener', () => {
    assert.ok(swContent.includes("addEventListener('activate'"));
  });

  test('has fetch event listener', () => {
    assert.ok(swContent.includes("addEventListener('fetch'"));
  });
});

// ============================================================================
// LICENSE TESTS
// ============================================================================

describe('License', () => {
  const licenseContent = readFileSync(join(ROOT, 'LICENSE'), 'utf-8');

  test('is MIT license', () => {
    assert.ok(licenseContent.includes('MIT License'));
  });

  test('copyright is 2026 draarivpatel-ui', () => {
    assert.ok(licenseContent.includes('2026 draarivpatel-ui'));
  });
});

// ============================================================================
// PACKAGE.JSON TESTS
// ============================================================================

describe('Package.json', () => {
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf-8'));

  test('has type: module', () => {
    assert.equal(pkg.type, 'module');
  });

  test('has test script using node --test', () => {
    assert.ok(pkg.scripts.test.includes('node --test'));
  });

  test('has check script', () => {
    assert.ok(pkg.scripts.check);
  });

  test('license is MIT', () => {
    assert.equal(pkg.license, 'MIT');
  });

  test('has zero dependencies', () => {
    assert.ok(!pkg.dependencies || Object.keys(pkg.dependencies).length === 0);
  });
});

// ============================================================================
// END-TO-END INTEGRATION TESTS
// ============================================================================

describe('End-to-End: Bike-Share Pipeline', () => {
  test('full pipeline produces consistent results', () => {
    const result = runBikeShareSimulation();
    assert.ok(result.recommendation);
    assert.ok(result.metrics.netBenefitPerDay !== undefined);
    assert.ok(result.policies.length === 3);
  });

  test('JSON export round-trips correctly', () => {
    const result = runBikeShareSimulation();
    const json = createJsonExport({
      model: result.model,
      params: result.params,
      metrics: result.metrics,
      recommendation: result.recommendation,
    });
    assert.ok(verifyJsonDigest(json));
    const parsed = JSON.parse(json);
    assert.equal(parsed.model, 'bike-share');
  });

  test('Markdown brief generates without errors', () => {
    const result = runBikeShareSimulation();
    const validation = runFullValidationSuite();
    const md = generateDecisionBrief(result, null, validation);
    assert.ok(md.length > 200);
    assert.ok(md.includes('bike-share'));
  });

  test('Monte Carlo is deterministic', () => {
    const dist = { returnRate: { type: 'uniform', low: 0.6, high: 1.0 } };
    const r1 = monteCarloAnalysis(runBikeShareSimulation, {}, dist, 'metrics.netBenefitPerDay', 50, 123);
    const r2 = monteCarloAnalysis(runBikeShareSimulation, {}, dist, 'metrics.netBenefitPerDay', 50, 123);
    assert.deepEqual(r1.percentiles, r2.percentiles);
    assert.equal(r1.flipProbability, r2.flipProbability);
  });
});

describe('End-to-End: ER Surge Pipeline', () => {
  test('full pipeline produces consistent results', () => {
    const result = runERSimulation();
    assert.ok(result.recommendation);
    assert.ok(result.metrics.avgWaitMinutes !== undefined);
    assert.ok(result.policies.length === 3);
  });

  test('Erlang-C metrics are consistent', () => {
    const result = runERSimulation();
    assert.ok(result.metrics.erlangCBase >= 0 && result.metrics.erlangCBase <= 1);
    assert.ok(result.metrics.erlangCSurge >= 0 && result.metrics.erlangCSurge <= 1);
  });
});

describe('End-to-End: Reservoir Pipeline', () => {
  test('full pipeline produces consistent results', () => {
    const result = runReservoirSimulation();
    assert.ok(result.recommendation);
    assert.ok(result.metrics.netValue !== undefined);
    assert.ok(result.policies.length === 3);
  });

  test('critical thresholds analysis is present', () => {
    const result = runReservoirSimulation();
    assert.ok(result.metrics.thresholds);
    assert.ok(typeof result.metrics.thresholds.depletionWithdrawal === 'number');
    assert.ok(typeof result.metrics.thresholds.rationingWithdrawal === 'number');
    assert.ok(Array.isArray(result.metrics.equilibria));
  });

  test('minStorage is non-negative', () => {
    const result = runReservoirSimulation();
    assert.ok(result.metrics.minStorage >= 0);
  });
});

describe('End-to-End: Validation Suite', () => {
  test('all validation tests pass', () => {
    const result = runFullValidationSuite();
    assert.ok(result.allPassed);
    assert.equal(result.summary.failed, 0);
  });

  test('convergence orders are approximately 4', () => {
    const result = runFullValidationSuite();
    for (const r of result.results) {
      if (r.convergenceOrder !== undefined) {
        assert.ok(r.convergenceOrder > 3.5 && r.convergenceOrder < 4.5,
          `${r.test} order ${r.convergenceOrder} outside [3.5, 4.5]`);
      }
    }
  });
});

describe('End-to-End: Cross-Model Consistency', () => {
  test('all three models produce recommendations', () => {
    const bike = runBikeShareSimulation();
    const er = runERSimulation();
    const res = runReservoirSimulation();
    assert.ok(bike.recommendation.id);
    assert.ok(er.recommendation.id);
    assert.ok(res.recommendation.id);
  });

  test('all three models produce finite metrics', () => {
    const bike = runBikeShareSimulation();
    const er = runERSimulation();
    const res = runReservoirSimulation();

    for (const [key, val] of Object.entries(bike.metrics)) {
      if (typeof val === 'number') assert.ok(isFinite(val), `bike.${key} = ${val}`);
    }
    for (const [key, val] of Object.entries(er.metrics)) {
      if (typeof val === 'number') assert.ok(isFinite(val), `er.${key} = ${val}`);
    }
    for (const [key, val] of Object.entries(res.metrics)) {
      if (typeof val === 'number') assert.ok(isFinite(val), `res.${key} = ${val}`);
    }
  });

  test('all three models have three policies', () => {
    assert.equal(runBikeShareSimulation().policies.length, 3);
    assert.equal(runERSimulation().policies.length, 3);
    assert.equal(runReservoirSimulation().policies.length, 3);
  });

  test('UI shell includes hero evidence panel and no header tagline', () => {
    const html = readFileSync(join(ROOT, 'index.html'), 'utf-8');
    assert.ok(html.includes('id="hero-evidence-panel"'));
    assert.ok(!html.includes('class="tagline"'));
  });
});
