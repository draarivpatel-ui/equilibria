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
  renderEvidenceChart,
  renderTornadoChart,
  renderHeatmap,
  renderPercentileBand,
  renderConvergenceChart,
} from './charts.js';

import { buildVerdict } from './verdict.js';
import { createWalkthrough } from './walkthrough.js';
import { SLIDER_DEFS, sliderReadout } from './params.js';
import {
  formatNumber,
  formatNumberHuman,
  formatSignedCurrency,
  formatCurrency,
  formatMetricName,
  formatFlipTransition,
  humanParamName,
} from './format.js';
import {
  SENSITIVITY_CONFIG,
  computeQuickSensitivity,
  computeFullSensitivity,
  computeFrontierUpdate,
} from './sensitivity-panel.js';

// ============================================================================
// STATE
// ============================================================================

const state = {
  currentModel: null,
  modelResult: null,
  // Quick payload for the Decision tab (decision card, verdict, hero chart).
  // Recomputed on every simulation run.
  sensitivityResult: null,
  // Full Sensitivity-tab payload (frontier, paramRanges, 500-sample MC).
  // Stored separately so Decision-tab quick re-runs never clobber it.
  sensitivityTabResult: null,
  validationResult: null,
  theme: 'dark',
  paramOverrides: {},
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

const MODEL_META = {
  'bike-share': {
    benefitUnits: '$/day',
    flipParam: SENSITIVITY_CONFIG['bike-share'].frontierParam1,
    flipParamUnits: SENSITIVITY_CONFIG['bike-share'].flipUnits,
    flipRange: {
      low: SENSITIVITY_CONFIG['bike-share'].frontierRange1.min,
      high: SENSITIVITY_CONFIG['bike-share'].frontierRange1.max,
    },
  },
  'er-surge': {
    benefitUnits: '$/day',
    flipParam: SENSITIVITY_CONFIG['er-surge'].frontierParam1,
    flipParamUnits: SENSITIVITY_CONFIG['er-surge'].flipUnits,
    flipRange: {
      low: SENSITIVITY_CONFIG['er-surge'].frontierRange1.min,
      high: SENSITIVITY_CONFIG['er-surge'].frontierRange1.max,
    },
  },
  'reservoir': {
    benefitUnits: '$/year',
    flipParam: SENSITIVITY_CONFIG['reservoir'].frontierParam1,
    flipParamUnits: SENSITIVITY_CONFIG['reservoir'].flipUnits,
    flipRange: {
      low: SENSITIVITY_CONFIG['reservoir'].frontierRange1.min,
      high: SENSITIVITY_CONFIG['reservoir'].frontierRange1.max,
    },
  },
};

const POLICY_COLORS = {
  'status-quo': '#64748b',
  'targeted-rebalancing': '#3b82f6',
  'full-fleet-expansion': '#22c55e',
  'extra-staff': '#22c55e',
  'divert-non-emergency': '#f59e0b',
  'trigger-based-rationing': '#f59e0b',
  'demand-management-recycling': '#22c55e',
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
  if (state.modelResult) {
    renderHeroEvidenceChart();
    renderTrajectoryChart();
  }
  if (state.validationResult) renderValidationCharts();
  if (state.sensitivityTabResult) renderSensitivityCharts();
}

// ============================================================================
// TAB NAVIGATION
// ============================================================================

function showTab(tabId) {
  document.querySelectorAll('.tab-btn').forEach(b => {
    const on = b.dataset.tab === tabId;
    b.classList.toggle('active', on);
    b.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  document.querySelectorAll('.tab-panel').forEach(panel => {
    panel.classList.toggle('active', panel.id === `tab-${tabId}`);
  });
}

function initTabs() {
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => showTab(btn.dataset.tab));
  });
}

function loadScenario(modelId) {
  document.getElementById('scenario-select').value = modelId;
  showTab('decision');
  runSimulation();
}

// ============================================================================
// SCENARIO PARAMETERS (LIVE SLIDERS)
// ============================================================================

/**
 * Effective parameters for the active scenario: preset defaults merged with
 * live slider overrides. Never mutates the preset default objects, so
 * Reset defaults restores the exact baseline numbers.
 */
function currentEffectiveParams() {
  const defaults = MODEL_DEFAULTS[state.currentModel] || {};
  return { ...defaults, ...state.paramOverrides };
}

function renderScenarioParams() {
  const grid = document.getElementById('scenario-params-grid');
  if (!grid) return;
  const defs = SLIDER_DEFS[state.currentModel] || [];
  const defaults = MODEL_DEFAULTS[state.currentModel] || {};
  grid.innerHTML = '';

  for (const def of defs) {
    const value = state.paramOverrides[def.param] ?? defaults[def.param];
    const modified = state.paramOverrides[def.param] !== undefined &&
      Number(state.paramOverrides[def.param]) !== Number(defaults[def.param]);

    const item = document.createElement('div');
    item.className = 'scenario-param' + (modified ? ' modified' : '');
    const inputId = `param-slider-${def.param}`;
    const outputId = `param-value-${def.param}`;
    item.innerHTML = `
      <div class="scenario-param-head">
        <label for="${inputId}">${escapeHtml(def.label)}</label>
        <output id="${outputId}" for="${inputId}" class="scenario-param-value">${escapeHtml(sliderReadout(def, value))}</output>
      </div>
      <input type="range" id="${inputId}" class="scenario-param-slider"
        min="${def.min}" max="${def.max}" step="${def.step}" value="${value}">
    `;

    const input = item.querySelector('input');
    input.addEventListener('input', () => {
      const next = Number(input.value);
      if (next === Number(defaults[def.param])) {
        delete state.paramOverrides[def.param];
      } else {
        state.paramOverrides[def.param] = next;
      }
      item.classList.toggle('modified', state.paramOverrides[def.param] !== undefined);
      document.getElementById(outputId).textContent = sliderReadout(def, next);
      scheduleSimulationRun();
    });

    grid.appendChild(item);
  }
}

let paramRunTimer = null;

/**
 * Debounced re-run so dragging a slider stays responsive while every
 * settled position recomputes the full live simulation.
 */
function scheduleSimulationRun() {
  if (paramRunTimer !== null) clearTimeout(paramRunTimer);
  paramRunTimer = setTimeout(() => {
    paramRunTimer = null;
    runSimulation();
  }, 150);
}

function resetScenarioParams() {
  state.paramOverrides = {};
  renderScenarioParams();
  runSimulation();
}

// ============================================================================
// DECISION TAB
// ============================================================================

function runSimulation() {
  const modelId = document.getElementById('scenario-select').value;
  if (modelId !== state.currentModel) {
    state.currentModel = modelId;
    state.paramOverrides = {};
    // The full Sensitivity-tab payload is scenario-specific: drop it on
    // scenario change so stale frontier ranges can never be reused.
    state.sensitivityTabResult = null;
    document.getElementById('sensitivity-results').classList.add('hidden');
    renderScenarioParams();
  }
  const runner = MODEL_RUNNERS[modelId];
  const params = currentEffectiveParams();
  state.modelResult = runner(params);

  // Quick sensitivity for the decision card, verdict banner, and hero chart
  state.sensitivityResult = computeQuickSensitivity(modelId, runner, params);

  // Parameter changes invalidate the full Sensitivity-tab analysis: mark it
  // stale (kept visible with a notice) instead of letting it silently show
  // charts computed from old parameters. A re-run with identical params
  // (e.g. the Run Simulation button) leaves the analysis valid.
  if (state.sensitivityTabResult &&
      JSON.stringify(params) !== JSON.stringify(state.sensitivityTabResult.paramsSnapshot)) {
    markSensitivityStale();
  }

  renderDecisionCard();
  renderVerdictBanner();
  renderHeroEvidenceChart();
  renderPolicyTable();
  renderTrajectoryChart();
  renderMetrics();

  // Enable export buttons
  document.getElementById('export-csv').disabled = false;
  document.getElementById('export-json').disabled = false;
  document.getElementById('export-md').disabled = false;
}

/**
 * Mark the full Sensitivity-tab payload stale after parameter changes and
 * surface a notice so the visitor knows to re-run the analysis.
 */
function markSensitivityStale() {
  if (!state.sensitivityTabResult) return;
  state.sensitivityTabResult.stale = true;
  const note = document.getElementById('sensitivity-stale-note');
  if (note) note.classList.remove('hidden');
}

function renderDecisionCard() {
  const result = state.modelResult;
  const sens = state.sensitivityResult;
  if (!result) return;

  const meta = MODEL_META[state.currentModel];
  const benefitUnits = result.units?.benefit || meta.benefitUnits;

  const card = document.getElementById('decision-card');
  card.classList.remove('hidden');

  document.getElementById('decision-model-name').textContent = MODEL_NAMES[state.currentModel];
  document.getElementById('decision-policy').textContent = result.recommendation.name;

  const benefit = result.recommendation.netBenefit;
  document.getElementById('decision-benefit').textContent = formatSignedCurrency(benefit, benefitUnits);

  if (sens?.monteCarlo) {
    const stability = (1 - sens.monteCarlo.flipProbability) * 100;
    document.getElementById('decision-stability').textContent = stability.toFixed(1) + '%';
  }

  const flipEl = document.getElementById('decision-flip');
  if (sens?.flipThreshold) {
    const ft = sens.flipThreshold;
    if (ft.noFlip || !ft.flips || ft.flips.length === 0) {
      flipEl.textContent = `No flip across ${humanParamName(ft.parameter)} [${ft.range.low}, ${ft.range.high}] ${ft.units}`;
    } else {
      const itemsHtml = ft.flips.map((f) => {
        const formatted = formatFlipTransition(f, ft, benefitUnits);
        const detailStr = formatted.marginStr;
        return `<div class="flip-entry">${escapeHtml(formatted.text)}${detailStr ? ` <span class="flip-margin">(${escapeHtml(detailStr)})</span>` : ''}${escapeHtml(formatted.verifiedStr)}</div>`;
      }).join('');
      flipEl.innerHTML = `<div class="flip-list">${itemsHtml}</div>`;
    }
  }

  // Summary text with explicit units and structured flip transitions
  const summary = document.getElementById('decision-summary');
  const topParam = sens?.tornado?.rankings?.[0];
  let summaryText = `Recommended: ${result.recommendation.name} (${formatSignedCurrency(benefit, benefitUnits)}). ${result.recommendation.description}`;
  if (topParam) {
    summaryText += ` Most sensitive to ${humanParamName(topParam.parameter)} (recommended-policy swing: ${formatCurrency(topParam.swing, benefitUnits)}).`;
  }
  if (sens?.flipThreshold?.primaryFlip) {
    const pf = sens.flipThreshold.primaryFlip;
    const formatted = formatFlipTransition(pf, sens.flipThreshold, benefitUnits);
    const detailParts = formatted.marginStr;
    summaryText += ` Nearest flip when ${formatted.text}${detailParts ? ` (${detailParts})` : ''}${formatted.verifiedStr}.`;
  }
  summary.textContent = summaryText;
}

function renderVerdictBanner() {
  const banner = document.getElementById('verdict-banner');
  if (!banner) return;
  const text = buildVerdict(state.modelResult, state.sensitivityResult, MODEL_META[state.currentModel]);
  banner.textContent = text || '';
}

function renderHeroEvidenceChart() {
  const result = state.modelResult;
  const sens = state.sensitivityResult;
  if (!result) return;

  const panel = document.getElementById('hero-evidence-panel');
  const grid = document.getElementById('hero-evidence-grid');
  const c1 = document.getElementById('hero-evidence-chart-1');
  const c2 = document.getElementById('hero-evidence-chart-2');
  const titleEl = document.getElementById('hero-evidence-title');

  panel.classList.remove('hidden');

  const modelId = state.currentModel;
  const runner = MODEL_RUNNERS[modelId];
  const defaults = currentEffectiveParams();
  const meta = MODEL_META[modelId];
  const benefitUnits = result.units?.benefit || meta.benefitUnits;
  const ft = sens?.flipThreshold;

  const sweepSteps = 45;
  const { low, high } = meta.flipRange;
  const xs = [];
  for (let i = 0; i <= sweepSteps; i++) {
    xs.push(low + ((high - low) * i) / sweepSteps);
  }

  // Evaluate policy net benefit curves (and emptyStationFraction for bike-share)
  const policySeriesMap = {};
  for (const pol of result.policies) {
    policySeriesMap[pol.id] = {
      name: pol.name,
      color: POLICY_COLORS[pol.id] || '#3b82f6',
      data: [],
    };
  }
  const emptySqData = [];
  const emptyTrData = [];

  for (const x of xs) {
    const sim = runner({ ...defaults, [meta.flipParam]: x, _skipSteadyStateCheck: true });
    for (const pol of sim.policies) {
      if (policySeriesMap[pol.id]) {
        policySeriesMap[pol.id].data.push({ x, y: pol.netBenefit });
      }
    }
    if (modelId === 'bike-share') {
      const sqPol = sim.policies.find(p => p.id === 'status-quo');
      const trPol = sim.policies.find(p => p.id === 'targeted-rebalancing');
      emptySqData.push({ x, y: (sqPol?.metrics?.emptyStationFraction ?? 0) * 100 });
      emptyTrData.push({ x, y: (trPol?.metrics?.emptyStationFraction ?? 0) * 100 });
    }
  }

  const regimeBands = (ft?.regimes ?? []).map(reg => ({
    min: reg.min,
    max: reg.max,
    label: reg.policyName,
    color: POLICY_COLORS[reg.policy] || '#64748b',
  }));

  const flipMarkers = (ft?.flips ?? []).map(f => ({
    x: f.value,
    label: `Flip: ${f.value.toFixed(3)}${f.verifiedContinuous === false ? ' [discontinuous]' : ''}`,
    color: f.verifiedContinuous === false ? '#ef4444' : '#f59e0b',
    dashed: true,
  }));

  if (modelId === 'bike-share') {
    titleEl.textContent = 'Decision Evidence: Station Collapse & Policy Regimes vs Return Rate';
    grid.classList.remove('single-chart');
    c2.classList.remove('hidden');

    const rCrit = result.metrics.rCrit;

    // Chart 1: Empty Station Fraction (%) vs Return Rate with r_crit marker and shaded collapse zone
    renderEvidenceChart(c1, {
      title: 'Station Collapse vs Return Rate (r)',
      xLabel: 'Return Rate (r, return ratio)',
      yLabel: 'Empty Station Fraction (%)',
      yMinClamp: 0,
      yFormat: (v) => `${Math.max(0, v).toFixed(0)}%`,
      regimes: [
        { min: low, max: rCrit, label: 'Collapse Regime (r < r_crit)', color: '#ef4444' },
        { min: rCrit, max: high, label: 'Fleet-Balance Regime (r >= r_crit)', color: '#22c55e' },
      ],
      markers: [
        { x: rCrit, label: `r_crit = ${rCrit.toFixed(3)}`, color: '#ef4444', dashed: true },
      ],
      series: [
        { name: 'Status Quo (empty %)', data: emptySqData, color: '#ef4444' },
        { name: 'Targeted Rebalancing (empty %)', data: emptyTrData, color: '#3b82f6' },
      ],
    });

    // Chart 2: Policy Net Benefit ($/day) vs Return Rate with shaded winning regimes, r_crit & flip marker
    renderEvidenceChart(c2, {
      title: `Policy Net Benefit (${benefitUnits}) vs Return Rate`,
      xLabel: 'Return Rate (r, return ratio)',
      yLabel: `Net Benefit (${benefitUnits})`,
      yFormat: (v) => `$${formatNumber(v)}`,
      regimes: regimeBands,
      markers: [
        { x: rCrit, label: `r_crit = ${rCrit.toFixed(3)}`, color: '#ef4444', dashed: true },
        ...flipMarkers,
      ],
      series: Object.values(policySeriesMap),
    });
  } else if (modelId === 'er-surge') {
    titleEl.textContent = 'Decision Evidence: ER Policy Frontier vs Surge Multiplier';
    grid.classList.add('single-chart');
    c2.classList.add('hidden');
    c2.innerHTML = '';

    const capThreshold = (defaults.numDoctors * defaults.serviceRate) / defaults.baseArrivalRate;
    renderEvidenceChart(c1, {
      title: `ER Policy Net Benefit (${benefitUnits}) vs Surge Multiplier`,
      xLabel: 'Surge Multiplier (x baseline)',
      yLabel: `Net Benefit (${benefitUnits})`,
      yFormat: (v) => `$${formatNumber(v)}`,
      regimes: regimeBands,
      markers: [
        { x: capThreshold, label: `Capacity = ${capThreshold.toFixed(2)}x`, color: '#ef4444', dashed: true },
        ...flipMarkers,
      ],
      series: Object.values(policySeriesMap),
    });
  } else if (modelId === 'reservoir') {
    titleEl.textContent = 'Decision Evidence: Reservoir Policy Regimes vs Base Withdrawal';
    grid.classList.add('single-chart');
    c2.classList.add('hidden');
    c2.innerHTML = '';

    const th = result.metrics.thresholds;
    renderEvidenceChart(c1, {
      title: `Reservoir Policy Net Benefit (${benefitUnits}) vs Base Withdrawal`,
      xLabel: 'Base Withdrawal (AF/day)',
      yLabel: `Net Benefit (${benefitUnits})`,
      yFormat: (v) => `$${formatNumber(v)}`,
      regimes: regimeBands,
      markers: [
        { x: th.rationingWithdrawal, label: `W_ration = ${th.rationingWithdrawal.toFixed(1)}`, color: '#f59e0b', dashed: true },
        { x: th.depletionWithdrawal, label: `W_deplete = ${th.depletionWithdrawal.toFixed(1)}`, color: '#ef4444', dashed: true },
      ],
      series: Object.values(policySeriesMap),
    });
  }
}

function renderPolicyTable() {
  const result = state.modelResult;
  if (!result) return;

  const meta = MODEL_META[state.currentModel];
  const benefitUnits = result.units?.benefit || meta.benefitUnits;
  const costUnits = result.units?.cost || benefitUnits;

  const panel = document.getElementById('policy-comparison');
  panel.classList.remove('hidden');

  const benefitHeader = document.getElementById('policy-benefit-header');
  const costHeader = document.getElementById('policy-cost-header');
  if (benefitHeader) benefitHeader.textContent = `Net Benefit (${benefitUnits})`;
  if (costHeader) costHeader.textContent = `Cost (${costUnits})`;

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
      <td>${escapeHtml(formatSignedCurrency(policy.netBenefit, benefitUnits))}</td>
      <td>${escapeHtml(formatCurrency(policy.cost, costUnits))}</td>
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
    const stationNames = result.stationNames || [];
    const colors = ['#3b82f6', '#22c55e', '#f59e0b', '#ef4444', '#8b5cf6'];
    for (let i = 0; i < numStations; i++) {
      const data = [];
      for (let k = 0; k < t.length; k += stride) {
        data.push({ x: t[k], y: y[k][i] });
      }
      series.push({
        name: stationNames[i] || `Station ${i + 1}`,
        data,
        color: colors[i % colors.length],
      });
    }
    renderLineChart(container, {
      series,
      xLabel: 'Time (hours)',
      yLabel: 'Bikes at station',
      title: 'Coupled Heterogeneous Bike-Share Station Levels (Status Quo)',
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

  const METRIC_LABELS = {
    netBenefitPerDay: 'Base Net Benefit ($/day)',
    grossValuePerDay: 'Gross Trip Value ($/day)',
    lostPenaltyPerDay: 'Lost Trip Penalty ($/day)',
    rebalancingCostPerDay: 'Rebalancing Cost ($/day)',
    waitCostPerDay: 'Base Wait Cost ($/day)',
    netValue: 'Base Net Value ($/year)',
    analyticalEquilibrium: 'Unforced Analytical Eq. (AF)',
    seasonalTransientDeviation: '365-Day Seasonal Deviation (AF)',
    steadyStateEquilibriumError: 'Unforced Steady-State Error (AF)',
    minStorage: 'Min Storage (AF)',
    maxStorage: 'Max Storage (AF)',
    avgStorage: 'Avg Storage (AF)',
    finalStorage: 'Final Storage (AF)',
    rCrit: 'Network-Total Critical Return Rate (r_crit)',
    wqBaseMinutes: 'Baseline Queue Wait Wq (min)',
    wqSurgeMinutes: 'Surge Queue Wait Wq (min)',
  };
  const SKIP_KEYS = new Set(['netSocialValue', 'equilibriumError']);
  // Metrics that are null (or non-finite) because the queue is unstable
  // (utilization >= 1) render an explicit status instead of Infinity/NaN.
  const UNSTABLE_METRIC_KEYS = new Set(['wqBaseMinutes', 'wqSurgeMinutes']);
  // Metrics that are null because the analytical comparison is not
  // meaningful at the current parameters render "n/a".
  const NA_METRIC_KEYS = new Set(['steadyStateEquilibriumError']);

  for (const [key, value] of Object.entries(result.metrics)) {
    if (SKIP_KEYS.has(key)) continue;

    const unstable = (value === null && UNSTABLE_METRIC_KEYS.has(key)) ||
      (typeof value === 'number' && !isFinite(value));
    const notApplicable = value === null && NA_METRIC_KEYS.has(key);
    if (!unstable && !notApplicable && typeof value !== 'number' && typeof value !== 'boolean') continue;

    const item = document.createElement('div');
    item.className = 'metric-item';

    let displayValue;
    let className = 'metric-value';

    if (unstable) {
      displayValue = 'Unstable (utilization >= 1)';
      className += ' bad';
    } else if (notApplicable) {
      displayValue = 'n/a';
      className += ' good';
    } else if (typeof value === 'boolean') {
      displayValue = value ? 'Yes' : 'No';
      className += value ? ' good' : ' bad';
    } else if (Math.abs(value) >= 1000) {
      displayValue = formatNumber(value);
    } else if (Math.abs(value) < 0.01 && value !== 0) {
      displayValue = value.toExponential(3);
    } else {
      displayValue = formatNumber(value);
    }

    const label = METRIC_LABELS[key] || formatMetricName(key);
    item.innerHTML = `
      <div class="metric-label">${escapeHtml(label)}</div>
      <div class="${className}">${escapeHtml(displayValue)}</div>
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
  // Always compute from the active merged parameters (defaults plus any
  // live slider overrides) so the analysis matches what the Decision tab
  // currently shows.
  const params = currentEffectiveParams();

  state.sensitivityTabResult = computeFullSensitivity(modelId, runner, params);

  const note = document.getElementById('sensitivity-stale-note');
  if (note) note.classList.add('hidden');

  renderSensitivityCharts();
}

function renderSensitivityCharts() {
  const sens = state.sensitivityTabResult;
  if (!sens) return;

  document.getElementById('sensitivity-results').classList.remove('hidden');

  const benefitUnits = state.modelResult?.units?.benefit || MODEL_META[state.currentModel]?.benefitUnits || '$/day';

  // Tornado chart
  if (sens.tornado) {
    const tornadoData = sens.tornado.rankings.map(r => ({
      label: humanParamName(r.parameter),
      lowDelta: r.lowDelta,
      highDelta: r.highDelta,
      swing: r.swing,
      baseline: r.baselineValue,
    }));
    renderTornadoChart(document.getElementById('tornado-chart'), {
      data: tornadoData,
      title: `Tornado Sensitivity: Recommended-Policy Net Benefit (${benefitUnits})`,
    });
  }

  // Frontier heatmap
  if (sens.frontier) {
    renderHeatmap(document.getElementById('frontier-chart'), {
      grid: sens.frontier.grid,
      xValues: sens.frontier.param2Values,
      yValues: sens.frontier.param1Values,
      policies: sens.frontier.policies,
      xLabel: humanParamName(sens.frontier.param2),
      yLabel: humanParamName(sens.frontier.param1),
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
      { label: `5th Percentile (${benefitUnits})`, value: formatCurrency(sens.monteCarlo.percentiles.p5, benefitUnits) },
      { label: `50th Percentile (${benefitUnits})`, value: formatCurrency(sens.monteCarlo.percentiles.p50, benefitUnits) },
      { label: `95th Percentile (${benefitUnits})`, value: formatCurrency(sens.monteCarlo.percentiles.p95, benefitUnits) },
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
  const sens = state.sensitivityTabResult;
  if (!sens?.paramRanges) return;

  const select1 = document.getElementById('frontier-param1');
  const select2 = document.getElementById('frontier-param2');

  const params = Object.keys(sens.paramRanges);

  select1.innerHTML = params.map(p =>
    `<option value="${p}" ${p === sens.frontierParam1 ? 'selected' : ''}>${escapeHtml(humanParamName(p))}</option>`
  ).join('');

  select2.innerHTML = params.map(p =>
    `<option value="${p}" ${p === sens.frontierParam2 ? 'selected' : ''}>${escapeHtml(humanParamName(p))}</option>`
  ).join('');
}

function updateFrontier() {
  const sens = state.sensitivityTabResult;
  if (!sens || !sens.paramRanges) return;

  const modelId = state.currentModel;
  const runner = MODEL_RUNNERS[modelId];
  // Recompute from the active merged parameters so the frontier always
  // reflects the current slider positions, even after the payload was
  // marked stale by a slider move.
  const params = currentEffectiveParams();

  const param1 = document.getElementById('frontier-param1').value;
  const param2 = document.getElementById('frontier-param2').value;

  const frontier = computeFrontierUpdate(runner, params, sens.paramRanges, param1, param2);
  if (!frontier) return;

  sens.frontier = frontier;
  sens.frontierParam1 = param1;
  sens.frontierParam2 = param2;

  renderHeatmap(document.getElementById('frontier-chart'), {
    grid: frontier.grid,
    xValues: frontier.param2Values,
    yValues: frontier.param1Values,
    policies: frontier.policies,
    xLabel: humanParamName(frontier.param2),
    yLabel: humanParamName(frontier.param1),
  });
}

// ============================================================================
// EXPORT TAB
// ============================================================================

/**
 * Sensitivity payload to include in exports: prefer a fresh (non-stale)
 * full Sensitivity-tab analysis when one exists, otherwise the live quick
 * payload that always matches the current slider positions.
 */
function sensitivityForExport() {
  const tab = state.sensitivityTabResult;
  if (tab && !tab.stale) return tab;
  return state.sensitivityResult;
}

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
    const sens = sensitivityForExport();
    const exportState = {
      model: state.currentModel,
      params: state.modelResult.params,
      metrics: state.modelResult.metrics,
      recommendation: state.modelResult.recommendation,
      policies: state.modelResult.policies,
      sensitivity: sens ? {
        tornado: sens.tornado,
        flipThreshold: sens.flipThreshold,
        monteCarlo: sens.monteCarlo ? {
          percentiles: sens.monteCarlo.percentiles,
          flipProbability: sens.monteCarlo.flipProbability,
          policyCounts: sens.monteCarlo.policyCounts,
          nSamples: sens.monteCarlo.nSamples,
          seed: sens.monteCarlo.seed,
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
      sensitivityForExport(),
      state.validationResult
    );
    downloadFile(md, `equilibria-${state.currentModel}-brief.md`, 'text/markdown');
  });
}

// ============================================================================
// UTILITIES
// ============================================================================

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
// GUIDED WALKTHROUGH
// ============================================================================

let walkthrough = null;

function initWalkthrough() {
  const btn = document.getElementById('show-me-btn');
  if (!btn) return;
  walkthrough = createWalkthrough({
    getState: () => state,
    showTab,
    loadScenario,
    runValidation,
    verdictSentence: () => buildVerdict(state.modelResult, state.sensitivityResult, MODEL_META[state.currentModel]),
    // The walkthrough switches scenarios mid-tour, which clears slider
    // overrides; on exit this restores the visitor's exact prior overrides.
    restoreParams: (overrides) => {
      state.paramOverrides = { ...overrides };
      renderScenarioParams();
      runSimulation();
    },
  });
  btn.addEventListener('click', () => walkthrough.start());
}

// ============================================================================
// INIT
// ============================================================================

function init() {
  initTheme();
  initTabs();
  initExport();
  initWalkthrough();

  document.getElementById('theme-toggle').addEventListener('click', toggleTheme);
  document.getElementById('run-simulation').addEventListener('click', runSimulation);
  document.getElementById('reset-params').addEventListener('click', resetScenarioParams);
  document.getElementById('run-validation').addEventListener('click', runValidation);
  document.getElementById('run-sensitivity').addEventListener('click', runSensitivity);
  document.getElementById('update-frontier').addEventListener('click', updateFrontier);

  // Model card load buttons
  document.querySelectorAll('.load-model').forEach(btn => {
    btn.addEventListener('click', () => {
      loadScenario(btn.dataset.model);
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

  // Auto-run first simulation so the decision card is live on first paint
  runSimulation();
}

// Module scripts execute after the document is parsed, so init can run
// immediately instead of waiting for DOMContentLoaded.
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
