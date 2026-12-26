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
  renderEvidenceChart,
  renderTornadoChart,
  renderHeatmap,
  renderPercentileBand,
  renderConvergenceChart,
} from './charts.js';

import { buildVerdict } from './verdict.js';
import { createWalkthrough } from './walkthrough.js';
import { SLIDER_DEFS, sliderReadout } from './params.js';

// ============================================================================
// STATE
// ============================================================================

const state = {
  currentModel: null,
  modelResult: null,
  sensitivityResult: null,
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
    flipParam: 'returnRate',
    flipParamLabel: 'returnRate',
    flipParamUnits: 'return ratio',
    flipRange: { low: 0.3, high: 1.2 },
  },
  'er-surge': {
    benefitUnits: '$/day',
    flipParam: 'surgeMultiplier',
    flipParamLabel: 'surgeMultiplier',
    flipParamUnits: 'x baseline',
    flipRange: { low: 1.0, high: 3.0 },
  },
  'reservoir': {
    benefitUnits: '$/year',
    flipParam: 'baseWithdrawal',
    flipParamLabel: 'baseWithdrawal',
    flipParamUnits: 'AF/day',
    flipRange: { low: 10, high: 70 },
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
  if (state.sensitivityResult) renderSensitivityCharts();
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
    renderScenarioParams();
  }
  const runner = MODEL_RUNNERS[modelId];
  const params = currentEffectiveParams();
  state.modelResult = runner(params);

  // Also run quick sensitivity for decision card and hero evidence chart
  state.sensitivityResult = runQuickSensitivity(modelId, params);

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

function runQuickSensitivity(modelId, baseParams) {
  const runner = MODEL_RUNNERS[modelId];
  const defaults = baseParams ?? MODEL_DEFAULTS[modelId];
  const meta = MODEL_META[modelId];

  // Always rank Tornado and Monte Carlo on the recommended-policy net benefit
  const metricKey = 'recommendation.netBenefit';
  let paramRanges = {};

  if (modelId === 'bike-share') {
    paramRanges = {
      returnRate: { low: 0.3, high: 1.2 },
      baseDepartureRate: { low: 2.0, high: 5.0 },
      lostTripPenalty: { low: 1.0, high: 5.0 },
      rebalancingCostPerBike: { low: 1.0, high: 8.0 },
    };
  } else if (modelId === 'er-surge') {
    paramRanges = {
      surgeMultiplier: { low: 1.0, high: 3.0 },
      baseArrivalRate: { low: 4.0, high: 10.0 },
      numDoctors: { low: 3, high: 6 },
      serviceRate: { low: 1.5, high: 3.0 },
    };
  } else if (modelId === 'reservoir') {
    paramRanges = {
      baseWithdrawal: { low: 20, high: 60 },
      baseInflow: { low: 30, high: 70 },
      evapCoeff: { low: 15, high: 45 },
    };
  }

  const tornado = tornadoSensitivity(runner, defaults, paramRanges, metricKey);
  const flipThreshold = findFlipThreshold(
    runner,
    defaults,
    meta.flipParam,
    meta.flipRange.low,
    meta.flipRange.high,
    1e-6,
    { steps: 80, units: meta.flipParamUnits }
  );

  // Quick Monte Carlo (fewer samples for UI responsiveness)
  const distributions = {};
  for (const [param, range] of Object.entries(paramRanges)) {
    distributions[param] = { type: 'uniform', low: range.low, high: range.high };
  }
  const monteCarlo = monteCarloAnalysis(runner, defaults, distributions, metricKey, 200, 42);

  return { tornado, flipThreshold, monteCarlo };
}

function formatSignedCurrency(val, units) {
  const sign = val >= 0 ? '+' : '-';
  return `${sign}$${formatNumber(Math.abs(val))} ${units}`;
}

function formatFlipTransition(flip, ft, benefitUnits) {
  const paramName = ft.parameter || 'parameter';
  const paramUnits = ft.units ? ` ${ft.units}` : '';
  const cur = ft.currentValue;
  let direction = 'crosses';
  if (typeof cur === 'number' && isFinite(cur)) {
    direction = flip.value >= cur ? 'rises above' : 'drops below';
  }
  const fromName = flip.fromPolicyName || flip.fromPolicy;
  const toName = flip.toPolicyName || flip.toPolicy;
  const marginStr = typeof flip.marginAtFlip === 'number'
    ? `$${formatNumber(flip.marginAtFlip)} ${benefitUnits} margin`
    : '';
  const residualStr = typeof flip.indifferenceResidual === 'number'
    ? `residual $${formatNumber(flip.indifferenceResidual)}`
    : '';
  const verifiedStr = flip.verifiedContinuous === false ? ' (discontinuous)' : '';
  return {
    direction,
    text: `${paramName} ${direction} ${flip.value.toFixed(4)}${paramUnits}: ${fromName} -> ${toName}`,
    marginStr,
    residualStr,
    verifiedStr,
  };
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
      flipEl.textContent = `No flip across ${ft.parameter} [${ft.range.low}, ${ft.range.high}] ${ft.units}`;
    } else {
      const itemsHtml = ft.flips.map((f) => {
        const formatted = formatFlipTransition(f, ft, benefitUnits);
        const detailStr = [formatted.marginStr, formatted.residualStr].filter(Boolean).join(', ');
        return `<div class="flip-entry">${escapeHtml(formatted.text)} <span class="flip-margin">(${escapeHtml(detailStr)})${escapeHtml(formatted.verifiedStr)}</span></div>`;
      }).join('');
      flipEl.innerHTML = `<div class="flip-list">${itemsHtml}</div>`;
    }
  }

  // Summary text with explicit units and structured flip transitions
  const summary = document.getElementById('decision-summary');
  const topParam = sens?.tornado?.rankings?.[0];
  let summaryText = `Recommended: ${result.recommendation.name} (${formatSignedCurrency(benefit, benefitUnits)}). ${result.recommendation.description}`;
  if (topParam) {
    summaryText += ` Most sensitive to ${topParam.parameter} (recommended-policy swing: $${formatNumber(topParam.swing)} ${benefitUnits}).`;
  }
  if (sens?.flipThreshold?.primaryFlip) {
    const pf = sens.flipThreshold.primaryFlip;
    const formatted = formatFlipTransition(pf, sens.flipThreshold, benefitUnits);
    const detailParts = [formatted.marginStr, formatted.residualStr].filter(Boolean).join(', ');
    summaryText += ` Nearest flip when ${formatted.text} (${detailParts})${formatted.verifiedStr}.`;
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
    label: `Flip: ${f.value.toFixed(3)}${typeof f.indifferenceResidual === 'number' ? ` (res $${formatNumber(f.indifferenceResidual)})` : ''}${f.verifiedContinuous === false ? ' [discontinuous]' : ''}`,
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
        { min: rCrit, max: high, label: 'Healthy Regime (r >= r_crit)', color: '#22c55e' },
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
    titleEl.textContent = 'Decision Evidence: Three-Regime ER Policy Frontier vs Surge Multiplier';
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
      <td>$${escapeHtml(formatNumber(policy.cost))} ${escapeHtml(costUnits)}</td>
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
    rCrit: 'Critical Return Rate (r_crit)',
  };
  const SKIP_KEYS = new Set(['netSocialValue', 'equilibriumError']);

  for (const [key, value] of Object.entries(result.metrics)) {
    if (SKIP_KEYS.has(key)) continue;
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
  const defaults = currentEffectiveParams();
  const meta = MODEL_META[modelId];

  // Rank Tornado and Monte Carlo on the recommended-policy decision metric
  const metricKey = 'recommendation.netBenefit';
  let paramRanges = {};
  let frontierParam1 = '';
  let frontierParam2 = '';
  let frontierRange1 = { min: 0, max: 1 };
  let frontierRange2 = { min: 0, max: 1 };

  if (modelId === 'bike-share') {
    paramRanges = {
      returnRate: { low: 0.3, high: 1.2 },
      baseDepartureRate: { low: 2.0, high: 5.0 },
      lostTripPenalty: { low: 1.0, high: 5.0 },
      rebalancingCostPerBike: { low: 1.0, high: 8.0 },
    };
    frontierParam1 = 'returnRate';
    frontierParam2 = 'rebalancingCostPerBike';
    frontierRange1 = { min: 0.3, max: 1.2 };
    frontierRange2 = { min: 1.0, max: 8.0 };
  } else if (modelId === 'er-surge') {
    paramRanges = {
      surgeMultiplier: { low: 1.0, high: 3.0 },
      baseArrivalRate: { low: 4.0, high: 10.0 },
      numDoctors: { low: 3, high: 6 },
      serviceRate: { low: 1.5, high: 3.0 },
    };
    frontierParam1 = 'surgeMultiplier';
    frontierParam2 = 'numDoctors';
    frontierRange1 = { min: 1.0, max: 3.0 };
    frontierRange2 = { min: 2, max: 8 };
  } else if (modelId === 'reservoir') {
    paramRanges = {
      baseWithdrawal: { low: 20, high: 60 },
      baseInflow: { low: 30, high: 70 },
      evapCoeff: { low: 15, high: 45 },
      evapExponent: { low: 1.0, high: 2.0 },
    };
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
    runner, defaults, frontierParam1, frontierRange1.min, frontierRange1.max, 1e-6,
    { steps: 80, units: meta.flipParamUnits }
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

  const benefitUnits = state.modelResult?.units?.benefit || MODEL_META[state.currentModel]?.benefitUnits || '$/day';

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
      { label: `5th Percentile (${benefitUnits})`, value: '$' + formatNumber(sens.monteCarlo.percentiles.p5) },
      { label: `50th Percentile (${benefitUnits})`, value: '$' + formatNumber(sens.monteCarlo.percentiles.p50) },
      { label: `95th Percentile (${benefitUnits})`, value: '$' + formatNumber(sens.monteCarlo.percentiles.p95) },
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
  const defaults = currentEffectiveParams();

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
