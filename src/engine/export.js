/**
 * Equilibria Export Engine
 * CSV (with formula-injection escaping), JSON (reproducible state),
 * and Markdown Decision Evidence Brief. Zero dependencies.
 */

/**
 * Escape a CSV cell value to prevent spreadsheet formula injection.
 * Prefix values starting with =, +, -, @, tab, or CR with a single quote.
 */
export function escapeCsvCell(value) {
  if (value === null || value === undefined) return '';
  const str = String(value);

  // Prevent formula injection: =, +, -, @, tab (0x09), CR (0x0D)
  if (/^[=+\-@\t\r]/.test(str)) {
    return "'" + str;
  }

  // Escape double quotes and wrap in quotes if contains comma, quote, or newline
  if (/[",\n\r]/.test(str)) {
    return '"' + str.replace(/"/g, '""') + '"';
  }

  return str;
}

/**
 * Convert trajectory data to CSV string.
 * @param {object} trajectory - { t: number[], y: number[][] }
 * @param {string[]} columnNames - names for state variables
 * @returns {string} CSV content
 */
export function trajectoryToCsv(trajectory, columnNames) {
  const { t, y } = trajectory;
  const headers = ['time', ...columnNames];
  const rows = [headers.map(escapeCsvCell).join(',')];

  for (let i = 0; i < t.length; i++) {
    const row = [t[i], ...y[i]];
    rows.push(row.map(escapeCsvCell).join(','));
  }

  return rows.join('\n');
}

/**
 * Convert metrics object to CSV key-value pairs.
 */
export function metricsToCsv(metrics, prefix = '') {
  const rows = [['metric', 'value']];
  for (const [key, value] of Object.entries(metrics)) {
    if (typeof value === 'number' || typeof value === 'string' || typeof value === 'boolean') {
      rows.push([prefix + key, value]);
    } else if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
      // Flatten nested objects one level
      for (const [k2, v2] of Object.entries(value)) {
        if (typeof v2 === 'number' || typeof v2 === 'string' || typeof v2 === 'boolean') {
          rows.push([prefix + key + '.' + k2, v2]);
        }
      }
    }
  }
  return rows.map(r => r.map(escapeCsvCell).join(',')).join('\n');
}

/**
 * Recursively replace non-finite numbers (Infinity, -Infinity, NaN) with
 * null so JSON exports never silently drop or misrepresent unstable
 * values. The engine reports unstable queue metrics as null plus an
 * explicit status string; this is a defensive net for any other path.
 */
function sanitizeForJson(value) {
  if (typeof value === 'number') return isFinite(value) ? value : null;
  if (Array.isArray(value)) return value.map(sanitizeForJson);
  if (value !== null && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = sanitizeForJson(v);
    return out;
  }
  return value;
}

/**
 * Create a reproducible JSON export with verification digest.
 * @param {object} state - full application state
 * @returns {string} JSON string
 */
export function createJsonExport(state) {
  const exportData = sanitizeForJson({
    format: 'equilibria-state',
    version: '9.0.0',
    timestamp: new Date().toISOString(),
    ...state,
  });

  // Compute simple deterministic digest (FNV-1a hash)
  const jsonStr = JSON.stringify(exportData, null, 2);
  const digest = fnv1aHash(jsonStr);

  return JSON.stringify({
    ...exportData,
    _digest: digest,
  }, null, 2);
}

/**
 * FNV-1a 32-bit hash for verification digest.
 */
export function fnv1aHash(str) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/**
 * Verify a JSON export's digest.
 */
export function verifyJsonDigest(jsonStr) {
  try {
    const data = JSON.parse(jsonStr);
    const { _digest, ...rest } = data;
    const computed = fnv1aHash(JSON.stringify(rest, null, 2));
    return computed === _digest;
  } catch {
    return false;
  }
}

/**
 * Generate a Markdown Decision Evidence Brief.
 * @param {object} modelResult - result from a model simulation
 * @param {object} sensitivityResult - result from sensitivity analysis
 * @param {object} validationResult - result from validation suite
 * @returns {string} Markdown content
 */
export function generateDecisionBrief(modelResult, sensitivityResult, validationResult) {
  const lines = [];
  const m = modelResult.metrics;
  const rec = modelResult.recommendation;

  lines.push('# Equilibria Decision Evidence Brief');
  lines.push('');
  lines.push(`**Model:** ${modelResult.model}`);
  lines.push(`**Generated:** ${new Date().toISOString()}`);
  lines.push('');

  // Decision Card
  const benefitUnits = modelResult.units?.benefit ?? (modelResult.model === 'reservoir' ? '$/year' : '$/day');
  lines.push('## Decision Card');
  lines.push('');
  lines.push(`| Field | Value |`);
  lines.push(`|-------|-------|`);
  lines.push(`| Recommended Policy | ${rec.name} |`);
  lines.push(`| Expected Net Benefit | $${formatNumber(rec.netBenefit)} (${benefitUnits}) |`);

  if (sensitivityResult?.monteCarlo) {
    const stability = (1 - sensitivityResult.monteCarlo.flipProbability) * 100;
    lines.push(`| Decision Stability | ${stability.toFixed(1)}% |`);
  }

  lines.push('');

  // Key Metrics
  lines.push('## Key Metrics');
  lines.push('');
  lines.push('| Metric | Value |');
  lines.push('|--------|-------|');

  // Metrics that are null because the queue is unstable (utilization >= 1)
  // render an explicit status instead of Infinity or a blank cell.
  const UNSTABLE_METRIC_KEYS = new Set(['wqBaseMinutes', 'wqSurgeMinutes']);
  const NA_METRIC_KEYS = new Set(['steadyStateEquilibriumError']);

  for (const [key, value] of Object.entries(m)) {
    if (typeof value === 'number' && !isFinite(value)) {
      lines.push(`| ${formatMetricName(key)} | Unstable (utilization >= 1) |`);
    } else if (typeof value === 'number') {
      lines.push(`| ${formatMetricName(key)} | ${formatNumber(value)} |`);
    } else if (typeof value === 'boolean') {
      lines.push(`| ${formatMetricName(key)} | ${value ? 'Yes' : 'No'} |`);
    } else if (typeof value === 'string') {
      lines.push(`| ${formatMetricName(key)} | ${value} |`);
    } else if (value === null && UNSTABLE_METRIC_KEYS.has(key)) {
      lines.push(`| ${formatMetricName(key)} | Unstable (utilization >= 1) |`);
    } else if (value === null && NA_METRIC_KEYS.has(key)) {
      lines.push(`| ${formatMetricName(key)} | n/a |`);
    }
  }

  lines.push('');

  // Policy Comparison
  lines.push('## Policy Comparison');
  lines.push('');
  lines.push(`| Policy | Description | Net Benefit (${benefitUnits}) | Cost (${benefitUnits}) |`);
  lines.push('|--------|-------------|-------------|------|');
  for (const policy of modelResult.policies) {
    const marker = policy.id === rec.id ? ' **(RECOMMENDED)**' : '';
    lines.push(`| ${policy.name}${marker} | ${policy.description} | $${formatNumber(policy.netBenefit)} | $${formatNumber(policy.cost)} |`);
  }
  lines.push('');

  // Sensitivity Analysis
  if (sensitivityResult?.tornado) {
    lines.push('## Sensitivity Analysis (Tornado)');
    lines.push('');
    lines.push(`Parameters ranked by swing on recommended-policy net benefit (${benefitUnits}):`);
    lines.push('');
    lines.push(`| Rank | Parameter | Swing (${benefitUnits}) | Low Delta | High Delta |`);
    lines.push('|------|-----------|-------|-----------|------------|');
    sensitivityResult.tornado.rankings.forEach((r, i) => {
      lines.push(`| ${i + 1} | ${r.parameter} | ${formatNumber(r.swing)} | ${formatNumber(r.lowDelta)} | ${formatNumber(r.highDelta)} |`);
    });
    lines.push('');
  }

  // Monte Carlo
  if (sensitivityResult?.monteCarlo) {
    const mc = sensitivityResult.monteCarlo;
    lines.push('## Monte Carlo Stability');
    lines.push('');
    lines.push(`- Samples: ${mc.nSamples} (seed: ${mc.seed})`);
    lines.push(`- 5th percentile: $${formatNumber(mc.percentiles.p5)} (${benefitUnits})`);
    lines.push(`- 50th percentile: $${formatNumber(mc.percentiles.p50)} (${benefitUnits})`);
    lines.push(`- 95th percentile: $${formatNumber(mc.percentiles.p95)} (${benefitUnits})`);
    lines.push(`- Recommendation flip probability: ${(mc.flipProbability * 100).toFixed(1)}%`);
    lines.push('');
    lines.push('| Policy | Count | Share |');
    lines.push('|--------|-------|-------|');
    for (const [policy, count] of Object.entries(mc.policyCounts)) {
      const share = (count / mc.nSamples * 100).toFixed(1);
      lines.push(`| ${policy} | ${count} | ${share}% |`);
    }
    lines.push('');
  }

  // Decision Flip Threshold
  if (sensitivityResult?.flipThreshold) {
    const ft = sensitivityResult.flipThreshold;
    const paramLabel = ft.parameter || 'key parameter';
    const paramUnits = ft.units ? ` ${ft.units}` : '';
    const flipBenefitUnits = ft.benefitUnits || benefitUnits;
    lines.push('## Decision Flip Threshold');
    lines.push('');
    if (ft.noFlip) {
      lines.push(`No flip detected: policy remains **${ft.lowPolicy}** across the tested range.`);
    } else if (Array.isArray(ft.flips) && ft.flips.length > 0) {
      lines.push(`Detected ${ft.flips.length} policy transition(s) across **${paramLabel}**:`);
      lines.push('');
      for (const f of ft.flips) {
        const fromName = f.fromPolicyName || f.fromPolicy;
        const toName = f.toPolicyName || f.toPolicy;
        const marginStr = typeof f.marginAtFlip === 'number'
          ? ` (baseline margin at stake: $${formatNumber(f.marginAtFlip)} ${flipBenefitUnits})`
          : '';
        // fromPolicy/toPolicy are stored in increasing-parameter order, so
        // annotate below/above explicitly to keep the brief consistent with
        // the Decision Card and verdict banner direction wording.
        lines.push(`- **${paramLabel} = ${f.value.toFixed(4)}${paramUnits}**: **${fromName}** below, **${toName}** above (transition as ${paramLabel} increases)${marginStr}`);
      }
    } else {
      lines.push(`**Exact flip threshold:** recommendation changes at ${ft.threshold?.toFixed(6)}`);
      lines.push(`- Below threshold: **${ft.lowPolicy}**`);
      lines.push(`- Above threshold: **${ft.highPolicy}**`);
    }
    lines.push('');
  }

  // Validation
  if (validationResult) {
    lines.push('## Validation Summary');
    lines.push('');
    lines.push(`- Total tests: ${validationResult.summary.totalTests}`);
    lines.push(`- Passed: ${validationResult.summary.passed}`);
    lines.push(`- Failed: ${validationResult.summary.failed}`);
    lines.push('');

    for (const r of validationResult.results) {
      if (r.convergenceOrder !== undefined) {
        lines.push(`- **${r.test}**: convergence order ${r.convergenceOrder.toFixed(4)} (expected ~4.0), L-inf error ${r.linfinityError?.toExponential(2) ?? 'N/A'}`);
      }
    }
    lines.push('');
  }

  // What Would Change the Recommendation
  lines.push('## What Would Change This Recommendation?');
  lines.push('');

  if (sensitivityResult?.tornado?.rankings?.length > 0) {
    const top = sensitivityResult.tornado.rankings[0];
    lines.push(`The most influential parameter is **${top.parameter}** (swing: ${formatNumber(top.swing)}).`);
    lines.push('');
  }

  if (sensitivityResult?.flipThreshold && !sensitivityResult.flipThreshold.noFlip) {
    lines.push(`The recommendation flips when the key parameter crosses **${sensitivityResult.flipThreshold.threshold?.toFixed(6)}**.`);
    lines.push('');
  }

  if (sensitivityResult?.monteCarlo) {
    const flipPct = (sensitivityResult.monteCarlo.flipProbability * 100).toFixed(1);
    lines.push(`Across ${sensitivityResult.monteCarlo.nSamples} plausible parameter draws, the recommendation changes in **${flipPct}%** of cases.`);
    lines.push('');
  }

  // Assumptions & Limitations
  lines.push('## Assumptions & Limitations');
  lines.push('');
  lines.push('- Model parameters are estimates and carry uncertainty.');
  lines.push('- Numerical integration uses classical RK4 with verified O(h^4) convergence.');
  lines.push('- Steady-state analytical results (Erlang-C, equilibria) validated against numerical solutions.');
  lines.push('- Monte Carlo uses seeded deterministic sampling (Mulberry32 PRNG) for reproducibility.');
  lines.push('- Real-world deployment requires calibration with observed data.');
  lines.push('');

  // Footer
  lines.push('---');
  lines.push('');
  lines.push('*Generated by Equilibria: zero-dependency offline-first mathematical modeling.*');
  lines.push('*Built with AI coding assistants. Deterministic automated verification.*');

  return lines.join('\n');
}

/**
 * Format a number for display.
 */
function formatNumber(n) {
  if (typeof n !== 'number') return String(n);
  if (Math.abs(n) >= 1e6) return n.toExponential(3);
  if (Math.abs(n) < 0.001 && n !== 0) return n.toExponential(3);
  return n.toLocaleString('en-US', { maximumFractionDigits: 4 });
}

/**
 * Format a metric key name for display.
 */
function formatMetricName(key) {
  return key
    .replace(/([A-Z])/g, ' $1')
    .replace(/^./, s => s.toUpperCase())
    .replace(/_/g, ' ')
    .trim();
}

/**
 * Download a file in the browser (client-side only).
 */
export function downloadFile(content, filename, mimeType) {
  if (typeof document === 'undefined') return; // Node environment
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
