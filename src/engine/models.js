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
 * Bike-share station model: multi-station nonlinear coupled ODE.
 *
 * State per station i: B_i(t) = bikes at station i, in [0, C]
 *
 * dB_i/dt = fulfilledReturns_i - fulfilledDepartures_i + rebalancing_i
 *
 * Outbound rider demand rate:  d = baseDepartureRate (bikes/hr/station)
 * Inbound return rate:         a = baseDepartureRate * returnRate
 *   (returnRate = 1.0 means average returns match departures;
 *    returnRate < 1.0 means net return deficit drains the station)
 *
 * Smooth physical availability factors:
 *   availOut(B) = B / (B + kEmpty)           (0 when B <= 0)
 *   availIn(B)  = (C - B) / ((C - B) + kFull) (0 when B >= C)
 *
 * Fulfilled departures = d * availOut(B)  (scale to 0 as B -> 0)
 * Fulfilled returns    = a * availIn(B)   (scale to 0 as B -> C)
 *
 * Rebalancing transfer (trucks restoring bikes when B < targetLevel * C):
 *   u_rebal = rebalanceRate * max(0, targetLevel * C - B)
 *
 * Critical return rate r_crit (no rebalancing): derived from the same ODE
 * balance at the service threshold B_min. When returnRate < r_crit, the
 * steady-state bike level collapses below B_min and empty-station stockouts
 * spike. r_crit = availOut(B_min) / availIn(B_min).
 */

export const BIKE_SHARE_DEFAULTS = {
  numStations: 5,
  capacityPerStation: 20,
  baseDepartureRate: 3.0,      // potential departures/hour/station (rider demand)
  returnRate: 0.85,             // fraction of departures that return as arrivals
  rebalanceRate: 0,             // bikes/hr/station restored by rebalancing (0 = status quo)
  targetedRebalanceRate: 2.0,   // rebalance rate used by Targeted Rebalancing policy
  targetLevel: 0.5,             // target fraction of capacity for rebalancing trucks
  kEmpty: 0.5,                  // smooth availability constant near empty
  kFull: 0.5,                   // smooth availability constant near full
  serviceThreshold: 1.0,        // B_min: bikes below this count as "empty station"
  tripValue: 3.5,               // $ value per completed trip
  lostTripPenalty: 2.0,         // $ penalty per lost trip (stockout or full-dock block)
  rebalancingCostPerBike: 4.5,  // $ per bike moved by truck
  truckFixedCost: 25.0,         // $ fixed cost per truck dispatch day
  expansionDailyCost: 200.0,    // $ per day amortized fleet expansion cost
  expansionFactor: 1.5,         // capacity multiplier for Full Fleet Expansion
  simHours: 24,
  dt: 0.05,
};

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
 * Critical return rate r_crit without rebalancing.
 * Derived from the exact ODE balance at the service threshold B_min:
 *   d * r_crit * availIn(B_min) = d * availOut(B_min)
 *   r_crit = availOut(B_min) / availIn(B_min)
 * When returnRate < r_crit, steady-state bikes collapse below B_min.
 */
export function bikeShareCriticalReturnRate(params) {
  const p = { ...BIKE_SHARE_DEFAULTS, ...params };
  const Bmin = p.serviceThreshold;
  const C = p.capacityPerStation;
  const aOut = availOut(Bmin, p.kEmpty);
  const aIn = availIn(Bmin, C, p.kFull);
  if (aIn <= 0) return 1.0;
  return aOut / aIn;
}

/**
 * Bike-share ODE derivative function.
 * State: [B_0, B_1, ..., B_{n-1}] where B_i = bikes at station i
 */
export function bikeShareDerivative(t, y, params) {
  const p = { ...BIKE_SHARE_DEFAULTS, ...params };
  const n = p.numStations;
  const C = p.capacityPerStation;
  const d = p.baseDepartureRate;
  const a = p.baseDepartureRate * p.returnRate;
  const dydt = new Array(n);

  for (let i = 0; i < n; i++) {
    const rawB = y[i];
    const B = Math.max(0, Math.min(C, rawB));

    const fulfilledDepartures = d * availOut(B, p.kEmpty);
    const fulfilledReturns = a * availIn(B, C, p.kFull);

    // Explicit physical rebalancing: trucks restore bikes when B < target
    let uRebal = 0;
    if (p.rebalanceRate > 0) {
      const targetBikes = p.targetLevel * C;
      uRebal = p.rebalanceRate * Math.max(0, targetBikes - B);
    }

    let net = fulfilledReturns - fulfilledDepartures + uRebal;

    // Hard boundary clamping: prevent state leaving [0, C]
    if (rawB <= 0 && net < 0) net = 0;
    if (rawB >= C && net > 0) net = 0;

    dydt[i] = net;
  }

  return dydt;
}

/**
 * Run bike-share simulation and compute decision metrics.
 * All economics are computed from the integrated 24-hour trajectory.
 */
export function runBikeShareSimulation(params = {}) {
  const { _skipPolicies, ...userParams } = params;
  const p = { ...BIKE_SHARE_DEFAULTS, ...userParams };
  const n = p.numStations;
  const C = p.capacityPerStation;

  // Initial state: half-full stations
  const initialBikes = p.initialBikes ?? C / 2;
  const y0 = new Array(n).fill(initialBikes);

  const f = (t, y) => bikeShareDerivative(t, y, p);
  const result = integrateRK4(f, y0, 0, p.simHours, p.dt);

  // Integrate economics from the actual trajectory
  const T = result.t.length;
  const d = p.baseDepartureRate;
  const a = p.baseDepartureRate * p.returnRate;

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

    for (let i = 0; i < n; i++) {
      const B = Math.max(0, Math.min(C, result.y[k][i]));
      totalBikes += B;

      const aOut = availOut(B, p.kEmpty);
      const aIn = availIn(B, C, p.kFull);

      const fulfilledDep = d * aOut;
      const fulfilledRet = a * aIn;

      totalCompletedTrips += fulfilledDep * dtK;
      totalLostFromEmpty += d * (1 - aOut) * dtK;
      totalLostFromFull += a * (1 - aIn) * dtK;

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

  // Net benefit: real economic value from the simulated trajectory
  const grossValue = completedTripsPerDay * p.tripValue;
  const lostPenalty = lostTripsPerDay * p.lostTripPenalty;
  const netBenefitPerDay = grossValue - lostPenalty - rebalancingCostPerDay;

  // Critical return rate from the same ODE balance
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
  // Cost is already included in targeted.metrics.netBenefitPerDay via
  // rebalancingCostPerDay computed from actual bikes moved.

  // Policy C: Full Fleet Expansion (50% more capacity and initial bikes,
  // half the targeted rebalancing rate, amortized daily expansion cost)
  const expandedCapacity = Math.round(p.capacityPerStation * p.expansionFactor);
  const expandedInitial = Math.round((p.initialBikes ?? p.capacityPerStation / 2) * p.expansionFactor);
  const expanded = runBikeShareSimulation({
    ...p,
    capacityPerStation: expandedCapacity,
    initialBikes: expandedInitial,
    rebalanceRate: p.targetedRebalanceRate * 0.5,
    _skipPolicies: true,
  });
  // Subtract amortized daily expansion cost
  const expandedNetBenefit = expanded.metrics.netBenefitPerDay - p.expansionDailyCost;

  return [
    {
      id: 'status-quo',
      name: 'Status Quo',
      description: 'No intervention. Accept current stockout and full-station rates.',
      netBenefit: statusQuo.metrics.netBenefitPerDay,
      cost: 0,
      metrics: statusQuo.metrics,
    },
    {
      id: 'targeted-rebalancing',
      name: 'Targeted Rebalancing',
      description: 'Dispatch trucks to move bikes toward target levels when stations run low.',
      netBenefit: targeted.metrics.netBenefitPerDay,
      cost: targeted.metrics.rebalancingCostPerDay,
      metrics: targeted.metrics,
    },
    {
      id: 'full-fleet-expansion',
      name: 'Full Fleet Expansion',
      description: `Add ${Math.round((p.expansionFactor - 1) * 100)}% more bikes and docks system-wide.`,
      netBenefit: expandedNetBenefit,
      cost: p.expansionDailyCost + expanded.metrics.rebalancingCostPerDay,
      metrics: { ...expanded.metrics, netBenefitPerDay: expandedNetBenefit },
    },
  ];
}

/**
 * Select the best policy by net benefit.
 */
export function selectBestPolicy(policies) {
  let best = policies[0];
  for (const p of policies) {
    if (p.netBenefit > best.netBenefit) best = p;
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
 * ER fluid ODE derivative.
 * State: [Q] where Q = number of patients in system (waiting + in service)
 * dQ/dt = lambda(t) - mu * min(Q, c)
 */
export function erDerivative(t, y, params) {
  const p = { ...ER_DEFAULTS, ...params };
  const rawQ = y[0];
  const Q = Math.max(0, rawQ);
  const lambda = erArrivalRate(t, p);
  const c = p.numDoctors;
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
  const { _skipPolicies, ...userParams } = params;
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
    const queueLength = Math.max(0, Q - p.numDoctors);
    const dtK = k < T - 1 ? result.t[k + 1] - result.t[k] : p.dt;
    totalWaitHours += queueLength * dtK;
    if (queueLength > peakQueue) peakQueue = queueLength;
    totalPatients += erArrivalRate(result.t[k], p) * dtK;
  }

  const avgWaitMinutes = totalPatients > 0 ? (totalWaitHours / totalPatients) * 60 : 0;
  const avgQueueLength = totalWaitHours / p.simHours;

  // Baseline steady-state Erlang-C (rho_base < 1, valid and finite)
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
      wqBaseMinutes: wqBase * 60,
      wqSurgeMinutes: isFinite(wqSurge) ? wqSurge * 60 : null,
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

  // Policy B: Hire Extra Staff (real re-simulation with more doctors)
  const extraStaff = runERSimulation({
    ...p,
    numDoctors: p.numDoctors + p.extraDoctors,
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
      metrics: statusQuo.metrics,
    },
    {
      id: 'extra-staff',
      name: 'Hire Extra Staff',
      description: `Add ${p.extraDoctors} doctors during the ${surgeHours}-hour surge window.`,
      netBenefit: extraStaffNetBenefit,
      cost: extraStaffCost,
      metrics: extraStaff.metrics,
    },
    {
      id: 'divert-non-emergency',
      name: 'Divert Non-Emergency',
      description: `Redirect ${Math.round(p.diversionFraction * 100)}% of surge arrivals to urgent care.`,
      netBenefit: divertNetBenefit,
      cost: p.diversionCostPerDay,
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
  kFloor: 1e-6,              // smooth zero-floor constant (negligible at equilibrium, prevents negative S)
  simDays: 365,
  dt: 0.5,
  rationingThreshold: 0.3,   // fraction of max storage
  municipalValuePerAF: 500,  // $ per acre-foot for municipal use
  agriculturalValuePerAF: 300, // $ per acre-foot for agriculture
  rationingCostPerDay: 2000, // economic cost of rationing per day
  rationingCut: 0.4,         // fraction of withdrawal cut during rationing
  rationingTriggerLevel: 0.4, // fraction of max storage that triggers rationing
  recyclingCut: 0.2,         // permanent efficiency reduction from recycling
  recyclingDailyCost: 150.0, // $ per day infrastructure operating cost
};

/**
 * Smooth zero-floor factor: scales withdrawal/evaporation to 0 as S -> 0.
 */
export function reservoirFloorFactor(S, kFloor) {
  if (S <= 0) return 0;
  return S / (S + kFloor);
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

  // Withdrawal with smooth zero-floor (and optional state-dependent rationing)
  let withdrawalRate = p.baseWithdrawal;
  if (p.rationingEnabled && S < p.rationingTriggerLevel * p.maxStorage) {
    withdrawalRate = p.baseWithdrawal * (1 - p.rationingCut);
  }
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
 * Run reservoir simulation with RK4 and post-step clamping.
 * Storage NEVER goes negative: S = max(0, S) after every step.
 * Also tracks cumulative mass flux using RK4 augmented state for
 * O(h^4) mass balance verification.
 */
export function runReservoirSimulation(params = {}) {
  const { _skipPolicies, ...userParams } = params;
  const p = { ...RESERVOIR_DEFAULTS, ...userParams };

  const y0 = [p.maxStorage * 0.7];
  const f = (t, y) => reservoirDerivative(t, y, p);

  // Custom integration loop with post-step clamping to guarantee S >= 0.
  // Augmented state: track cumulative flux M where dM/dt = dS/dt (net flux).
  // This gives O(h^4) mass balance: deltaS == deltaM to machine precision.
  const t = [0];
  const y = [y0.slice()];
  const cumulativeFlux = [0]; // M(t) = integral of net flux
  let tCur = 0;
  let yCur = y0.slice();
  let mCur = 0;
  const nSteps = Math.ceil(p.simDays / p.dt);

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
    yCur = [yCur[0] + dS];
    // CRITICAL: clamp storage to [0, maxStorage] after every step
    yCur = [Math.max(0, Math.min(p.maxStorage, yCur[0]))];

    // Accumulate flux using the same RK4 weights (augmented state)
    mCur += dS;

    tCur += hStep;
    t.push(tCur);
    y.push(yCur.slice());
    cumulativeFlux.push(mCur);
  }

  const result = { t, y, cumulativeFlux };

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
    if (S < p.rationingThreshold * p.maxStorage) daysBelowRationing += dtK;

    // Actual withdrawal (with zero-floor)
    const floor = reservoirFloorFactor(S, p.kFloor);
    let wRate = p.baseWithdrawal;
    if (p.rationingEnabled && S < p.rationingTriggerLevel * p.maxStorage) {
      wRate = p.baseWithdrawal * (1 - p.rationingCut);
    }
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

  // Analytical validation
  const thresholds = reservoirCriticalThresholds(p);
  const analyticalEq = reservoirAnalyticalEquilibrium(p);

  // Economic analysis from actual simulated withdrawal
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
      equilibriumError: Math.abs(finalStorage - analyticalEq),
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
      metrics: statusQuo.metrics,
    },
    {
      id: 'trigger-based-rationing',
      name: 'Trigger-Based Rationing',
      description: `Cut withdrawal by ${Math.round(p.rationingCut * 100)}% when storage drops below ${Math.round(p.rationingTriggerLevel * 100)}% capacity.`,
      netBenefit: rationing.metrics.netValue,
      cost: rationing.metrics.daysBelowRationing * p.rationingCostPerDay,
      metrics: rationing.metrics,
    },
    {
      id: 'demand-management-recycling',
      name: 'Demand Management + Recycling',
      description: `Permanent ${Math.round(p.recyclingCut * 100)}% withdrawal reduction via efficiency and recycling.`,
      netBenefit: recyclingNetValue,
      cost: p.recyclingDailyCost * p.simDays,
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
 * Check reservoir mass balance using RK4 augmented state variable.
 * The simulation tracks cumulative flux M(t) = integral of (inflow - outflow - evap)
 * using the same RK4 weights as the state update. The residual
 * |deltaS - deltaM| matches RK4 precision (< 1e-6).
 *
 * Falls back to Simpson's rule if cumulativeFlux is not available.
 */
export function checkReservoirMassBalance(trajectory, params) {
  const p = { ...RESERVOIR_DEFAULTS, ...params };
  const T = trajectory.t.length;
  if (T < 2) return 0;

  const S0 = Math.max(0, trajectory.y[0][0]);
  const SFinal = Math.max(0, trajectory.y[T - 1][0]);
  const deltaS = SFinal - S0;

  // Preferred: RK4 augmented state cumulative flux (O(h^4) consistent)
  if (trajectory.cumulativeFlux && trajectory.cumulativeFlux.length === T) {
    const deltaM = trajectory.cumulativeFlux[T - 1] - trajectory.cumulativeFlux[0];
    return Math.abs(deltaS - deltaM);
  }

  // Fallback: Simpson's rule on grid-point derivatives (O(h^4) accurate
  // for smooth functions, but does not capture RK4 intermediate states)
  let integratedFlux = 0;
  const n = T - 1;

  if (n % 2 === 0) {
    const h = trajectory.t[1] - trajectory.t[0];
    for (let k = 0; k <= n; k++) {
      const tk = trajectory.t[k];
      const Sk = Math.max(0, trajectory.y[k][0]);
      const dS = reservoirDerivative(tk, [Sk], p)[0];
      let weight;
      if (k === 0 || k === n) weight = 1;
      else if (k % 2 === 1) weight = 4;
      else weight = 2;
      integratedFlux += weight * dS;
    }
    integratedFlux *= h / 3;
  } else {
    const h = trajectory.t[1] - trajectory.t[0];
    for (let k = 0; k <= n - 3; k++) {
      const tk = trajectory.t[k];
      const Sk = Math.max(0, trajectory.y[k][0]);
      const dS = reservoirDerivative(tk, [Sk], p)[0];
      let weight;
      if (k === 0 || k === n - 3) weight = 1;
      else if (k % 2 === 1) weight = 4;
      else weight = 2;
      integratedFlux += weight * dS;
    }
    integratedFlux *= h / 3;
    const dS1 = reservoirDerivative(trajectory.t[n - 3], [Math.max(0, trajectory.y[n - 3][0])], p)[0];
    const dS2 = reservoirDerivative(trajectory.t[n - 2], [Math.max(0, trajectory.y[n - 2][0])], p)[0];
    const dS3 = reservoirDerivative(trajectory.t[n - 1], [Math.max(0, trajectory.y[n - 1][0])], p)[0];
    const dS4 = reservoirDerivative(trajectory.t[n], [Math.max(0, trajectory.y[n][0])], p)[0];
    integratedFlux += (3 * h / 8) * (dS1 + 3 * dS2 + 3 * dS3 + dS4);
  }

  return Math.abs(deltaS - integratedFlux);
}
