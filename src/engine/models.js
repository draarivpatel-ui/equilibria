/**
 * Equilibria Mathematical Models
 * Three contrasting real-world dynamical systems with analytical validation.
 * Pure JS ES module. Zero dependencies. Zero unseeded randomness.
 */

import { integrateRK4, integrateAdaptive, rk4Step } from './ode.js';

// ============================================================================
// MODEL 1: BIKE-SHARE NETWORK & STATION COLLAPSE
// ============================================================================

/**
 * Bike-share station model: multi-station nonlinear coupled heterogeneous ODE.
 *
 * State per station i: B_i(t) = bikes at station i, in [0, C]
 *
 * Heterogeneous station outbound demand rate:
 *   d_i = baseDepartureRate * demandWeights[i]   (mean(demandWeights) = 1.0)
 *
 * Smooth physical availability factors:
 *   availOut(B) = B / (B + kEmpty)           (0 when B <= 0)
 *   availIn(B)  = (C - B) / ((C - B) + kFull) (0 when B >= C)
 *
 * Fulfilled departures from station i:
 *   dep_i(B) = d_i * availOut(B_i, kEmpty)
 *
 * Coupled origin-destination inbound return demand at station j:
 *   W[i][j] = fraction of riders departing station i heading to station j
 *             (row-stochastic: sum_j W[i][j] = 1)
 *   inflowDemand_j(B) = returnRate * sum_i [
 *     couplingStrength * dep_i(B) + (1 - couplingStrength) * d_i
 *   ] * W[i][j]
 *   fulfilledReturns_j(B) = inflowDemand_j(B) * availIn(B_j, C, kFull)
 *
 * Rebalancing transfer (trucks restoring bikes when B_j < targetLevel * C):
 *   u_rebal_j = rebalanceRate * max(0, targetLevel * C - B_j)
 *
 * ODE:
 *   dB_j/dt = fulfilledReturns_j(B) - dep_j(B) + u_rebal_j
 *
 * Network-aggregate critical return rate r_crit (no rebalancing): derived from
 * summing dB_j/dt = 0 over all stations at the service threshold B_min (using
 * sum_j W[i][j] = 1):
 *   r_crit = availOut(B_min) /
 *     (availIn(B_min) * (couplingStrength * availOut(B_min) + (1 - couplingStrength)))
 */

export const BIKE_SHARE_STATION_NAMES_5 = [
  'Downtown Hub',
  'Transit Center',
  'University',
  'Waterfront',
  'Residential',
];

export const BIKE_SHARE_DEMAND_WEIGHTS_5 = [1.35, 1.15, 1.0, 0.85, 0.65];

// Row-stochastic origin-destination flow matrix W[origin][destination]
export const BIKE_SHARE_TRANSFER_MATRIX_5 = [
  [0.24, 0.28, 0.22, 0.15, 0.11],
  [0.28, 0.20, 0.23, 0.16, 0.13],
  [0.26, 0.23, 0.20, 0.18, 0.13],
  [0.24, 0.21, 0.20, 0.20, 0.15],
  [0.25, 0.21, 0.18, 0.18, 0.18],
];

export const BIKE_SHARE_DEFAULTS = {
  numStations: 5,
  capacityPerStation: 20,
  baseDepartureRate: 3.0,      // mean potential departures/hour/station
  returnRate: 0.85,             // fraction of departures that return as arrivals
  couplingStrength: 0.5,        // fraction of arrivals coupled directly to active inter-station departures
  rebalanceRate: 0,             // bikes/hr/station restored by rebalancing (0 = status quo)
  targetedRebalanceRate: 1.5,   // rebalance rate used by Targeted Rebalancing policy
  targetLevel: 0.35,            // target fraction of capacity for rebalancing trucks
  kEmpty: 0.5,                  // smooth availability constant near empty
  kFull: 0.5,                   // smooth availability constant near full
  serviceThreshold: 1.0,        // B_min: bikes below this count as "empty station"
  tripValue: 4.5,               // $ value per completed trip
  lostTripPenalty: 3.5,         // $ penalty per lost trip (stockout or full-dock block)
  rebalancingCostPerBike: 2.0,  // $ per bike moved by truck
  truckFixedCost: 65.0,         // $ fixed cost per truck dispatch day
  expansionDailyCost: 110.0,    // $ per day amortized fleet expansion cost
  expansionFactor: 1.5,         // capacity multiplier for Full Fleet Expansion
  simHours: 24,
  dt: 0.05,
};

/**
 * Build deterministic heterogeneous station demand weights and row-stochastic
 * origin-destination transfer matrix for any station count n.
 */
export function getBikeShareNetwork(params = {}) {
  const p = { ...BIKE_SHARE_DEFAULTS, ...params };
  const n = p.numStations;

  let demandWeights;
  if (Array.isArray(p.demandWeights) && p.demandWeights.length === n) {
    demandWeights = p.demandWeights.slice();
  } else if (n === 1) {
    demandWeights = [1.0];
  } else if (n === 5) {
    demandWeights = BIKE_SHARE_DEMAND_WEIGHTS_5.slice();
  } else {
    demandWeights = [];
    for (let i = 0; i < n; i++) {
      // Linearly spaced from 1.35 down to 0.65 (exact mean = 1.0)
      demandWeights.push(1.35 - (0.7 * i) / (n - 1));
    }
  }

  let transferMatrix;
  if (Array.isArray(p.transferMatrix) && p.transferMatrix.length === n) {
    transferMatrix = p.transferMatrix.map(row => row.slice());
  } else if (n === 1) {
    transferMatrix = [[1.0]];
  } else if (n === 5) {
    transferMatrix = BIKE_SHARE_TRANSFER_MATRIX_5.map(row => row.slice());
  } else {
    // Deterministic row-stochastic matrix weighted toward demand hubs with
    // strong off-diagonal neighbor coupling
    transferMatrix = [];
    for (let i = 0; i < n; i++) {
      const row = new Array(n);
      let rowSum = 0;
      for (let j = 0; j < n; j++) {
        const dist = Math.min(Math.abs(i - j), n - Math.abs(i - j));
        const proximity = dist === 0 ? 0.9 : 1.0 / (0.6 + dist);
        const w = demandWeights[j] * proximity;
        row[j] = w;
        rowSum += w;
      }
      for (let j = 0; j < n; j++) row[j] /= rowSum;
      transferMatrix.push(row);
    }
  }

  const stationNames = n === 5
    ? BIKE_SHARE_STATION_NAMES_5.slice()
    : Array.from({ length: n }, (_, i) => `Station ${i + 1}`);

  // Compute per-station inflow-to-outflow ratio phi_j = (sum_i d_i * W[i][j]) / d_j
  const inflowRatios = new Array(n);
  for (let j = 0; j < n; j++) {
    let inflowWeight = 0;
    for (let i = 0; i < n; i++) {
      inflowWeight += demandWeights[i] * transferMatrix[i][j];
    }
    inflowRatios[j] = demandWeights[j] > 0 ? inflowWeight / demandWeights[j] : 1.0;
  }

  return { demandWeights, transferMatrix, stationNames, inflowRatios };
}

/**
 * Smooth outbound availability: fraction of departure demand fulfilled.
 * availOut(B) = B / (B + kEmpty), clamped to 0 when B <= 0.
 */
export function availOut(B, kEmpty) {
  if (B <= 0) return 0;
  return B / (B + kEmpty);
}

/**
 * Smooth inbound availability: fraction of return demand fulfilled.
 * availIn(B) = (C - B) / ((C - B) + kFull), clamped to 0 when B >= C.
 */
export function availIn(B, C, kFull) {
  const docks = C - B;
  if (docks <= 0) return 0;
  return docks / (docks + kFull);
}

/**
 * Network-aggregate critical return rate r_crit without rebalancing.
 * Derived from the exact coupled network ODE balance summed over all stations
 * at the service threshold B_min (using row-stochasticity sum_j W[i][j] = 1):
 *   r_crit * [couplingStrength * availOut(B_min) + (1 - couplingStrength)] * availIn(B_min)
 *     = availOut(B_min)
 * When returnRate < r_crit, network-average steady-state bikes collapse below B_min.
 */
export function bikeShareCriticalReturnRate(params = {}) {
  const p = { ...BIKE_SHARE_DEFAULTS, ...params };
  const Bmin = p.serviceThreshold;
  const C = p.capacityPerStation;
  const aOut = availOut(Bmin, p.kEmpty);
  const aIn = availIn(Bmin, C, p.kFull);
  if (aIn <= 0) return 1.0;
  const c = Math.max(0, Math.min(1, p.couplingStrength ?? 0));
  const couplingFactor = c * aOut + (1 - c);
  if (couplingFactor <= 0) return 1.0;
  return aOut / (aIn * couplingFactor);
}

/**
 * Bike-share coupled heterogeneous ODE derivative function.
 * State: [B_0, B_1, ..., B_{n-1}] where B_i = bikes at station i.
 */
export function bikeShareDerivative(t, y, params = {}) {
  const p = { ...BIKE_SHARE_DEFAULTS, ...params };
  const n = p.numStations;
  const C = p.capacityPerStation;
  const c = Math.max(0, Math.min(1, p.couplingStrength ?? 0));
  const { demandWeights, transferMatrix } = getBikeShareNetwork(p);

  const dArr = new Array(n);
  const dep = new Array(n);
  for (let i = 0; i < n; i++) {
    const B = Math.max(0, Math.min(C, y[i]));
    dArr[i] = p.baseDepartureRate * demandWeights[i];
    dep[i] = dArr[i] * availOut(B, p.kEmpty);
  }

  const dydt = new Array(n);
  for (let j = 0; j < n; j++) {
    const rawB = y[j];
    const B = Math.max(0, Math.min(C, rawB));

    // Coupled inter-station rider flow + in-transit ambient return pool
    let sourceFlow = 0;
    for (let i = 0; i < n; i++) {
      sourceFlow += (c * dep[i] + (1 - c) * dArr[i]) * transferMatrix[i][j];
    }
    const inboundDemand = p.returnRate * sourceFlow;
    const fulfilledReturns = inboundDemand * availIn(B, C, p.kFull);

    // Explicit physical rebalancing: trucks restore bikes when B < target
    let uRebal = 0;
    if (p.rebalanceRate > 0) {
      const targetBikes = p.targetLevel * C;
      uRebal = p.rebalanceRate * Math.max(0, targetBikes - B);
    }

    let net = fulfilledReturns - dep[j] + uRebal;

    // Hard boundary clamping: prevent state leaving [0, C]
    if (rawB <= 0 && net < 0) net = 0;
    if (rawB >= C && net > 0) net = 0;

    dydt[j] = net;
  }

  return dydt;
}

/**
 * Run bike-share simulation and compute decision metrics.
 * All economics are computed from the integrated 24-hour trajectory.
 */
export function runBikeShareSimulation(params = {}) {
  const { _skipPolicies, _skipSteadyStateCheck, ...userParams } = params;
  const p = { ...BIKE_SHARE_DEFAULTS, ...userParams };
  const n = p.numStations;
  const C = p.capacityPerStation;
  const c = Math.max(0, Math.min(1, p.couplingStrength ?? 0));
  const { demandWeights, transferMatrix, stationNames, inflowRatios } = getBikeShareNetwork(p);

  // Initial state: half-full stations (or user-specified initialBikes)
  const initialBikes = p.initialBikes ?? C / 2;
  const y0 = Array.isArray(initialBikes) ? initialBikes.slice(0, n) : new Array(n).fill(initialBikes);

  const f = (t, y) => bikeShareDerivative(t, y, p);
  const result = integrateRK4(f, y0, 0, p.simHours, p.dt);

  // Integrate economics from the actual coupled heterogeneous trajectory
  const T = result.t.length;
  const dArr = demandWeights.map(w => p.baseDepartureRate * w);

  let totalCompletedTrips = 0;   // integrated fulfilled departures
  let totalLostFromEmpty = 0;    // integrated unfulfilled departures (stockouts)
  let totalLostFromFull = 0;     // integrated blocked returns (full docks)
  let totalStockoutHours = 0;    // time-station samples below service threshold
  let totalFullHours = 0;        // time-station samples at capacity
  let totalBikes = 0;
  let totalBikesMoved = 0;       // integrated rebalancing transfers

  for (let k = 0; k < T; k++) {
    const tk = result.t[k];
    const dtK = k < T - 1 ? result.t[k + 1] - tk : p.dt;

    const dep = new Array(n);
    for (let i = 0; i < n; i++) {
      const B = Math.max(0, Math.min(C, result.y[k][i]));
      dep[i] = dArr[i] * availOut(B, p.kEmpty);
    }

    for (let j = 0; j < n; j++) {
      const B = Math.max(0, Math.min(C, result.y[k][j]));
      totalBikes += B;

      const aOut = availOut(B, p.kEmpty);
      const aIn = availIn(B, C, p.kFull);

      let sourceFlow = 0;
      for (let i = 0; i < n; i++) {
        sourceFlow += (c * dep[i] + (1 - c) * dArr[i]) * transferMatrix[i][j];
      }
      const inboundDemand = p.returnRate * sourceFlow;

      totalCompletedTrips += dep[j] * dtK;
      totalLostFromEmpty += dArr[j] * (1 - aOut) * dtK;
      totalLostFromFull += inboundDemand * (1 - aIn) * dtK;

      if (B < p.serviceThreshold) totalStockoutHours += dtK;
      if (B >= C - 1e-9) totalFullHours += dtK;

      if (p.rebalanceRate > 0) {
        const targetBikes = p.targetLevel * C;
        totalBikesMoved += p.rebalanceRate * Math.max(0, targetBikes - B) * dtK;
      }
    }
  }

  const avgBikesPerStation = totalBikes / (T * n);
  const emptyStationFraction = totalStockoutHours / (p.simHours * n);
  const fullStationFraction = totalFullHours / (p.simHours * n);

  const completedTripsPerDay = totalCompletedTrips;
  const lostTripsPerDay = totalLostFromEmpty + totalLostFromFull;

  // Rebalancing cost from actual bikes moved
  const rebalancingCostPerDay = p.rebalanceRate > 0
    ? totalBikesMoved * p.rebalancingCostPerBike + p.truckFixedCost
    : 0;

  // Net benefit: real economic value from the simulated trajectory ($/day)
  const grossValue = completedTripsPerDay * p.tripValue;
  const lostPenalty = lostTripsPerDay * p.lostTripPenalty;
  const netBenefitPerDay = grossValue - lostPenalty - rebalancingCostPerDay;

  // Critical return rate from the same coupled network ODE balance
  const rCrit = bikeShareCriticalReturnRate(p);
  const isBelowCritical = p.returnRate < rCrit;

  // Policy comparison (skip when called internally from computeBikeSharePolicies)
  let policies = [];
  let recommendation = null;
  if (!_skipPolicies) {
    policies = computeBikeSharePolicies(p);
    recommendation = selectBestPolicy(policies);
  }

  return {
    model: 'bike-share',
    units: { benefit: '$/day', cost: '$/day', time: 'hours' },
    stationNames,
    network: { demandWeights, transferMatrix, inflowRatios },
    params: p,
    trajectory: result,
    metrics: {
      avgBikesPerStation,
      emptyStationFraction,
      fullStationFraction,
      completedTripsPerDay,
      lostTripsPerDay,
      lostTripsFromEmpty: totalLostFromEmpty,
      lostTripsFromFull: totalLostFromFull,
      rebalancingCostPerDay,
      totalBikesMoved,
      grossValuePerDay: grossValue,
      lostPenaltyPerDay: lostPenalty,
      netBenefitPerDay,
      netSocialValue: netBenefitPerDay, // backwards-compatible alias
      rCrit,
      isBelowCritical,
      stockoutProbability: emptyStationFraction,
    },
    policies,
    recommendation,
  };
}

/**
 * Compute three policy options for bike-share.
 * Every policy is a real re-simulation with zero hardcoded multipliers.
 */
export function computeBikeSharePolicies(params) {
  const p = { ...BIKE_SHARE_DEFAULTS, ...params };

  // Policy A: Status Quo (no rebalancing, no expansion)
  const statusQuo = runBikeShareSimulation({
    ...p,
    rebalanceRate: 0,
    _skipPolicies: true,
  });

  // Policy B: Targeted Rebalancing (trucks restore bikes toward target level)
  const targeted = runBikeShareSimulation({
    ...p,
    rebalanceRate: p.targetedRebalanceRate,
    _skipPolicies: true,
  });

  // Policy C: Full Fleet Expansion (50% more capacity and initial bikes,
  // 25% of targeted truck rebalancing rate, amortized daily expansion cost)
  const expandedCapacity = Math.round(p.capacityPerStation * p.expansionFactor);
  const expandedInitial = Math.round((p.initialBikes ?? p.capacityPerStation / 2) * p.expansionFactor);
  const expanded = runBikeShareSimulation({
    ...p,
    capacityPerStation: expandedCapacity,
    initialBikes: expandedInitial,
    rebalanceRate: p.targetedRebalanceRate * 0.25,
    _skipPolicies: true,
  });
  const expandedNetBenefit = expanded.metrics.netBenefitPerDay - p.expansionDailyCost;

  return [
    {
      id: 'status-quo',
      name: 'Status Quo',
      description: 'No intervention. Accept current stockout and full-station rates.',
      netBenefit: statusQuo.metrics.netBenefitPerDay,
      cost: 0,
      units: '$/day',
      metrics: statusQuo.metrics,
    },
    {
      id: 'targeted-rebalancing',
      name: 'Targeted Rebalancing',
      description: 'Dispatch trucks to move bikes toward target levels when stations run low.',
      netBenefit: targeted.metrics.netBenefitPerDay,
      cost: targeted.metrics.rebalancingCostPerDay,
      units: '$/day',
      metrics: targeted.metrics,
    },
    {
      id: 'full-fleet-expansion',
      name: 'Full Fleet Expansion',
      description: `Add ${Math.round((p.expansionFactor - 1) * 100)}% more bikes and docks system-wide with light rebalancing.`,
      netBenefit: expandedNetBenefit,
      cost: p.expansionDailyCost + expanded.metrics.rebalancingCostPerDay,
      units: '$/day',
      metrics: { ...expanded.metrics, netBenefitPerDay: expandedNetBenefit },
    },
  ];
}

/**
 * Select the best policy by net benefit (with relative tie tolerance favoring
 * lower-index baseline policy on numerical ties). Uses a relative tolerance
 * scaled to the magnitude of the best value so large-dollar comparisons
 * are not decided by floating-point ULP noise.
 */
export function selectBestPolicy(policies) {
  let best = policies[0];
  for (const p of policies) {
    const tol = 1e-9 * Math.max(1, Math.abs(best.netBenefit), Math.abs(p.netBenefit));
    if (p.netBenefit > best.netBenefit + tol) best = p;
  }
  return best;
}

// ============================================================================
// MODEL 2: HOSPITAL ER TRIAGE QUEUE UNDER SURGE
// ============================================================================

/**
 * ER Surge Model: M/M/c queue + time-varying arrival fluid ODE.
 *
 * Baseline steady-state: Erlang-C formula (valid when rho_base < 1).
 * Transient surge: fluid ODE dQ/dt = lambda(t) - mu * min(Q, c).
 *
 * Default parameters set lambda_surge > c * mu so the 4-hour surge
 * genuinely builds a transient queue (peakQueue > 0, avgWaitMinutes > 0)
 * while rho_base < 1 keeps the baseline Erlang-C finite and valid.
 *
 * All policies are real re-simulations with zero hardcoded multipliers.
 */

export const ER_DEFAULTS = {
  numDoctors: 4,              // c: number of doctors/nurses
  baseArrivalRate: 6.0,       // patients/hour (baseline)
  serviceRate: 2.0,           // patients/hour per server (mu)
  surgeMultiplier: 1.6,       // lambda_surge = 9.6/hr > 4*2 = 8.0/hr capacity
  surgeStartHour: 8,
  surgeEndHour: 12,           // 4-hour surge window
  simHours: 24,
  dt: 0.05,
  waitThreshold: 30,          // minutes
  extraDoctors: 2,            // additional doctors for Hire Extra Staff policy
  surgeExtraDoctors: 0,       // extra doctors on duty ONLY during the surge window (0 = status quo)
  extraStaffCostPerHour: 45.0,// $ per hour per extra doctor
  diversionFraction: 0.3,     // fraction of surge arrivals diverted
  diversionCostPerDay: 100.0, // $ daily cost of diversion/triage program
  patientWaitCostPerHour: 12.0, // cost of patient waiting (dissatisfaction, risk)
};

/**
 * Erlang-C formula: probability that an arriving customer must wait.
 * Valid for rho < 1. Returns 1.0 when rho >= 1 (unstable).
 */
export function erlangC(lambda, mu, c) {
  const rho = lambda / (c * mu);
  if (rho >= 1) return 1.0;

  const a = lambda / mu;

  let sum = 0;
  let term = 1;
  for (let k = 0; k < c; k++) {
    if (k > 0) term *= a / k;
    sum += term;
  }

  const lastTerm = term * a / c / (1 - rho);
  return lastTerm / (sum + lastTerm);
}

/**
 * Average number of customers waiting in queue (Lq) for M/M/c.
 */
export function erlangLq(lambda, mu, c) {
  const rho = lambda / (c * mu);
  if (rho >= 1) return Infinity;
  const pWait = erlangC(lambda, mu, c);
  return pWait * rho / (1 - rho);
}

/**
 * Average wait time in queue (Wq) for M/M/c via Little's Law.
 */
export function erlangWq(lambda, mu, c) {
  const Lq = erlangLq(lambda, mu, c);
  if (!isFinite(Lq)) return Infinity;
  return Lq / lambda;
}

/**
 * Time-varying arrival rate with surge window.
 */
export function erArrivalRate(t, params) {
  const p = { ...ER_DEFAULTS, ...params };
  const hourOfDay = t % 24;
  if (hourOfDay >= p.surgeStartHour && hourOfDay < p.surgeEndHour) {
    return p.baseArrivalRate * p.surgeMultiplier;
  }
  return p.baseArrivalRate;
}

/**
 * Doctors on duty at time t. Extra surge staff are present ONLY inside the
 * [surgeStartHour, surgeEndHour) window, matching how the Hire Extra Staff
 * policy is described and costed (2 doctors for 4 hours at $45/hr = $360/day).
 */
export function erDoctorsOnDuty(t, params) {
  const p = { ...ER_DEFAULTS, ...params };
  const h = t % 24;
  return p.numDoctors + (h >= p.surgeStartHour && h < p.surgeEndHour ? (p.surgeExtraDoctors ?? 0) : 0);
}

/**
 * ER fluid ODE derivative.
 * State: [Q] where Q = number of patients in system (waiting + in service)
 * dQ/dt = lambda(t) - mu * min(Q, c)
 */
export function erDerivative(t, y, params) {
  const p = { ...ER_DEFAULTS, ...params };
  const rawQ = y[0];
  const Q = Math.max(0, rawQ);
  const lambda = erArrivalRate(t, p);
  const c = erDoctorsOnDuty(t, p);
  const mu = p.serviceRate;

  let departureRate;
  if (Q <= c) {
    departureRate = mu * Q;
  } else {
    departureRate = mu * c;
  }

  let dQ = lambda - departureRate;
  if (rawQ <= 0 && dQ < 0) dQ = 0;

  return [dQ];
}

/**
 * Run ER surge simulation. All metrics from the integrated fluid ODE.
 */
export function runERSimulation(params = {}) {
  const { _skipPolicies, _skipSteadyStateCheck, ...userParams } = params;
  const p = { ...ER_DEFAULTS, ...userParams };

  const y0 = [p.numDoctors * 0.5];
  const f = (t, y) => erDerivative(t, y, p);
  const result = integrateRK4(f, y0, 0, p.simHours, p.dt);

  // Compute metrics from trajectory
  const T = result.t.length;
  let totalWaitHours = 0;
  let peakQueue = 0;
  let totalPatients = 0;

  for (let k = 0; k < T; k++) {
    const Q = Math.max(0, result.y[k][0]);
    const queueLength = Math.max(0, Q - erDoctorsOnDuty(result.t[k], p));
    const dtK = k < T - 1 ? result.t[k + 1] - result.t[k] : p.dt;
    totalWaitHours += queueLength * dtK;
    if (queueLength > peakQueue) peakQueue = queueLength;
    totalPatients += erArrivalRate(result.t[k], p) * dtK;
  }

  const avgWaitMinutes = totalPatients > 0 ? (totalWaitHours / totalPatients) * 60 : 0;
  const avgQueueLength = totalWaitHours / p.simHours;

  // Baseline steady-state Erlang-C. Defaults keep rho_base < 1 (valid and
  // finite), but live parameter overrides can push rho_base >= 1, where the
  // queue is unstable and Wq diverges. Both Wq metrics are then reported as
  // null with an explicit stable/unstable status instead of Infinity.
  const lambdaBase = p.baseArrivalRate;
  const rhoBase = lambdaBase / (p.numDoctors * p.serviceRate);
  const erlangCBase = erlangC(lambdaBase, p.serviceRate, p.numDoctors);
  const wqBase = erlangWq(lambdaBase, p.serviceRate, p.numDoctors);

  // Surge steady-state (rho_surge > 1, Erlang-C returns 1.0 = unstable)
  const lambdaSurge = p.baseArrivalRate * p.surgeMultiplier;
  const rhoSurge = lambdaSurge / (p.numDoctors * p.serviceRate);
  const erlangCSurge = erlangC(lambdaSurge, p.serviceRate, p.numDoctors);
  const wqSurge = erlangWq(lambdaSurge, p.serviceRate, p.numDoctors);

  // Cost from actual simulated waiting
  const waitCostPerDay = totalWaitHours * p.patientWaitCostPerHour;

  // Policy comparison: real re-simulations
  let policies = [];
  let recommendation = null;
  if (!_skipPolicies) {
    policies = computeERPolicies(p);
    recommendation = selectBestPolicy(policies);
  }

  return {
    model: 'er-surge',
    units: { benefit: '$/day', cost: '$/day', time: 'hours' },
    params: p,
    trajectory: result,
    metrics: {
      avgWaitMinutes,
      peakQueue,
      avgQueueLength,
      totalPatients,
      totalWaitHours,
      waitCostPerDay,
      rhoBase,
      rhoSurge,
      erlangCBase,
      erlangCSurge,
      wqBaseMinutes: isFinite(wqBase) ? wqBase * 60 : null,
      wqSurgeMinutes: isFinite(wqSurge) ? wqSurge * 60 : null,
      wqBaseStatus: rhoBase < 1 ? 'stable' : 'unstable',
      wqSurgeStatus: rhoSurge < 1 ? 'stable' : 'unstable',
      lambdaBase,
      lambdaSurge,
      capacityPerHour: p.numDoctors * p.serviceRate,
      surgeExceedsCapacity: lambdaSurge > p.numDoctors * p.serviceRate,
    },
    policies,
    recommendation,
  };
}

/**
 * Compute three ER policies. Every policy is a real re-simulation.
 */
export function computeERPolicies(params) {
  const p = { ...ER_DEFAULTS, ...params };

  // Policy A: Status Quo
  const statusQuo = runERSimulation({ ...p, _skipPolicies: true });
  const sqWaitCost = statusQuo.metrics.waitCostPerDay;

  // Policy B: Hire Extra Staff (extra doctors on duty ONLY during the surge window)
  const extraStaff = runERSimulation({
    ...p,
    surgeExtraDoctors: p.extraDoctors,
    _skipPolicies: true,
  });
  const surgeHours = p.surgeEndHour - p.surgeStartHour;
  const extraStaffCost = p.extraDoctors * surgeHours * p.extraStaffCostPerHour;
  const extraStaffWaitCost = extraStaff.metrics.waitCostPerDay;
  // Consistent absolute daily net value basis across all three policies: -(waitCost + policyCost)
  const extraStaffNetBenefit = -(extraStaffWaitCost + extraStaffCost);

  // Policy C: Divert Non-Emergency (real re-simulation with reduced surge)
  const divert = runERSimulation({
    ...p,
    surgeMultiplier: p.surgeMultiplier * (1 - p.diversionFraction),
    _skipPolicies: true,
  });
  const divertWaitCost = divert.metrics.waitCostPerDay;
  const divertNetBenefit = -(divertWaitCost + p.diversionCostPerDay);

  return [
    {
      id: 'status-quo',
      name: 'Status Quo',
      description: 'Maintain current staffing levels.',
      netBenefit: -sqWaitCost,
      cost: 0,
      units: '$/day',
      metrics: statusQuo.metrics,
    },
    {
      id: 'extra-staff',
      name: 'Hire Extra Staff',
      description: `Add ${p.extraDoctors} doctors during the ${surgeHours}-hour surge window.`,
      netBenefit: extraStaffNetBenefit,
      cost: extraStaffCost,
      units: '$/day',
      metrics: extraStaff.metrics,
    },
    {
      id: 'divert-non-emergency',
      name: 'Divert Non-Emergency',
      description: `Redirect ${Math.round(p.diversionFraction * 100)}% of surge arrivals to urgent care.`,
      netBenefit: divertNetBenefit,
      cost: p.diversionCostPerDay,
      units: '$/day',
      metrics: divert.metrics,
    },
  ];
}

// ============================================================================
// MODEL 3: WATERSHED RESERVOIR DROUGHT TIPPING POINT
// ============================================================================

/**
 * Reservoir Drought Model: nonlinear storage-area evaporation ODE.
 *
 * dS/dt = I(t) - W(S) - E(S)
 *
 * Inflow:     I(t) = baseInflow * (1 + seasonalAmplitude * sin(2*pi*t/365))
 * Withdrawal: W(S) = baseWithdrawal * floorFactor(S)  (smooth zero-floor)
 * Evaporation: E(S) = e0 * (S/S_max)^alpha * floorFactor(S)
 *
 * Smooth zero-floor factor: floorFactor(S) = S / (S + kFloor)
 * This ensures withdrawal and evaporation scale smoothly to 0 as S -> 0,
 * and S = max(0, S) is clamped after each integration step so storage
 * NEVER goes negative under any parameter set.
 *
 * Exact analytical steady-state equilibrium (constant inflow I_mean):
 *   I_mean - W = e0 * (S_star/S_max)^alpha
 *   S_star = S_max * ((I_mean - W) / e0)^(1/alpha)   when 0 < I_mean - W < e0
 *
 * Critical thresholds:
 *   W_crit (depletion)  = I_mean           (storage collapses to zero)
 *   W_ration (rationing) = I_mean - e0 * (S_ration/S_max)^alpha
 */

export const RESERVOIR_DEFAULTS = {
  maxStorage: 1000,          // acre-feet
  baseInflow: 50,            // acre-feet/day (mean)
  evapCoeff: 30,             // base evaporation rate e0
  evapExponent: 1.5,         // nonlinear exponent alpha
  baseWithdrawal: 40,        // acre-feet/day
  seasonalAmplitude: 0.3,    // seasonal inflow variation amplitude (0 = constant)
  kFloor: 15,                // smooth zero-floor constant (AF); conservative delivery near empty reservoir
  simDays: 365,
  dt: 0.5,
  rationingThreshold: 0.3,   // fraction of max storage
  municipalValuePerAF: 500,  // $ per acre-foot for municipal use
  agriculturalValuePerAF: 300, // $ per acre-foot for agriculture
  rationingCostPerDay: 2000, // economic cost of rationing per day
  rationingCut: 0.4,         // fraction of withdrawal cut during rationing
  rationingTriggerLevel: 0.4, // fraction of max storage that triggers rationing
  rationingSmoothWidth: 0.02, // logistic transition width as fraction of maxStorage (C-infinity smooth trigger)
  recyclingCut: 0.2,         // permanent efficiency reduction from recycling
  recyclingDailyCost: 150.0, // $ per day infrastructure operating cost
};

/**
 * Smooth zero-floor factor: scales withdrawal/evaporation to 0 as S -> 0.
 * Uses 1 - exp(-S/kFloor) so the floor is physically conservative: at
 * S = kFloor the factor is ~0.63 (not ~0.5), and delivery never exceeds
 * available storage plus inflow.
 */
export function reservoirFloorFactor(S, kFloor) {
  if (S <= 0) return 0;
  return -Math.expm1(-S / kFloor);
}

/**
 * Smooth C-infinity logistic rationing factor.
 * Transitions withdrawal multiplier from 1.0 (well above trigger) to
 * (1 - rationingCut) (well below trigger) across a smooth width centered
 * at trigger = rationingTriggerLevel * maxStorage.
 *
 *   rationFactor(S) = (1 - cut) + cut / (1 + exp(-(S - trigger) / width))
 *
 * Properties:
 *   S >> trigger:  factor -> 1.0          (no rationing)
 *   S = trigger:   factor -> 1 - cut/2    (half rationing)
 *   S << trigger:  factor -> 1 - cut      (full rationing)
 * C-infinity smooth: all derivatives continuous, zero chattering under RK4.
 */
export function reservoirRationFactor(S, params) {
  const p = { ...RESERVOIR_DEFAULTS, ...params };
  if (!p.rationingEnabled) return 1.0;
  const trigger = p.rationingTriggerLevel * p.maxStorage;
  const width = Math.max(1e-12, p.rationingSmoothWidth * p.maxStorage);
  const cut = Math.max(0, Math.min(1, p.rationingCut));
  const x = (S - trigger) / width;
  // Clamp x to avoid overflow in exp for extreme values
  const clampedX = Math.max(-500, Math.min(500, x));
  return (1 - cut) + cut / (1 + Math.exp(-clampedX));
}

/**
 * Smooth C-infinity drought-severity indicator for daysBelowRationing metric.
 * Returns fraction in [0, 1]: ~1 when S is well below the rationing threshold,
 * ~0 when S is well above, with a smooth logistic transition centered at
 * threshold = rationingThreshold * maxStorage.
 *
 *   belowFraction(S) = 1 / (1 + exp((S - threshold) / width))
 *
 * Using this instead of a hard `S < threshold` check eliminates discrete
 * jumps in the daysBelowRationing metric as parameters vary smoothly.
 */
export function reservoirBelowThresholdFraction(S, params) {
  const p = { ...RESERVOIR_DEFAULTS, ...params };
  const threshold = p.rationingThreshold * p.maxStorage;
  const width = Math.max(1e-12, p.rationingSmoothWidth * p.maxStorage);
  const x = (S - threshold) / width;
  const clampedX = Math.max(-500, Math.min(500, x));
  return 1 / (1 + Math.exp(clampedX));
}

/**
 * Reservoir ODE derivative with smooth zero-floor.
 * State: [S] where S = current storage (acre-feet)
 */
export function reservoirDerivative(t, y, params) {
  const p = { ...RESERVOIR_DEFAULTS, ...params };
  const rawS = y[0];
  const S = Math.max(0, Math.min(p.maxStorage, rawS));

  // Seasonal inflow variation (sinusoidal)
  const seasonalFactor = 1 + p.seasonalAmplitude * Math.sin(2 * Math.PI * t / 365);
  const inflow = p.baseInflow * seasonalFactor;

  // Smooth zero-floor factor
  const floor = reservoirFloorFactor(S, p.kFloor);

  // Withdrawal with smooth zero-floor and C-infinity logistic rationing trigger
  let withdrawalRate = p.baseWithdrawal * reservoirRationFactor(S, p);
  if (p.recyclingEnabled) {
    withdrawalRate = withdrawalRate * (1 - p.recyclingCut);
  }
  const withdrawal = withdrawalRate * floor;

  // Nonlinear evaporation with smooth zero-floor
  const storageFraction = S / p.maxStorage;
  const evaporation = p.evapCoeff * Math.pow(storageFraction, p.evapExponent) * floor;

  let dS = inflow - withdrawal - evaporation;

  // Hard boundary clamping
  if (rawS <= 0 && dS < 0) dS = 0;
  if (rawS >= p.maxStorage && dS > 0) dS = 0;

  return [dS];
}

/**
 * Exact analytical steady-state equilibrium for the simulated ODE.
 * Solves I_mean - W = e0 * (S_star/S_max)^alpha (ignoring smooth floor at
 * equilibrium since S_star >> kFloor for healthy reservoirs).
 *
 * Returns S_star when 0 < I_mean - W < e0, 0 when I_mean <= W (depletion),
 * or maxStorage when I_mean - W >= e0 (overflow).
 */
export function reservoirAnalyticalEquilibrium(params) {
  const p = { ...RESERVOIR_DEFAULTS, ...params };
  const IMean = p.baseInflow; // mean inflow (seasonal averages to baseInflow)
  const W = p.baseWithdrawal;
  const netInput = IMean - W;

  if (netInput <= 0) return 0; // depletion: storage collapses to zero

  const ratio = netInput / p.evapCoeff;
  if (ratio >= 1) return p.maxStorage; // overflow

  return p.maxStorage * Math.pow(ratio, 1 / p.evapExponent);
}

/**
 * Critical thresholds for the reservoir model.
 * Honest naming: these are monotone power-law thresholds, NOT fold bifurcations.
 *
 * Returns:
 *   depletionWithdrawal:  W where storage collapses to zero (W = I_mean)
 *   rationingWithdrawal:  W where equilibrium drops below rationing threshold
 *   analyticalEquilibrium: exact S_star for current parameters
 */
export function reservoirCriticalThresholds(params) {
  const p = { ...RESERVOIR_DEFAULTS, ...params };
  const IMean = p.baseInflow;
  const S_ration = p.rationingThreshold * p.maxStorage;

  // Depletion: W_crit = I_mean (when withdrawal exceeds mean inflow,
  // storage inexorably drains to zero)
  const depletionWithdrawal = IMean;

  // Rationing trigger: W where S_star = S_ration
  // S_ration = S_max * ((I_mean - W) / e0)^(1/alpha)
  // W = I_mean - e0 * (S_ration / S_max)^alpha
  const rationingWithdrawal = IMean -
    p.evapCoeff * Math.pow(p.rationingThreshold, p.evapExponent);

  const analyticalEquilibrium = reservoirAnalyticalEquilibrium(p);

  return {
    depletionWithdrawal,
    rationingWithdrawal,
    analyticalEquilibrium,
    rationingStorage: S_ration,
    currentWithdrawal: p.baseWithdrawal,
    isBelowRationing: p.baseWithdrawal > rationingWithdrawal,
    isDepleted: p.baseWithdrawal >= depletionWithdrawal,
    safetyMargin: rationingWithdrawal - p.baseWithdrawal,
  };
}

/**
 * Backwards-compatible alias for reservoirCriticalThresholds.
 * @deprecated Use reservoirCriticalThresholds instead.
 */
export function reservoirFoldBifurcation(params) {
  const t = reservoirCriticalThresholds(params);
  return {
    criticalWithdrawal: t.rationingWithdrawal,
    collapseWithdrawal: t.depletionWithdrawal,
    rationingStorage: t.rationingStorage,
    currentWithdrawal: t.currentWithdrawal,
    isBelowRationing: t.isBelowRationing,
    isCollapsed: t.isDepleted,
    safetyMargin: t.safetyMargin,
  };
}

/**
 * Reservoir equilibria (backwards-compatible wrapper).
 * Returns array with the single analytical equilibrium.
 */
export function reservoirEquilibria(params) {
  const S_star = reservoirAnalyticalEquilibrium(params);
  return [S_star];
}

/**
 * Compute the unforced (seasonalAmplitude = 0, no policy overrides) long-horizon
 * steady-state numerical vs analytical equilibrium residual for the reservoir ODE.
 * Uses the exact same RK4 + clamping step without allocating trajectory arrays.
 */
export function computeReservoirSteadyStateError(params = {}) {
  const p = {
    ...RESERVOIR_DEFAULTS,
    ...params,
    seasonalAmplitude: 0,
    rationingEnabled: false,
    recyclingEnabled: false,
  };
  const analyticalEq = reservoirAnalyticalEquilibrium(p);
  // Below ~150 AF the closed-form equilibrium ignores the smooth floor
  // (kFloor = 15 AF materially reduces withdrawal/evaporation there), so the
  // analytical-vs-numerical comparison is not meaningful. Return null instead
  // of a misleading large error.
  if (analyticalEq < 150) return null;
  const simDays = Math.max(5000, p.simDays || 5000);
  const h = 0.5;
  const nSteps = Math.ceil(simDays / h);
  let S = p.maxStorage * 0.7;
  let tCur = 0;

  for (let i = 0; i < nSteps; i++) {
    const hStep = Math.min(h, simDays - tCur);
    if (hStep <= 0) break;
    const k1 = reservoirDerivative(tCur, [S], p)[0];
    const k2 = reservoirDerivative(tCur + 0.5 * hStep, [S + 0.5 * hStep * k1], p)[0];
    const k3 = reservoirDerivative(tCur + 0.5 * hStep, [S + 0.5 * hStep * k2], p)[0];
    const k4 = reservoirDerivative(tCur + hStep, [S + hStep * k3], p)[0];
    S = Math.max(0, Math.min(p.maxStorage, S + (hStep / 6) * (k1 + 2 * k2 + 2 * k3 + k4)));
    tCur += hStep;
  }

  return Math.abs(S - analyticalEq);
}

/**
 * Run reservoir simulation with RK4 and post-step clamping.
 * Storage NEVER goes negative: S = max(0, S) after every step.
 * Also tracks cumulative mass flux using RK4 augmented state for
 * O(h^4) mass balance verification.
 */
export function runReservoirSimulation(params = {}) {
  const { _skipPolicies, _skipSteadyStateCheck, ...userParams } = params;
  const p = { ...RESERVOIR_DEFAULTS, ...userParams };

  const y0 = [p.maxStorage * 0.7];
  const f = (t, y) => reservoirDerivative(t, y, p);

  // Custom integration loop with post-step clamping to guarantee S >= 0.
  // Track each mass flux component independently (inflow, withdrawal,
  // evaporation, spill) using the same RK4 weights as the state update,
  // so checkReservoirMassBalance can verify genuine conservation.
  const t = [0];
  const y = [y0.slice()];
  const cumInflow = [0];
  const cumWithdrawal = [0];
  const cumEvap = [0];
  const cumSpill = [0];
  let tCur = 0;
  let yCur = y0.slice();
  let mInflow = 0;
  let mWithdrawal = 0;
  let mEvap = 0;
  let mSpill = 0;
  const nSteps = Math.ceil(p.simDays / p.dt);

  // Helper: compute individual flux components at (t, S)
  const fluxAt = (tt, S) => {
    const Sp = Math.max(0, Math.min(p.maxStorage, S));
    const seasonalFactor = 1 + p.seasonalAmplitude * Math.sin(2 * Math.PI * tt / 365);
    const inflow = p.baseInflow * seasonalFactor;
    const floor = reservoirFloorFactor(Sp, p.kFloor);
    let wRate = p.baseWithdrawal * reservoirRationFactor(Sp, p);
    if (p.recyclingEnabled) wRate = wRate * (1 - p.recyclingCut);
    const withdrawal = wRate * floor;
    const storageFraction = Sp / p.maxStorage;
    const evaporation = p.evapCoeff * Math.pow(storageFraction, p.evapExponent) * floor;
    return { inflow, withdrawal, evaporation };
  };

  for (let i = 0; i < nSteps; i++) {
    const hStep = Math.min(p.dt, p.simDays - tCur);
    if (hStep <= 0) break;

    // RK4 step for state S
    const k1 = f(tCur, yCur);
    const y2 = [yCur[0] + 0.5 * hStep * k1[0]];
    const k2 = f(tCur + 0.5 * hStep, y2);
    const y3 = [yCur[0] + 0.5 * hStep * k2[0]];
    const k3 = f(tCur + 0.5 * hStep, y3);
    const y4 = [yCur[0] + hStep * k3[0]];
    const k4 = f(tCur + hStep, y4);

    const dS = (hStep / 6) * (k1[0] + 2 * k2[0] + 2 * k3[0] + k4[0]);
    const S_unclamped = yCur[0] + dS;
    const S_clamped = Math.max(0, Math.min(p.maxStorage, S_unclamped));
    // Spill = water removed by the maxStorage clamp (positive when overflowing)
    const spill = Math.max(0, S_unclamped - p.maxStorage);
    // Floor catch = water added by the 0 clamp (should be ~0 for healthy sims)
    const floorCatch = Math.max(0, -S_unclamped);

    // Accumulate each flux with the same RK4 weights
    const f1 = fluxAt(tCur, yCur[0]);
    const f2 = fluxAt(tCur + 0.5 * hStep, y2[0]);
    const f3 = fluxAt(tCur + 0.5 * hStep, y3[0]);
    const f4 = fluxAt(tCur + hStep, y4[0]);
    mInflow += (hStep / 6) * (f1.inflow + 2 * f2.inflow + 2 * f3.inflow + f4.inflow);
    mWithdrawal += (hStep / 6) * (f1.withdrawal + 2 * f2.withdrawal + 2 * f3.withdrawal + f4.withdrawal);
    mEvap += (hStep / 6) * (f1.evaporation + 2 * f2.evaporation + 2 * f3.evaporation + f4.evaporation);
    mSpill += spill;

    yCur = [S_clamped];
    tCur += hStep;
    t.push(tCur);
    y.push(yCur.slice());
    cumInflow.push(mInflow);
    cumWithdrawal.push(mWithdrawal);
    cumEvap.push(mEvap);
    cumSpill.push(mSpill + floorCatch);
  }

  const result = { t, y, cumInflow, cumWithdrawal, cumEvap, cumSpill };

  // Compute metrics from trajectory
  const T = result.t.length;
  let minStorage = Infinity;
  let maxStorage = 0;
  let totalStorage = 0;
  let daysBelowRationing = 0;
  let totalWithdrawal = 0;
  let totalShortage = 0; // unmet demand due to zero-floor

  for (let k = 0; k < T; k++) {
    const S = Math.max(0, result.y[k][0]);
    const dtK = k < T - 1 ? result.t[k + 1] - result.t[k] : p.dt;
    if (S < minStorage) minStorage = S;
    if (S > maxStorage) maxStorage = S;
    totalStorage += S * dtK;
    // Smooth drought-severity accumulation (C-infinity, no discrete jumps)
    daysBelowRationing += reservoirBelowThresholdFraction(S, p) * dtK;

    // Actual withdrawal (with zero-floor and smooth logistic rationing)
    const floor = reservoirFloorFactor(S, p.kFloor);
    let wRate = p.baseWithdrawal * reservoirRationFactor(S, p);
    if (p.recyclingEnabled) {
      wRate = wRate * (1 - p.recyclingCut);
    }
    const actualW = wRate * floor;
    totalWithdrawal += actualW * dtK;
    totalShortage += (wRate - actualW) * dtK;
  }

  const avgStorage = totalStorage / p.simDays;
  const finalStorage = Math.max(0, result.y[T - 1][0]);
  minStorage = Math.max(0, minStorage); // guarantee non-negative

  // Analytical validation: clearly distinguish 365-day seasonally-forced transient
  // deviation from the unforced (seasonalAmplitude = 0) steady-state validation residual
  const thresholds = reservoirCriticalThresholds(p);
  const analyticalEq = reservoirAnalyticalEquilibrium(p);
  const seasonalTransientDeviation = Math.abs(finalStorage - analyticalEq);
  let steadyStateEquilibriumError = null;
  if (p.seasonalAmplitude === 0 && !p.rationingEnabled && !p.recyclingEnabled) {
    steadyStateEquilibriumError = analyticalEq >= 150 ? seasonalTransientDeviation : null;
  } else if (!_skipPolicies && !_skipSteadyStateCheck) {
    steadyStateEquilibriumError = computeReservoirSteadyStateError(p);
  }

  // Economic analysis from actual simulated withdrawal ($/year for 365-day horizon)
  const municipalShare = 0.6;
  const agriculturalShare = 0.4;
  const municipalSupply = totalWithdrawal * municipalShare;
  const agriculturalSupply = totalWithdrawal * agriculturalShare;
  const municipalValue = municipalSupply * p.municipalValuePerAF;
  const agriculturalValue = agriculturalSupply * p.agriculturalValuePerAF;
  const rationingCost = daysBelowRationing * p.rationingCostPerDay;
  const shortagePenalty = totalShortage * p.municipalValuePerAF * 0.5;
  const netValue = municipalValue + agriculturalValue - rationingCost - shortagePenalty;

  // Policy comparison
  let policies = [];
  let recommendation = null;
  if (!_skipPolicies) {
    policies = computeReservoirPolicies(p);
    recommendation = selectBestPolicy(policies);
  }

  return {
    model: 'reservoir',
    units: { benefit: '$/year', cost: '$/year', time: 'days' },
    params: p,
    trajectory: result,
    metrics: {
      minStorage,
      maxStorage,
      avgStorage,
      finalStorage,
      daysBelowRationing,
      totalWithdrawal,
      totalShortage,
      netValue,
      analyticalEquilibrium: analyticalEq,
      seasonalTransientDeviation,
      steadyStateEquilibriumError,
      equilibriumError: steadyStateEquilibriumError ?? seasonalTransientDeviation,
      thresholds,
      // Backwards-compatible fields
      equilibria: [analyticalEq],
      foldInfo: reservoirFoldBifurcation(p),
    },
    policies,
    recommendation,
  };
}

/**
 * Compute three reservoir policies. Every policy is a real re-simulation.
 */
export function computeReservoirPolicies(params) {
  const p = { ...RESERVOIR_DEFAULTS, ...params };

  // Policy A: Status Quo (constant target withdrawal W)
  const statusQuo = runReservoirSimulation({ ...p, _skipPolicies: true });

  // Policy B: Trigger-Based Rationing (state-dependent withdrawal cuts)
  const rationing = runReservoirSimulation({
    ...p,
    rationingEnabled: true,
    _skipPolicies: true,
  });

  // Policy C: Demand Management + Recycling (permanent efficiency reduction)
  const recycling = runReservoirSimulation({
    ...p,
    recyclingEnabled: true,
    _skipPolicies: true,
  });
  const recyclingNetValue = recycling.metrics.netValue - p.recyclingDailyCost * p.simDays;

  return [
    {
      id: 'status-quo',
      name: 'Status Quo',
      description: 'Maintain current constant withdrawal rate.',
      netBenefit: statusQuo.metrics.netValue,
      cost: 0,
      units: '$/year',
      metrics: statusQuo.metrics,
    },
    {
      id: 'trigger-based-rationing',
      name: 'Trigger-Based Rationing',
      description: `Smoothly cut withdrawal by up to ${Math.round(p.rationingCut * 100)}% as storage approaches ${Math.round(p.rationingTriggerLevel * 100)}% capacity (C-infinity logistic trigger).`,
      netBenefit: rationing.metrics.netValue,
      cost: rationing.metrics.daysBelowRationing * p.rationingCostPerDay,
      units: '$/year',
      metrics: rationing.metrics,
    },
    {
      id: 'demand-management-recycling',
      name: 'Demand Management + Recycling',
      description: `Permanent ${Math.round(p.recyclingCut * 100)}% withdrawal reduction via efficiency and recycling.`,
      netBenefit: recyclingNetValue,
      cost: p.recyclingDailyCost * p.simDays,
      units: '$/year',
      metrics: { ...recycling.metrics, netValue: recyclingNetValue },
    },
  ];
}

// ============================================================================
// CONSERVATION INVARIANT CHECKS
// ============================================================================

/**
 * Check bike-share conservation: bikes stay within [0, capacity].
 * Returns the maximum violation (0 if always within bounds).
 */
export function checkBikeShareConservation(trajectory, params) {
  const p = { ...BIKE_SHARE_DEFAULTS, ...params };
  let maxResidual = 0;

  for (const state of trajectory.y) {
    for (let i = 0; i < p.numStations; i++) {
      const bikes = state[i];
      if (bikes < 0) maxResidual = Math.max(maxResidual, -bikes);
      if (bikes > p.capacityPerStation) {
        maxResidual = Math.max(maxResidual, bikes - p.capacityPerStation);
      }
    }
  }

  return maxResidual;
}

/**
 * Check reservoir mass balance by independently comparing cumulative fluxes.
 * The simulation tracks totalInflow, totalWithdrawal, totalEvap, and totalSpill
 * as separate augmented state variables (each integrated with the same RK4
 * weights as the state update). This function verifies:
 *
 *   (S_end - S_start) === totalInflow - totalWithdrawal - totalEvap - totalSpill
 *
 * Returns the absolute conservation residual. Unlike the old augmented-net-flux
 * approach (which added the same dS to both sides and could not catch missing
 * water), this genuinely cross-checks independent flux totals against the
 * storage change.
 */
export function checkReservoirMassBalance(trajectory, params) {
  const p = { ...RESERVOIR_DEFAULTS, ...params };
  const T = trajectory.t.length;
  if (T < 2) return 0;

  const S0 = Math.max(0, trajectory.y[0][0]);
  const SFinal = Math.max(0, trajectory.y[T - 1][0]);
  const deltaS = SFinal - S0;

  // Independent flux totals tracked during integration
  if (trajectory.cumInflow && trajectory.cumWithdrawal &&
      trajectory.cumEvap && trajectory.cumSpill &&
      trajectory.cumInflow.length === T) {
    const totalInflow = trajectory.cumInflow[T - 1] - trajectory.cumInflow[0];
    const totalWithdrawal = trajectory.cumWithdrawal[T - 1] - trajectory.cumWithdrawal[0];
    const totalEvap = trajectory.cumEvap[T - 1] - trajectory.cumEvap[0];
    const totalSpill = trajectory.cumSpill[T - 1] - trajectory.cumSpill[0];
    const netFlux = totalInflow - totalWithdrawal - totalEvap - totalSpill;
    return Math.abs(deltaS - netFlux);
  }

  // Fallback for trajectories without flux tracking: return a large residual
  // to signal that mass balance could not be independently verified.
  return Infinity;
}
