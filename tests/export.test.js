import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  escapeCsvCell,
  trajectoryToCsv,
  metricsToCsv,
  createJsonExport,
  fnv1aHash,
  verifyJsonDigest,
  generateDecisionBrief,
} from '../src/engine/export.js';
import { runBikeShareSimulation } from '../src/engine/models.js';
import { tornadoSensitivity, monteCarloAnalysis, runFullValidationSuite } from '../src/engine/sensitivity.js';
import { BIKE_SHARE_DEFAULTS } from '../src/engine/models.js';

// ============================================================================
// CSV ESCAPING TESTS
// ============================================================================

describe('escapeCsvCell', () => {
  test('plain numbers pass through', () => {
    assert.equal(escapeCsvCell(42), '42');
    assert.equal(escapeCsvCell(3.14), '3.14');
    assert.equal(escapeCsvCell(0), '0');
  });

  test('plain strings pass through', () => {
    assert.equal(escapeCsvCell('hello'), 'hello');
    assert.equal(escapeCsvCell('world'), 'world');
  });

  test('null and undefined become empty string', () => {
    assert.equal(escapeCsvCell(null), '');
    assert.equal(escapeCsvCell(undefined), '');
  });

  test('formula injection: = prefix is escaped', () => {
    assert.equal(escapeCsvCell('=SUM(A1:A10)'), "'=SUM(A1:A10)");
  });

  test('formula injection: + prefix is escaped', () => {
    assert.equal(escapeCsvCell('+cmd'), "'+cmd");
  });

  test('formula injection: - prefix is escaped', () => {
    assert.equal(escapeCsvCell('-2+3'), "'-2+3");
  });

  test('formula injection: @ prefix is escaped', () => {
    assert.equal(escapeCsvCell('@SUMMARY'), "'@SUMMARY");
  });

  test('formula injection: tab prefix is escaped', () => {
    assert.equal(escapeCsvCell('\tmalicious'), "'\tmalicious");
  });

  test('formula injection: CR prefix is escaped', () => {
    assert.equal(escapeCsvCell('\rmalicious'), "'\rmalicious");
  });

  test('strings with commas are quoted', () => {
    assert.equal(escapeCsvCell('hello, world'), '"hello, world"');
  });

  test('strings with quotes are escaped and quoted', () => {
    assert.equal(escapeCsvCell('say "hello"'), '"say ""hello"""');
  });

  test('strings with newlines are quoted', () => {
    const result = escapeCsvCell('line1\nline2');
    assert.ok(result.startsWith('"') && result.endsWith('"'));
  });

  test('negative numbers are escaped (start with -)', () => {
    // Negative numbers start with -, which triggers formula injection protection
    const result = escapeCsvCell(-42);
    assert.equal(result, "'-42");
  });

  test('booleans are converted to strings', () => {
    assert.equal(escapeCsvCell(true), 'true');
    assert.equal(escapeCsvCell(false), 'false');
  });

  test('empty string passes through', () => {
    assert.equal(escapeCsvCell(''), '');
  });
});

// ============================================================================
// TRAJECTORY TO CSV TESTS
// ============================================================================

describe('trajectoryToCsv', () => {
  test('produces header row', () => {
    const trajectory = { t: [0, 1], y: [[10], [20]] };
    const csv = trajectoryToCsv(trajectory, ['bikes']);
    const lines = csv.split('\n');
    assert.equal(lines[0], 'time,bikes');
  });

  test('produces correct number of rows', () => {
    const trajectory = { t: [0, 1, 2], y: [[10], [20], [30]] };
    const csv = trajectoryToCsv(trajectory, ['bikes']);
    const lines = csv.split('\n');
    assert.equal(lines.length, 4); // header + 3 data rows
  });

  test('data rows have correct values', () => {
    const trajectory = { t: [0, 0.5], y: [[10, 20], [15, 25]] };
    const csv = trajectoryToCsv(trajectory, ['a', 'b']);
    const lines = csv.split('\n');
    assert.equal(lines[1], '0,10,20');
    assert.equal(lines[2], '0.5,15,25');
  });

  test('multi-dimensional state works', () => {
    const trajectory = { t: [0], y: [[1, 2, 3, 4, 5]] };
    const csv = trajectoryToCsv(trajectory, ['s1', 's2', 's3', 's4', 's5']);
    const lines = csv.split('\n');
    assert.equal(lines[0], 'time,s1,s2,s3,s4,s5');
  });

  test('empty trajectory produces header only', () => {
    const trajectory = { t: [], y: [] };
    const csv = trajectoryToCsv(trajectory, ['x']);
    assert.equal(csv, 'time,x');
  });
});

// ============================================================================
// METRICS TO CSV TESTS
// ============================================================================

describe('metricsToCsv', () => {
  test('produces header row', () => {
    const csv = metricsToCsv({ a: 1, b: 2 });
    const lines = csv.split('\n');
    assert.equal(lines[0], 'metric,value');
  });

  test('flattens simple key-value pairs', () => {
    const csv = metricsToCsv({ foo: 42, bar: 'hello' });
    assert.ok(csv.includes('foo,42'));
    assert.ok(csv.includes('bar,hello'));
  });

  test('flattens nested objects one level', () => {
    const csv = metricsToCsv({ outer: { inner: 42 } });
    assert.ok(csv.includes('outer.inner,42'));
  });

  test('prefix is applied', () => {
    const csv = metricsToCsv({ a: 1 }, 'pre.');
    assert.ok(csv.includes('pre.a,1'));
  });

  test('skips array values', () => {
    const csv = metricsToCsv({ arr: [1, 2, 3], val: 42 });
    assert.ok(!csv.includes('arr'));
    assert.ok(csv.includes('val,42'));
  });
});

// ============================================================================
// FNV-1A HASH TESTS
// ============================================================================

describe('fnv1aHash', () => {
  test('produces 8-character hex string', () => {
    const hash = fnv1aHash('hello');
    assert.equal(hash.length, 8);
    assert.ok(/^[0-9a-f]{8}$/.test(hash));
  });

  test('same input produces same hash', () => {
    assert.equal(fnv1aHash('test'), fnv1aHash('test'));
  });

  test('different inputs produce different hashes', () => {
    assert.notEqual(fnv1aHash('hello'), fnv1aHash('world'));
  });

  test('empty string produces valid hash', () => {
    const hash = fnv1aHash('');
    assert.equal(hash.length, 8);
  });

  test('hash is deterministic', () => {
    const input = 'The quick brown fox jumps over the lazy dog';
    const h1 = fnv1aHash(input);
    const h2 = fnv1aHash(input);
    const h3 = fnv1aHash(input);
    assert.equal(h1, h2);
    assert.equal(h2, h3);
  });
});

// ============================================================================
// JSON EXPORT TESTS
// ============================================================================

describe('createJsonExport', () => {
  test('produces valid JSON', () => {
    const json = createJsonExport({ foo: 'bar' });
    const parsed = JSON.parse(json);
    assert.equal(parsed.foo, 'bar');
  });

  test('includes format and version', () => {
    const json = createJsonExport({});
    const parsed = JSON.parse(json);
    assert.equal(parsed.format, 'equilibria-state');
    assert.equal(parsed.version, '6.0.0');
  });

  test('includes timestamp', () => {
    const json = createJsonExport({});
    const parsed = JSON.parse(json);
    assert.ok(parsed.timestamp);
    assert.ok(!isNaN(Date.parse(parsed.timestamp)));
  });

  test('includes digest', () => {
    const json = createJsonExport({ data: 42 });
    const parsed = JSON.parse(json);
    assert.ok(parsed._digest);
    assert.equal(parsed._digest.length, 8);
  });

  test('preserves input data', () => {
    const json = createJsonExport({ model: 'test', value: 123 });
    const parsed = JSON.parse(json);
    assert.equal(parsed.model, 'test');
    assert.equal(parsed.value, 123);
  });
});

describe('verifyJsonDigest', () => {
  test('valid export verifies successfully', () => {
    const json = createJsonExport({ foo: 'bar', value: 42 });
    assert.ok(verifyJsonDigest(json));
  });

  test('tampered data fails verification', () => {
    const json = createJsonExport({ foo: 'bar' });
    const parsed = JSON.parse(json);
    parsed.foo = 'tampered';
    const tampered = JSON.stringify(parsed);
    assert.ok(!verifyJsonDigest(tampered));
  });

  test('invalid JSON returns false', () => {
    assert.ok(!verifyJsonDigest('not valid json'));
  });

  test('missing digest returns false', () => {
    const json = JSON.stringify({ foo: 'bar' });
    assert.ok(!verifyJsonDigest(json));
  });
});

// ============================================================================
// DECISION BRIEF TESTS
// ============================================================================

describe('generateDecisionBrief', () => {
  const modelResult = runBikeShareSimulation();
  const sensitivityResult = {
    tornado: tornadoSensitivity(
      runBikeShareSimulation,
      { ...BIKE_SHARE_DEFAULTS },
      { returnRate: { low: 0.5, high: 1.0 }, lostTripPenalty: { low: 1, high: 5 } },
      'metrics.netBenefitPerDay'
    ),
    monteCarlo: monteCarloAnalysis(
      runBikeShareSimulation,
      { ...BIKE_SHARE_DEFAULTS },
      { returnRate: { type: 'uniform', low: 0.6, high: 1.0 } },
      'metrics.netBenefitPerDay',
      50,
      42
    ),
    flipThreshold: { threshold: 0.833, lowPolicy: 'status-quo', highPolicy: 'targeted-rebalancing', noFlip: false },
  };
  const validationResult = runFullValidationSuite();

  test('produces non-empty markdown', () => {
    const md = generateDecisionBrief(modelResult, sensitivityResult, validationResult);
    assert.ok(md.length > 500);
  });

  test('includes title', () => {
    const md = generateDecisionBrief(modelResult, sensitivityResult, validationResult);
    assert.ok(md.includes('# Equilibria Decision Evidence Brief'));
  });

  test('includes model name', () => {
    const md = generateDecisionBrief(modelResult, sensitivityResult, validationResult);
    assert.ok(md.includes('bike-share'));
  });

  test('includes Decision Card section', () => {
    const md = generateDecisionBrief(modelResult, sensitivityResult, validationResult);
    assert.ok(md.includes('## Decision Card'));
  });

  test('includes recommended policy', () => {
    const md = generateDecisionBrief(modelResult, sensitivityResult, validationResult);
    assert.ok(md.includes(modelResult.recommendation.name));
  });

  test('includes Key Metrics section', () => {
    const md = generateDecisionBrief(modelResult, sensitivityResult, validationResult);
    assert.ok(md.includes('## Key Metrics'));
  });

  test('includes Policy Comparison section', () => {
    const md = generateDecisionBrief(modelResult, sensitivityResult, validationResult);
    assert.ok(md.includes('## Policy Comparison'));
  });

  test('includes Sensitivity Analysis section when provided', () => {
    const md = generateDecisionBrief(modelResult, sensitivityResult, validationResult);
    assert.ok(md.includes('## Sensitivity Analysis'));
  });

  test('includes Monte Carlo section when provided', () => {
    const md = generateDecisionBrief(modelResult, sensitivityResult, validationResult);
    assert.ok(md.includes('## Monte Carlo Stability'));
  });

  test('includes flip threshold when provided', () => {
    const md = generateDecisionBrief(modelResult, sensitivityResult, validationResult);
    assert.ok(md.includes('## Decision Flip Threshold'));
  });

  test('includes Validation Summary when provided', () => {
    const md = generateDecisionBrief(modelResult, sensitivityResult, validationResult);
    assert.ok(md.includes('## Validation Summary'));
  });

  test('includes What Would Change section', () => {
    const md = generateDecisionBrief(modelResult, sensitivityResult, validationResult);
    assert.ok(md.includes('## What Would Change This Recommendation?'));
  });

  test('includes Assumptions section', () => {
    const md = generateDecisionBrief(modelResult, sensitivityResult, validationResult);
    assert.ok(md.includes('## Assumptions & Limitations'));
  });

  test('includes model-name-free AI disclosure', () => {
    const md = generateDecisionBrief(modelResult, sensitivityResult, validationResult);
    assert.ok(md.includes('AI coding assistants'));
  });

  test('marks recommended policy in table', () => {
    const md = generateDecisionBrief(modelResult, sensitivityResult, validationResult);
    assert.ok(md.includes('(RECOMMENDED)'));
  });

  test('works with minimal inputs', () => {
    const md = generateDecisionBrief(modelResult, null, null);
    assert.ok(md.includes('# Equilibria Decision Evidence Brief'));
    assert.ok(md.includes('## Decision Card'));
  });

  test('handles noFlip threshold', () => {
    const sensNoFlip = {
      ...sensitivityResult,
      flipThreshold: { threshold: null, lowPolicy: 'status-quo', highPolicy: 'status-quo', noFlip: true },
    };
    const md = generateDecisionBrief(modelResult, sensNoFlip, validationResult);
    assert.ok(md.includes('No flip detected'));
  });

  test('no em dashes in output', () => {
    const md = generateDecisionBrief(modelResult, sensitivityResult, validationResult);
    assert.ok(!md.includes('\u2014'), 'Contains em dash');
    assert.ok(!md.includes('\u2013'), 'Contains en dash');
  });

  test('includes explicit $/day units and structured multi-flip transitions', () => {
    const structuredSens = {
      ...sensitivityResult,
      flipThreshold: {
        parameter: 'surgeMultiplier',
        units: 'x baseline',
        benefitUnits: '$/day',
        noFlip: false,
        threshold: 1.4936,
        flips: [
          { value: 1.4936, fromPolicy: 'status-quo', fromPolicyName: 'Status Quo', toPolicy: 'divert-non-emergency', toPolicyName: 'Divert Non-Emergency', marginAtFlip: 121.22 },
          { value: 2.8004, fromPolicy: 'divert-non-emergency', fromPolicyName: 'Divert Non-Emergency', toPolicy: 'extra-staff', toPolicyName: 'Hire Extra Staff', marginAtFlip: 260.0 },
        ],
      },
    };
    const md = generateDecisionBrief(modelResult, structuredSens, validationResult);
    assert.ok(md.includes('$/day'));
    assert.ok(md.includes('Status Quo'));
    assert.ok(md.includes('Divert Non-Emergency'));
    assert.ok(md.includes('Hire Extra Staff'));
    assert.ok(md.includes('1.4936'));
    assert.ok(md.includes('2.8004'));
  });
});
