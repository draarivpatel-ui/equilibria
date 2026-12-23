/**
 * Equilibria Main Application
 * Zero-dependency offline-first mathematical modeling UI.
 */

import {
  runBikeShareSimulation,
  runERSimulation,
  runReservoirSimulation,
  BIKE_SHARE_DEFAULTS,
  ER_DEFAULTS,
  RESERVOIR_DEFAULTS,
} from '../engine/models.js';

import {
  tornadoSensitivity,
  decisionFlipFrontier,
  findFlipThreshold,
  monteCarloAnalysis,
  runFullValidationSuite,
} from '../engine/sensitivity.js';

import {
  trajectoryToCsv,
  createJsonExport,
  generateDecisionBrief,
  downloadFile,
} from '../engine/export.js';

import {
  renderLineChart,
  renderTornadoChart,
  renderHeatmap,
  renderPercentileBand,
  renderConvergenceChart,
} from './charts.js';

// ============================================================================
// STATE
// ============================================================================

const state = {
  currentModel: 'bike-share',
  modelResult: null,
  sensitivityResult: null,
  validationResult: null,
  theme: 'dark',
};

// ============================================================================
// MODEL RUNNERS
// ============================================================================

const MODEL_RUNNERS = {
  'bike-share': runBikeShareSimulation,
  'er-surge': runERSimulation,
  'reservoir': runReservoirSimulation,
};

const MODEL_DEFAULTS = {
  'bike-share': BIKE_SHARE_DEFAULTS,
  'er-surge': ER_DEFAULTS,
  'reservoir': RESERVOIR_DEFAULTS,
};

const MODEL_NAMES = {
  'bike-share': 'Bike-Share Rebalancing',
  'er-surge': 'ER Surge Queue',
  'reservoir': 'Reservoir Drought Tipping Point',
};

// ============================================================================
// THEME
// ============================================================================

function initTheme() {
  const saved = localStorage.getItem('equilibria-theme');
  if (saved) {
    state.theme = saved;
  } else if (window.matchMedia('(prefers-color-scheme: light)').matches) {
    state.theme = 'light';
  }
  applyTheme();
}

function applyTheme() {
  document.documentElement.setAttribute('data-theme', state.theme);
  localStorage.setItem('equilibria-theme', state.theme);
}

function toggleTheme() {
  state.theme = state.theme === 'dark' ? 'light' : 'dark';
  applyTheme();
  // Re-render charts with new theme colors
  if (state.modelResult) renderTrajectoryChart();
  if (state.validationResult) renderValidationCharts();
  if (state.sensitivityResult) renderSensitivityCharts();
}

// ============================================================================
// TAB NAVIGATION
// ============================================================================

function initTabs() {
  const tabBtns = document.querySelectorAll('.tab-btn');
  tabBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      const tabId = btn.dataset.tab;
      tabBtns.forEach(b => {
        b.classList.toggle('active', b === btn);
        b.setAttribute('aria-selected', b === btn ? 'true' : 'false');
      });
      document.querySelectorAll('.tab-panel').forEach(panel => {
        panel.classList.toggle('active', panel.id === `tab-${tabId}`);
      });
    });
  });
}

// ============================================================================
// DECISION TAB
// ============================================================================

function runSimulation() {
  const modelId = document.getElementById('scenario-select').value;
  state.currentModel = modelId;
  const runner = MODEL_RUNNERS[modelId];
  state.modelResult = runner();

  // Also run quick sensitivity for decision card
  state.sensitivityResult = runQuickSensitivity(modelId);

  renderDecisionCard();
  renderPolicyTable();
  renderTrajectoryChart();
  renderMetrics();

  // Enable export buttons
  document.getElementById('export-csv').disabled = false;
  document.getElementById('export-json').disabled = false;
  document.getElementById('export-md').disabled = false;
}

function runQuickSensitivity(modelId) {
  const runner = MODEL_RUNNERS[modelId];
  const defaults = MODEL_DEFAULTS[modelId];

  let paramRanges = {};
  let metricKey = 'metrics.netSocialValue';
  let flipParam = '';
  let flipRange = { low: 0, high: 1 };

  if (modelId === 'bike-share') {
    paramRanges = {
      returnRate: { low: 0.5, high: 1.0 },
      baseArrivalRate: { low: 1.5, high: 4.0 },
      lostTripCost: { low: 4.0, high: 15.0 },
      rebalancingCostPerBike: { low: 2.0, high: 8.0 },
    };
    metricKey = 'metrics.netSocialValue';
    flipParam = 'returnRate';
    flipRange = { low: 0.4, high: 1.0 };
  } else if (modelId === 'er-surge') {
    paramRanges = {
      surgeMultiplier: { low: 1.2, high: 2.5 },
      baseArrivalRate: { low: 4.0, high: 10.0 },
      numServers: { low: 3, high: 6 },
      serviceRate: { low: 1.5, high: 3.0 },
    };
    metricKey = 'metrics.waitCostPerDay';
    flipParam = 'surgeMultiplier';
    flipRange = { low: 1.0, high: 3.0 };
  } else if (modelId === 'reservoir') {
    paramRanges = {
      baseWithdrawal: { low: 20, high: 60 },
      baseInflow: { low: 30, high: 70 },
      evapCoeff: { low: 15, high: 45 },
    };
    metricKey = 'metrics.netValue';
    flipParam = 'baseWithdrawal';
    flipRange = { low: 10, high: 70 };
  }

  const tornado = tornadoSensitivity(runner, defaults, paramRanges, metricKey);
  const flipThreshold = findFlipThreshold(runner, defaults, flipParam, flipRange.low, flipRange.high);

  // Quick Monte Carlo (fewer samples for UI responsiveness)
  const distributions = {};
  for (const [param, range] of Object.entries(paramRanges)) {
    distributions[param] = { type: 'uniform', low: range.low, high: range.high };
  }
  const monteCarlo = monteCarloAnalysis(runner, defaults, distributions, metricKey, 200, 42);

  return { tornado, flipThreshold, monteCarlo };
}

function renderDecisionCard() {
  const result = state.modelResult;
  const sens = state.sensitivityResult;
  if (!result) return;

  const card = document.getElementById('decision-card');
  card.classList.remove('hidden');

  document.getElementById('decision-model-name').textContent = MODEL_NAMES[state.currentModel];
  document.getElementById('decision-policy').textContent = result.recommendation.name;

  const benefit = result.recommendation.netBenefit;
  document.getElementById('decision-benefit').textContent =
    (benefit >= 0 ? '+' : '') + '$' + formatNumber(benefit);

  if (sens?.monteCarlo) {
    const stability = (1 - sens.monteCarlo.flipProbability) * 100;
    document.getElementById('decision-stability').textContent = stability.toFixed(1) + '%';
  }

  if (sens?.flipThreshold) {
    const ft = sens.flipThreshold;
    if (ft.noFlip) {
      document.getElementById('decision-flip').textContent = 'Stable across range';
    } else {
      document.getElementById('decision-flip').textContent =
        `${ft.threshold?.toFixed(4)}`;
    }
  }

  // Summary text
  const summary = document.getElementById('decision-summary');
  const topParam = sens?.tornado?.rankings?.[0];
  let summaryText = `Recommended: ${result.recommendation.name}. ${result.recommendation.description}`;
  if (topParam) {
    summaryText += ` Most sensitive to: ${topParam.parameter} (swing: ${formatNumber(topParam.swing)}).`;
  }
  if (sens?.flipThreshold && !sens.flipThreshold.noFlip) {
    summaryText += ` Recommendation flips at ${sens.flipThreshold.threshold?.toFixed(4)}.`;
  }
  summary.textContent = summaryText;
}

function renderPolicyTable() {
  const result = state.modelResult;
  if (!result) return;

  const panel = document.getElementById('policy-comparison');
  panel.classList.remove('hidden');

  const tbody = document.querySelector('#policy-table tbody');
  tbody.innerHTML = '';

  for (const policy of result.policies) {
    const tr = document.createElement('tr');
    if (policy.id === result.recommendation.id) {
      tr.classList.add('recommended-row');
    }
    tr.innerHTML = `
      <td>${escapeHtml(policy.name)}</td>
      <td>${escapeHtml(policy.description)}</td>
      <td>$${formatNumber(policy.netBenefit)}</td>
      <td>$${formatNumber(policy.cost)}</td>
    `;
    tbody.appendChild(tr);
  }
}

function renderTrajectoryChart() {
  const result = state.modelResult;
  if (!result) return;

  const panel = document.getElementById('trajectory-chart-panel');
  panel.classList.remove('hidden');

  const container = document.getElementById('trajectory-chart');
  const { t, y } = result.trajectory;

  // Downsample for performance
  const maxPoints = 200;
  const stride = Math.max(1, Math.floor(t.length / maxPoints));

  if (state.currentModel === 'bike-share') {
    const series = [];
    const numStations = result.params.numStations;
    const colors = ['#3b82f6', '#22c55e', '#f59e0b', '#ef4444', '#8b5cf6'];
    for (let i = 0; i < numStations; i++) {
      const data = [];
      for (let k = 0; k < t.length; k += stride) {
        data.push({ x: t[k], y: y[k][i] });
      }
      series.push({
        name: `Station ${i + 1}`,
        data,
        color: colors[i % colors.length],
      });
    }
    renderLineChart(container, {
      series,
      xLabel: 'Time (hours)',
      yLabel: 'Bikes at station',
      title: 'Bike-Share Station Levels',
    });
  } else if (state.currentModel === 'er-surge') {
    const data = [];
    for (let k = 0; k < t.length; k += stride) {
      data.push({ x: t[k], y: Math.max(0, y[k][0]) });
    }
    renderLineChart(container, {
      series: [{ name: 'Patients in system', data, color: '#ef4444' }],
      xLabel: 'Time (hours)',
      yLabel: 'Patients (Q)',
      title: 'ER Queue Length Over Time',
    });
  } else if (state.currentModel === 'reservoir') {
    const data = [];
    for (let k = 0; k < t.length; k += stride) {
      data.push({ x: t[k], y: y[k][0] });
    }
    // Add rationing threshold line
    const threshold = result.params.rationingThreshold * result.params.maxStorage;
    const thresholdData = [
      { x: t[0], y: threshold },
      { x: t[t.length - 1], y: threshold },
    ];
    renderLineChart(container, {
      series: [
        { name: 'Storage (acre-ft)', data, color: '#3b82f6' },
        { name: 'Rationing threshold', data: thresholdData, color: '#ef4444' },
      ],
      xLabel: 'Time (days)',
      yLabel: 'Storage (acre-feet)',
      title: 'Reservoir Storage Over Time',
    });
  }
}

function renderMetrics() {
  const result = state.modelResult;
  if (!result) return;

  const panel = document.getElementById('metrics-panel');
  panel.classList.remove('hidden');

  const grid = document.getElementById('metrics-grid');
  grid.innerHTML = '';

  for (const [key, value] of Object.entries(result.metrics)) {
    if (typeof value !== 'number' && typeof value !== 'boolean') continue;
    if (typeof value === 'object') continue;

    const item = document.createElement('div');
    item.className = 'metric-item';

    let displayValue;
    let className = 'metric-value';

    if (typeof value === 'boolean') {
      displayValue = value ? 'Yes' : 'No';
      className += value ? ' good' : ' bad';
    } else if (Math.abs(value) >= 1000) {
      displayValue = formatNumber(value);
    } else if (Math.abs(value) < 0.01 && value !== 0) {
      displayValue = value.toExponential(3);
    } else {
      displayValue = formatNumber(value);
    }

    item.innerHTML = `
      <div class="metric-label">${formatMetricName(key)}</div>
      <div class="${className}">${displayValue}</div>
    `;
    grid.appendChild(item);
  }
}

// ============================================================================
// VALIDATION TAB
// ============================================================================

function runValidation() {
  state.validationResult = runFullValidationSuite();
  renderValidationResults();
}

function renderValidationResults() {
  const result = state.validationResult;
  if (!result) return;

  document.getElementById('validation-results').classList.remove('hidden');

  // Convergence chart (use first convergence test)
  const convTest = result.results.find(r => r.convergenceOrder !== undefined);
  if (convTest) {
    renderConvergenceChart(
      document.getElementById('convergence-chart'),
      {
        hValues: convTest.hValues,
        errors: convTest.errors,
        order: convTest.convergenceOrder,
        title: convTest.test,
      }
    );

    // Convergence table
    const tableContainer = document.getElementById('convergence-table');
    let tableHtml = '<table><thead><tr><th>Test</th><th>Order</th><th>Expected</th><th>L-inf Error</th><th>Status</th></tr></thead><tbody>';
    for (const r of result.results) {
      if (r.convergenceOrder !== undefined) {
        const passed = r.passed ? 'PASS' : 'FAIL';
        const cls = r.passed ? 'good' : 'bad';
        tableHtml += `<tr><td>${r.test}</td><td>${r.convergenceOrder.toFixed(4)}</td><td>4.0</td><td>${r.linfinityError?.toExponential(2) ?? 'N/A'}</td><td class="metric-value ${cls}">${passed}</td></tr>`;
      }
    }
    tableHtml += '</tbody></table>';
    tableContainer.innerHTML = tableHtml;
  }

  // Validation test cards
  const testsContainer = document.getElementById('validation-tests');
  testsContainer.innerHTML = '';

  for (const r of result.results) {
    const passed = r.passed ?? r.allPassed ?? false;
    const item = document.createElement('div');
    item.className = `validation-item ${passed ? 'passed' : 'failed'}`;

    let detail = '';
    if (r.convergenceOrder !== undefined) {
      detail = `Order: ${r.convergenceOrder.toFixed(4)} | L-inf: ${r.linfinityError?.toExponential(2) ?? 'N/A'}`;
    } else if (r.maxResidual !== undefined) {
      detail = `Max residual: ${r.maxResidual.toExponential(2)}`;
    } else if (r.error !== undefined) {
      detail = `Error: ${r.error.toExponential(2)}`;
    } else if (r.results) {
      detail = `${r.results.filter(x => x.passed).length}/${r.results.length} sub-tests passed`;
    }

    item.innerHTML = `
      <div class="validation-header">
        <span class="validation-name">${r.test}</span>
        <span class="validation-status ${passed ? 'passed' : 'failed'}">${passed ? 'PASS' : 'FAIL'}</span>
      </div>
      <div class="validation-detail">${detail}</div>
    `;
    testsContainer.appendChild(item);
  }

  // Conservation results
  const consContainer = document.getElementById('conservation-results');
  consContainer.innerHTML = '';

  for (const r of result.results) {
    if (r.maxResidual !== undefined || r.energyDrift !== undefined) {
      const item = document.createElement('div');
      item.className = 'metric-item';
      const residual = r.maxResidual ?? r.energyDrift;
      const passed = r.passed;
      item.innerHTML = `
        <div class="metric-label">${r.test}</div>
        <div class="metric-value ${passed ? 'good' : 'bad'}">${residual.toExponential(3)}</div>
      `;
      consContainer.appendChild(item);
    }
  }
}

function renderValidationCharts() {
  // Re-render on theme change
  if (state.validationResult) {
    renderValidationResults();
  }
}

// ============================================================================
// SENSITIVITY TAB
// ============================================================================

function runSensitivity() {
  if (!state.modelResult) {
    runSimulation();
  }

  const modelId = state.currentModel;
  const runner = MODEL_RUNNERS[modelId];
  const defaults = MODEL_DEFAULTS[modelId];

  let paramRanges = {};
  let metricKey = '';
  let frontierParam1 = '';
  let frontierParam2 = '';
  let frontierRange1 = { min: 0, max: 1 };
  let frontierRange2 = { min: 0, max: 1 };

  if (modelId === 'bike-share') {
    paramRanges = {
      returnRate: { low: 0.5, high: 1.0 },
      baseArrivalRate: { low: 1.5, high: 4.0 },
      baseDepartureRate: { low: 2.0, high: 5.0 },
      lostTripCost: { low: 4.0, high: 15.0 },
      rebalancingCostPerBike: { low: 2.0, high: 8.0 },
    };
    metricKey = 'metrics.netSocialValue';
    frontierParam1 = 'returnRate';
    frontierParam2 = 'rebalancingCostPerBike';
    frontierRange1 = { min: 0.4, max: 1.0 };
    frontierRange2 = { min: 1.0, max: 10.0 };
  } else if (modelId === 'er-surge') {
    paramRanges = {
      surgeMultiplier: { low: 1.2, high: 2.5 },
      baseArrivalRate: { low: 4.0, high: 10.0 },
      numServers: { low: 3, high: 6 },
      serviceRate: { low: 1.5, high: 3.0 },
    };
    metricKey = 'metrics.waitCostPerDay';
    frontierParam1 = 'surgeMultiplier';
    frontierParam2 = 'numServers';
    frontierRange1 = { min: 1.0, max: 3.0 };
    frontierRange2 = { min: 2, max: 8 };
  } else if (modelId === 'reservoir') {
    paramRanges = {
      baseWithdrawal: { low: 20, high: 60 },
      baseInflow: { low: 30, high: 70 },
      evapCoeff: { low: 15, high: 45 },
      evapExponent: { low: 1.0, high: 2.0 },
    };
    metricKey = 'metrics.netValue';
    frontierParam1 = 'baseWithdrawal';
    frontierParam2 = 'baseInflow';
    frontierRange1 = { min: 10, max: 70 };
    frontierRange2 = { min: 20, max: 80 };
  }

  const tornado = tornadoSensitivity(runner, defaults, paramRanges, metricKey);
  const frontier = decisionFlipFrontier(
    runner, defaults,
    frontierParam1, frontierRange1,
    frontierParam2, frontierRange2,
    15
  );

  const distributions = {};
  for (const [param, range] of Object.entries(paramRanges)) {
    distributions[param] = { type: 'uniform', low: range.low, high: range.high };
  }
  const monteCarlo = monteCarloAnalysis(runner, defaults, distributions, metricKey, 500, 12345);

  const flipThreshold = findFlipThreshold(
    runner, defaults, frontierParam1, frontierRange1.min, frontierRange1.max
  );

  state.sensitivityResult = {
    tornado,
    frontier,
    monteCarlo,
    flipThreshold,
    frontierParam1,
    frontierParam2,
    paramRanges,
  };

  renderSensitivityCharts();
}

function renderSensitivityCharts() {
  const sens = state.sensitivityResult;
  if (!sens) return;

  document.getElementById('sensitivity-results').classList.remove('hidden');

  // Tornado chart
  if (sens.tornado) {
    const tornadoData = sens.tornado.rankings.map(r => ({
      label: r.parameter,
      lowDelta: r.lowDelta,
      highDelta: r.highDelta,
      swing: r.swing,
      baseline: r.baselineValue,
    }));
    renderTornadoChart(document.getElementById('tornado-chart'), {
      data: tornadoData,
      title: 'Tornado Sensitivity: Parameter Rankings',
    });
  }

  // Frontier heatmap
  if (sens.frontier) {
    renderHeatmap(document.getElementById('frontier-chart'), {
      grid: sens.frontier.grid,
      xValues: sens.frontier.param2Values,
      yValues: sens.frontier.param1Values,
      policies: sens.frontier.policies,
      xLabel: sens.frontier.param2,
      yLabel: sens.frontier.param1,
    });

    // Populate frontier param selects
    populateFrontierSelects();
  }

  // Monte Carlo
  if (sens.monteCarlo) {
    renderPercentileBand(document.getElementById('monte-carlo-chart'), {
      percentiles: sens.monteCarlo.percentiles,
      policyCounts: sens.monteCarlo.policyCounts,
      baselinePolicy: sens.monteCarlo.baselinePolicy,
      title: 'Monte Carlo Distribution (n=' + sens.monteCarlo.nSamples + ')',
    });

    // Monte Carlo stats
    const statsContainer = document.getElementById('monte-carlo-stats');
    statsContainer.innerHTML = '';

    const stats = [
      { label: 'Flip Probability', value: (sens.monteCarlo.flipProbability * 100).toFixed(1) + '%' },
      { label: '5th Percentile', value: formatNumber(sens.monteCarlo.percentiles.p5) },
      { label: '50th Percentile', value: formatNumber(sens.monteCarlo.percentiles.p50) },
      { label: '95th Percentile', value: formatNumber(sens.monteCarlo.percentiles.p95) },
      { label: 'Samples', value: sens.monteCarlo.nSamples },
      { label: 'Seed', value: sens.monteCarlo.seed },
    ];

    for (const s of stats) {
      const item = document.createElement('div');
      item.className = 'metric-item';
      item.innerHTML = `
        <div class="metric-label">${s.label}</div>
        <div class="metric-value">${s.value}</div>
      `;
      statsContainer.appendChild(item);
    }
  }
}

function populateFrontierSelects() {
  const sens = state.sensitivityResult;
  if (!sens?.paramRanges) return;

  const select1 = document.getElementById('frontier-param1');
  const select2 = document.getElementById('frontier-param2');

  const params = Object.keys(sens.paramRanges);

  select1.innerHTML = params.map(p =>
    `<option value="${p}" ${p === sens.frontierParam1 ? 'selected' : ''}>${p}</option>`
  ).join('');

  select2.innerHTML = params.map(p =>
    `<option value="${p}" ${p === sens.frontierParam2 ? 'selected' : ''}>${p}</option>`
  ).join('');
}

function updateFrontier() {
  const sens = state.sensitivityResult;
  if (!sens) return;

  const modelId = state.currentModel;
  const runner = MODEL_RUNNERS[modelId];
  const defaults = MODEL_DEFAULTS[modelId];

  const param1 = document.getElementById('frontier-param1').value;
  const param2 = document.getElementById('frontier-param2').value;

  const range1 = sens.paramRanges[param1];
  const range2 = sens.paramRanges[param2];

  const frontier = decisionFlipFrontier(
    runner, defaults,
    param1, { min: range1.low, max: range1.high },
    param2, { min: range2.low, max: range2.high },
    15
  );

  sens.frontier = frontier;
  sens.frontierParam1 = param1;
  sens.frontierParam2 = param2;

  renderHeatmap(document.getElementById('frontier-chart'), {
    grid: frontier.grid,
    xValues: frontier.param2Values,
    yValues: frontier.param1Values,
    policies: frontier.policies,
    xLabel: frontier.param2,
    yLabel: frontier.param1,
  });
}

// ============================================================================
// EXPORT TAB
// ============================================================================

function initExport() {
  document.getElementById('export-csv').addEventListener('click', () => {
    if (!state.modelResult) return;
    const { t, y } = state.modelResult.trajectory;
    let columnNames = [];
    if (state.currentModel === 'bike-share') {
      columnNames = Array.from({ length: state.modelResult.params.numStations }, (_, i) => `station_${i + 1}_bikes`);
    } else if (state.currentModel === 'er-surge') {
      columnNames = ['patients_in_system'];
    } else if (state.currentModel === 'reservoir') {
      columnNames = ['storage_acre_feet'];
    }
    const csv = trajectoryToCsv(state.modelResult.trajectory, columnNames);
    downloadFile(csv, `equilibria-${state.currentModel}-trajectory.csv`, 'text/csv');
  });

  document.getElementById('export-json').addEventListener('click', () => {
    if (!state.modelResult) return;
    const exportState = {
      model: state.currentModel,
      params: state.modelResult.params,
      metrics: state.modelResult.metrics,
      recommendation: state.modelResult.recommendation,
      policies: state.modelResult.policies,
      sensitivity: state.sensitivityResult ? {
        tornado: state.sensitivityResult.tornado,
        flipThreshold: state.sensitivityResult.flipThreshold,
        monteCarlo: state.sensitivityResult.monteCarlo ? {
          percentiles: state.sensitivityResult.monteCarlo.percentiles,
          flipProbability: state.sensitivityResult.monteCarlo.flipProbability,
          policyCounts: state.sensitivityResult.monteCarlo.policyCounts,
          nSamples: state.sensitivityResult.monteCarlo.nSamples,
          seed: state.sensitivityResult.monteCarlo.seed,
        } : null,
      } : null,
    };
    const json = createJsonExport(exportState);
    downloadFile(json, `equilibria-${state.currentModel}-state.json`, 'application/json');
  });

  document.getElementById('export-md').addEventListener('click', () => {
    if (!state.modelResult) return;
    const md = generateDecisionBrief(
      state.modelResult,
      state.sensitivityResult,
      state.validationResult
    );
    downloadFile(md, `equilibria-${state.currentModel}-brief.md`, 'text/markdown');
  });
}

// ============================================================================
// UTILITIES
// ============================================================================

function formatNumber(n) {
  if (typeof n !== 'number') return String(n);
  if (Math.abs(n) >= 1e6) return (n / 1e6).toFixed(2) + 'M';
  if (Math.abs(n) >= 1e3) return (n / 1e3).toFixed(2) + 'k';
  if (Number.isInteger(n)) return String(n);
  return n.toFixed(4);
}

function formatMetricName(key) {
  return key
    .replace(/([A-Z])/g, ' $1')
    .replace(/^./, s => s.toUpperCase())
    .replace(/_/g, ' ')
    .trim();
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// ============================================================================
// SERVICE WORKER
// ============================================================================

function registerServiceWorker() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js')
      .then(reg => console.log('SW registered:', reg.scope))
      .catch(err => console.log('SW registration failed:', err));
  }
}

// ============================================================================
// INIT
// ============================================================================

function init() {
  initTheme();
  initTabs();
  initExport();

  document.getElementById('theme-toggle').addEventListener('click', toggleTheme);
  document.getElementById('run-simulation').addEventListener('click', runSimulation);
  document.getElementById('run-validation').addEventListener('click', runValidation);
  document.getElementById('run-sensitivity').addEventListener('click', runSensitivity);
  document.getElementById('update-frontier').addEventListener('click', updateFrontier);

  // Model card load buttons
  document.querySelectorAll('.load-model').forEach(btn => {
    btn.addEventListener('click', () => {
      const modelId = btn.dataset.model;
      document.getElementById('scenario-select').value = modelId;
      // Switch to decision tab
      document.querySelector('.tab-btn[data-tab="decision"]').click();
      runSimulation();
    });
  });

  // Guided demo step interaction
  document.querySelectorAll('.demo-step').forEach(step => {
    step.addEventListener('click', () => {
      document.querySelectorAll('.demo-step').forEach(s => s.classList.remove('active'));
      step.classList.add('active');
    });
  });

  registerServiceWorker();

  // Auto-run first simulation
  runSimulation();
}

document.addEventListener('DOMContentLoaded', init);
