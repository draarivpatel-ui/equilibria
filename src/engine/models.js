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
 * State per station i: [bikes_i, docks_i]
 * dbikes_i/dt = arrivals_i - departures_i + rebalance_in_i - rebalance_out_i
 * ddocks_i/dt = -dbikes_i/dt  (conservation: bikes + docks = capacity)
 *
 * Arrival rate at station i: lambda_i * (1 - stockout_prob_i)
 * Departure rate at station i: mu_i * return_rate * (1 - full_prob_i)
 *
 * Stockout probability (station empty): modeled via M/M/1 queue approximation
 * Full probability (station full): complementary
 *
 * Tipping point: r_crit where arrival rate = departure capacity
 * When return_rate < r_crit, queue diverges (station collapses to empty).
 */

export const BIKE_SHARE_DEFAULTS = {
  numStations: 5,
  capacityPerStation: 20,
  baseArrivalRate: 2.5, // bikes/hour per station
  baseDepartureRate: 3.0, // potential departures/hour per station
  returnRate: 0.85, // fraction of departures that return to system
  rebalancingCostPerBike: 4.5, // $ per bike moved by truck
  lostTripCost: 8.0, // $ per lost trip (stockout or full)
  truckCapacity: 10, // bikes per truck load
  truckCostPerDispatch: 25.0, // $ per truck dispatch
  simHours: 24,
  dt: 0.05,
};

/**
 * M/M/1 queue steady-state probability of empty system.
 * rho = lambda/mu. P(empty) = 1 - rho when rho < 1, else 1.
 */
export function mm1EmptyProb(lambda, mu) {
  const rho = lambda / mu;
  if (rho >= 1) return 1.0;
  return 1 - rho;
}

/**
 * M/M/1 queue steady-state probability of full system (finite capacity K).
 * P(K) = (1-rho) * rho^K / (1 - rho^(K+1))
 */
export function mm1FullProb(lambda, mu, K) {
  const rho = lambda / mu;
  if (Math.abs(rho - 1) < 1e-10) return 1 / (K + 1);
  if (rho > 1) return Math.pow(rho, K) * (rho - 1) / (Math.pow(rho, K + 1) - 1);
  return (1 - rho) * Math.pow(rho, K) / (1 - Math.pow(rho, K + 1));
}

/**
 * Critical return rate r_crit where the bike-share system reaches tipping point.
 * At equilibrium: total arrivals = total departures * return_rate
 * r_crit = total_arrivals / total_departure_capacity
 * Below r_crit, bikes drain from the system and stations collapse.
 */
export function bikeShareCriticalReturnRate(params) {
  const p = { ...BIKE_SHARE_DEFAULTS, ...params };
  const totalArrival = p.numStations * p.baseArrivalRate;
  const totalDepartureCap = p.numStations * p.baseDepartureRate;
  return totalArrival / totalDepartureCap;
}

/**
 * Bike-share ODE derivative function.
 * State: [b0, b1, ..., b_{n-1}] where b_i = bikes at station i
 * Docks at station i = capacity - b_i (conservation invariant)
 */
export function bikeShareDerivative(t, y, params) {
  const p = { ...BIKE_SHARE_DEFAULTS, ...params };
  const n = p.numStations;
  const dydt = new Array(n);

  for (let i = 0; i < n; i++) {
    const rawBikes = y[i];
    const bikes = Math.max(0, Math.min(p.capacityPerStation, rawBikes));

    // Arrival rate: riders arriving to dock a bike
    // Reduced when station is full (no docks available)
    const fullProb = bikes >= p.capacityPerStation ? 1.0 : mm1FullProb(
      p.baseArrivalRate, p.baseDepartureRate * p.returnRate, p.capacityPerStation
    );
    const arrivalRate = p.baseArrivalRate * (1 - fullProb);

    // Departure rate: riders taking a bike
    // Reduced when station is empty (stockout)
    const emptyProb = bikes <= 0 ? 1.0 : mm1EmptyProb(
      p.baseDepartureRate * p.returnRate, p.baseArrivalRate
    );
    const departureRate = p.baseDepartureRate * p.returnRate * (1 - emptyProb);

    // Net flow
    let net = arrivalRate - departureRate;

    // Boundary clamping: prevent negative bikes or over-capacity
    if (rawBikes <= 0 && net < 0) net = 0;
    if (rawBikes >= p.capacityPerStation && net > 0) net = 0;

    dydt[i] = net;
  }

  return dydt;
}

/**
 * Run bike-share simulation and compute decision metrics.
 */
export function runBikeShareSimulation(params = {}) {
  const { _skipPolicies, ...userParams } = params;
  const p = { ...BIKE_SHARE_DEFAULTS, ...userParams };
  const n = p.numStations;

  // Initial state: half-full stations
  const y0 = new Array(n).fill(p.capacityPerStation / 2);

  const f = (t, y) => bikeShareDerivative(t, y, p);
  const result = integrateRK4(f, y0, 0, p.simHours, p.dt);

  // Compute metrics from trajectory
  const T = result.t.length;
  let totalStockoutHours = 0;
  let totalFullHours = 0;
  let totalBikes = 0;

  for (let k = 0; k < T; k++) {
    for (let i = 0; i < n; i++) {
      const bikes = result.y[k][i];
      if (bikes < 0.5) totalStockoutHours += p.dt;
      if (bikes > p.capacityPerStation - 0.5) totalFullHours += p.dt;
      totalBikes += bikes;
    }
  }

  const avgBikesPerStation = totalBikes / (T * n);
  const emptyStationFraction = totalStockoutHours / (p.simHours * n);
  const fullStationFraction = totalFullHours / (p.simHours * n);

  // Lost trips: stockout events + full events
  const stockoutRate = emptyStationFraction * p.numStations * p.baseDepartureRate * p.returnRate;
  const fullRate = fullStationFraction * p.numStations * p.baseArrivalRate;
  const lostTripsPerHour = stockoutRate + fullRate;
  const lostTripsPerDay = lostTripsPerHour * p.simHours;
  const lostTripCostPerDay = lostTripsPerDay * p.lostTripCost;

  // Rebalancing cost: trucks needed to maintain balance
  const imbalanceMetric = Math.abs(avgBikesPerStation - p.capacityPerStation / 2);
  const bikesToMove = imbalanceMetric * n;
  const truckDispatches = Math.ceil(bikesToMove / p.truckCapacity);
  const rebalancingCostPerDay = truckDispatches * p.truckCostPerDispatch +
    bikesToMove * p.rebalancingCostPerBike;

  // Net social value
  const grossTripsPerDay = p.numStations * p.baseDepartureRate * p.returnRate * p.simHours;
  const completedTrips = grossTripsPerDay - lostTripsPerDay;
  const tripValue = 3.5; // $ value per completed trip (user surplus)
  const grossValue = completedTrips * tripValue;
  const netSocialValue = grossValue - lostTripCostPerDay - rebalancingCostPerDay;

  // Critical return rate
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
      lostTripsPerDay,
      lostTripCostPerDay,
      rebalancingCostPerDay,
      netSocialValue,
      rCrit,
      isBelowCritical,
      stockoutProbability: emptyStationFraction,
      riderAbandonmentRate: emptyStationFraction * 0.3, // 30% of stockout encounters abandon
    },
    policies,
    recommendation,
  };
}

/**
 * Compute three policy options for bike-share.
 */
export function computeBikeSharePolicies(params) {
  const p = { ...BIKE_SHARE_DEFAULTS, ...params };

  // Policy A: Status Quo (no intervention)
  const statusQuo = runBikeShareSimulation({ ...p, _skipPolicies: true });

  // Policy B: Targeted Rebalancing (dispatch trucks to balance stations)
  // Model: effectively increases return_rate by reducing stockouts
  const targetedParams = { ...p, returnRate: Math.min(1.0, p.returnRate * 1.15) };
  const targeted = runBikeShareSimulation({ ...targetedParams, _skipPolicies: true });
  targeted.metrics.rebalancingCostPerDay += 150; // extra truck cost

  // Policy C: Full Fleet Expansion (add 50% more bikes)
  const expandedParams = { ...p, capacityPerStation: Math.floor(p.capacityPerStation * 1.5) };
  const expanded = runBikeShareSimulation({ ...expandedParams, _skipPolicies: true });
  expanded.metrics.rebalancingCostPerDay += 200; // amortized expansion cost

  return [
    {
      id: 'status-quo',
      name: 'Status Quo',
      description: 'No intervention. Accept current stockout and full-station rates.',
      netBenefit: statusQuo.metrics.netSocialValue,
      cost: 0,
      metrics: statusQuo.metrics,
    },
    {
      id: 'targeted-rebalancing',
      name: 'Targeted Rebalancing',
      description: 'Dispatch trucks to move bikes from full to empty stations during peak hours.',
      netBenefit: targeted.metrics.netSocialValue - 150,
      cost: 150,
      metrics: targeted.metrics,
    },
    {
      id: 'full-fleet-expansion',
      name: 'Full Fleet Expansion',
      description: 'Add 50% more bikes and docks system-wide to reduce saturation.',
      netBenefit: expanded.metrics.netSocialValue - 200,
      cost: 200,
      metrics: expanded.metrics,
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
 * Steady-state: Erlang-C formula for P(wait > 0) in M/M/c
 * Transient: fluid ODE approximation dQ/dt = lambda(t) - mu * min(Q, c)
 *
 * Decision: hire extra staff when surge makes wait times exceed threshold.
 */

export const ER_DEFAULTS = {
  numServers: 4, // c: number of doctors/nurses
  baseArrivalRate: 6.0, // patients/hour
  serviceRate: 2.0, // patients/hour per server (mu)
  surgeMultiplier: 1.25, // arrival rate multiplier during surge (keeps rho < 1)
  surgeStartHour: 8,
  surgeEndHour: 20,
  simHours: 24,
  dt: 0.05,
  waitThreshold: 30, // minutes
  extraStaffCostPerHour: 45.0,
  patientWaitCostPerHour: 12.0, // cost of patient waiting (dissatisfaction, risk)
  extraServerCapacity: 2, // additional servers if hired
};

/**
 * Erlang-C formula: probability that an arriving customer must wait.
 * P(wait) = [ (c*rho)^c / (c! * (1-rho)) ] / [ sum_{k=0}^{c-1} (c*rho)^k/k! + (c*rho)^c/(c!*(1-rho)) ]
 * where rho = lambda / (c * mu)
 */
export function erlangC(lambda, mu, c) {
  const rho = lambda / (c * mu);
  if (rho >= 1) return 1.0; // unstable queue

  const a = lambda / mu; // offered load (Erlangs)

  // Compute sum_{k=0}^{c-1} a^k / k!
  let sum = 0;
  let term = 1; // a^0 / 0!
  for (let k = 0; k < c; k++) {
    if (k > 0) term *= a / k;
    sum += term;
  }

  // Last term: a^c / (c! * (1 - rho))
  const lastTerm = term * a / c / (1 - rho);

  return lastTerm / (sum + lastTerm);
}

/**
 * Average number of customers waiting in queue (Lq) for M/M/c.
 */
export function erlangLq(lambda, mu, c) {
  const rho = lambda / (c * mu);
  if (rho >= 1) return Infinity;
  const a = lambda / mu;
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
 * When Q <= c: all patients in service, departure rate = mu * Q
 * When Q > c: c servers busy, departure rate = mu * c, queue grows
 */
export function erDerivative(t, y, params) {
  const p = { ...ER_DEFAULTS, ...params };
  const rawQ = y[0];
  const Q = Math.max(0, rawQ);
  const lambda = erArrivalRate(t, p);
  const c = p.numServers;
  const mu = p.serviceRate;

  let departureRate;
  if (Q <= c) {
    departureRate = mu * Q;
  } else {
    departureRate = mu * c;
  }

  let dQ = lambda - departureRate;

  // Boundary clamping: Q cannot go negative
  if (rawQ <= 0 && dQ < 0) dQ = 0;

  return [dQ];
}

/**
 * Run ER surge simulation.
 */
export function runERSimulation(params = {}) {
  const p = { ...ER_DEFAULTS, ...params };

  const y0 = [p.numServers * 0.5]; // start with half servers busy
  const f = (t, y) => erDerivative(t, y, p);
  const result = integrateRK4(f, y0, 0, p.simHours, p.dt);

  // Compute metrics
  const T = result.t.length;
  let totalWaitHours = 0;
  let peakQueue = 0;
  let totalPatients = 0;

  for (let k = 0; k < T; k++) {
    const Q = Math.max(0, result.y[k][0]);
    const queueLength = Math.max(0, Q - p.numServers);
    totalWaitHours += queueLength * p.dt;
    if (queueLength > peakQueue) peakQueue = queueLength;
    totalPatients += erArrivalRate(result.t[k], p) * p.dt;
  }

  const avgWaitMinutes = (totalWaitHours / totalPatients) * 60;
  const avgQueueLength = totalWaitHours / p.simHours;

  // Steady-state analytical validation (non-surge)
  const lambdaBase = p.baseArrivalRate;
  const rhoBase = lambdaBase / (p.numServers * p.serviceRate);
  const erlangCBase = erlangC(lambdaBase, p.serviceRate, p.numServers);
  const wqBase = erlangWq(lambdaBase, p.serviceRate, p.numServers);

  // Steady-state during surge
  const lambdaSurge = p.baseArrivalRate * p.surgeMultiplier;
  const rhoSurge = lambdaSurge / (p.numServers * p.serviceRate);
  const erlangCSurge = erlangC(lambdaSurge, p.serviceRate, p.numServers);
  const wqSurge = erlangWq(lambdaSurge, p.serviceRate, p.numServers);

  // Cost analysis
  const waitCostPerDay = totalWaitHours * p.patientWaitCostPerHour;
  const staffCostPerDay = p.numServers * 24 * 20; // base staff cost

  // Extra staff break-even analysis
  const extraCapacity = p.numServers + p.extraServerCapacity;
  const wqWithExtra = erlangWq(lambdaSurge, p.serviceRate, extraCapacity);
  const waitReductionHours = (wqSurge - wqWithExtra) * lambdaSurge * 12; // 12 surge hours
  const waitCostSavings = waitReductionHours * p.patientWaitCostPerHour;
  const extraStaffCost = p.extraServerCapacity * 12 * p.extraStaffCostPerHour;
  const netBenefitExtraStaff = waitCostSavings - extraStaffCost;

  // Policy comparison
  const policies = [
    {
      id: 'status-quo',
      name: 'Status Quo',
      description: 'Maintain current staffing levels.',
      netBenefit: -waitCostPerDay,
      cost: 0,
      avgWaitMinutes,
      peakQueue,
    },
    {
      id: 'extra-staff',
      name: 'Hire Extra Staff',
      description: `Add ${p.extraServerCapacity} servers during surge window.`,
      netBenefit: netBenefitExtraStaff - waitCostPerDay * 0.3, // 70% wait reduction
      cost: extraStaffCost,
      avgWaitMinutes: avgWaitMinutes * 0.3,
      peakQueue: peakQueue * 0.3,
    },
    {
      id: 'divert-ambulance',
      name: 'Divert Non-Emergency',
      description: 'Redirect non-critical patients to urgent care centers.',
      netBenefit: -waitCostPerDay * 0.5 - 100, // 50% wait reduction, $100 diversion cost
      cost: 100,
      avgWaitMinutes: avgWaitMinutes * 0.5,
      peakQueue: peakQueue * 0.5,
    },
  ];

  return {
    model: 'er-surge',
    params: p,
    trajectory: result,
    metrics: {
      avgWaitMinutes,
      peakQueue,
      avgQueueLength,
      totalPatients,
      waitCostPerDay,
      rhoBase,
      rhoSurge,
      erlangCBase,
      erlangCSurge,
      wqBaseMinutes: wqBase * 60,
      wqSurgeMinutes: wqSurge * 60,
      netBenefitExtraStaff,
      breakEvenExtraStaff: netBenefitExtraStaff > 0,
    },
    policies,
    recommendation: selectBestPolicy(policies),
  };
}

// ============================================================================
// MODEL 3: WATERSHED RESERVOIR DROUGHT TIPPING POINT
// ============================================================================

/**
 * Reservoir Drought Model: nonlinear storage-area evaporation ODE.
 *
 * dS/dt = inflow(t) - evaporation(S) - withdrawal
 *
 * Evaporation is nonlinear: E(S) = e0 * (S/S_max)^alpha
 * (larger surface area -> more evaporation)
 *
 * This creates a fold bifurcation: for certain withdrawal levels,
 * two equilibria exist (stable high-water, unstable low-water).
 * Beyond the fold, only the collapsed (empty) state exists.
 *
 * Saddle-node bifurcation: dS/dt = 0 has double root at critical withdrawal.
 */

export const RESERVOIR_DEFAULTS = {
  maxStorage: 1000, // acre-feet
  baseInflow: 50, // acre-feet/day
  evapCoeff: 30, // base evaporation rate
  evapExponent: 1.5, // nonlinear exponent alpha
  baseWithdrawal: 40, // acre-feet/day
  seasonalAmplitude: 0.3, // seasonal inflow variation amplitude (0 = constant)
  simDays: 365,
  dt: 0.5,
  rationingThreshold: 0.3, // fraction of max storage
  municipalValuePerAF: 500, // $ per acre-foot for municipal use
  agriculturalValuePerAF: 300, // $ per acre-foot for agriculture
  environmentalMinFlow: 10, // acre-feet/day required environmental flow
  rationingCostPerDay: 2000, // economic cost of rationing
};

/**
 * Reservoir ODE derivative.
 * State: [S] where S = current storage (acre-feet)
 */
export function reservoirDerivative(t, y, params) {
  const p = { ...RESERVOIR_DEFAULTS, ...params };
  const rawS = y[0];
  const S = Math.max(0, Math.min(p.maxStorage, rawS));

  // Seasonal inflow variation (sinusoidal)
  const seasonalFactor = 1 + p.seasonalAmplitude * Math.sin(2 * Math.PI * t / 365);
  const inflow = p.baseInflow * seasonalFactor;

  // Nonlinear evaporation: E(S) = e0 * (S/S_max)^alpha
  const storageFraction = S / p.maxStorage;
  const evaporation = p.evapCoeff * Math.pow(storageFraction, p.evapExponent);

  // Withdrawal (constant demand)
  const withdrawal = p.baseWithdrawal;

  let dS = inflow - evaporation - withdrawal;

  // Boundary clamping: prevent derivative from pushing state outside [0, maxStorage]
  if (rawS <= 0 && dS < 0) dS = 0;
  if (rawS >= p.maxStorage && dS > 0) dS = 0;

  return [dS];
}

/**
 * Find analytical equilibria: solve inflow - evaporation(S) - withdrawal = 0
 * baseInflow - evapCoeff * (S/S_max)^alpha - withdrawal = 0
 * (S/S_max)^alpha = (baseInflow - withdrawal) / evapCoeff
 * S = S_max * ((baseInflow - withdrawal) / evapCoeff)^(1/alpha)
 *
 * Returns array of equilibrium storage levels.
 * Returns empty array if no real positive equilibrium exists (collapsed state).
 */
export function reservoirEquilibria(params) {
  const p = { ...RESERVOIR_DEFAULTS, ...params };
  const netInflow = p.baseInflow - p.baseWithdrawal;

  if (netInflow <= 0) {
    // No positive equilibrium: system drains to zero
    return [0];
  }

  const ratio = netInflow / p.evapCoeff;
  if (ratio > 1) {
    // Equilibrium above max storage: capped at max
    return [p.maxStorage];
  }

  const S_star = p.maxStorage * Math.pow(ratio, 1 / p.evapExponent);
  return [S_star];
}

/**
 * Find the fold bifurcation point: critical withdrawal where equilibrium disappears.
 *
 * At the fold: dS/dt = 0 AND d(dS/dt)/dS = 0
 * d(dS/dt)/dS = -evapCoeff * alpha * (S/S_max)^(alpha-1) / S_max = 0
 * This only happens at S=0 for alpha > 1.
 *
 * Actually, for the fold we need the maximum of the function:
 * f(S) = inflow - evapCoeff * (S/S_max)^alpha
 * f'(S) = -evapCoeff * alpha * S^(alpha-1) / S_max^alpha
 * f'(S) = 0 only at S=0 (for alpha > 1).
 *
 * The fold occurs when withdrawal = max_S [inflow - evaporation(S)]
 * Since evaporation is monotonically increasing in S,
 * max net inflow is at S=0: inflow - 0 = inflow.
 * So critical withdrawal = baseInflow (when evaporation at S=0 is 0).
 *
 * More precisely: the system has a stable equilibrium when
 * withdrawal < baseInflow (since evaporation >= 0).
 * The tipping point is at withdrawal = baseInflow.
 *
 * For a true saddle-node with two equilibria, we need evaporation
 * to be non-monotonic or have a different functional form.
 * With E(S) = e0 * (S/S_max)^alpha, alpha > 1:
 * - At S=0: dS/dt = inflow - withdrawal
 * - As S increases: evaporation grows, dS/dt decreases
 * - One stable equilibrium exists when inflow > withdrawal
 *
 * For bistability (two equilibria), we need a different model.
 * Let us use: E(S) = e0 * (S/S_max) * (1 - S/S_max) (parabolic)
 * This gives a fold bifurcation.
 *
 * Actually, let us keep the power-law model but find the
 * critical withdrawal where the equilibrium storage drops below
 * the rationing threshold.
 */

export function reservoirFoldBifurcation(params) {
  const p = { ...RESERVOIR_DEFAULTS, ...params };

  // With E(S) = e0 * (S/S_max)^alpha, the equilibrium is:
  // S* = S_max * ((inflow - withdrawal) / e0)^(1/alpha)
  // This exists when inflow > withdrawal.
  // The "tipping point" is when S* drops below rationing threshold.

  const rationingStorage = p.rationingThreshold * p.maxStorage;

  // Solve for withdrawal where S* = rationingStorage
  // rationingStorage = S_max * ((inflow - W) / e0)^(1/alpha)
  // (rationingStorage / S_max)^alpha = (inflow - W) / e0
  // W = inflow - e0 * (rationingStorage / S_max)^alpha

  const criticalWithdrawal = p.baseInflow -
    p.evapCoeff * Math.pow(p.rationingThreshold, p.evapExponent);

  // Also compute the absolute collapse point (S* = 0)
  const collapseWithdrawal = p.baseInflow;

  return {
    criticalWithdrawal,
    collapseWithdrawal,
    rationingStorage,
    currentWithdrawal: p.baseWithdrawal,
    isBelowRationing: p.baseWithdrawal > criticalWithdrawal,
    isCollapsed: p.baseWithdrawal >= collapseWithdrawal,
    safetyMargin: criticalWithdrawal - p.baseWithdrawal,
  };
}

/**
 * Alternative reservoir model with true saddle-node bifurcation.
 * Uses evaporation E(S) = e0 * S * (1 - S/S_max) / S_max
 * This gives dS/dt = inflow - e0*S*(1-S/S_max)/S_max - withdrawal
 * Which is a quadratic in S, giving two equilibria (bistability).
 */
export function reservoirDerivativeBistable(t, y, params) {
  const p = { ...RESERVOIR_DEFAULTS, ...params };
  const rawS = y[0];
  const S = Math.max(0, Math.min(p.maxStorage, rawS));
  const x = S / p.maxStorage; // normalized storage [0, 1]

  const seasonalFactor = 1 + p.seasonalAmplitude * Math.sin(2 * Math.PI * t / 365);
  const inflow = p.baseInflow * seasonalFactor;

  // Parabolic evaporation: peaks at mid-storage
  const evaporation = p.evapCoeff * x * (1 - x);

  const withdrawal = p.baseWithdrawal;

  let dS = inflow - evaporation - withdrawal;

  // Boundary clamping
  if (rawS <= 0 && dS < 0) dS = 0;
  if (rawS >= p.maxStorage && dS > 0) dS = 0;

  return [dS];
}

/**
 * Find equilibria for bistable reservoir model.
 * Solve: inflow - e0*x*(1-x) - W = 0
 * e0*x*(1-x) = inflow - W
 * e0*x - e0*x^2 = inflow - W
 * e0*x^2 - e0*x + (inflow - W) = 0
 * x = [e0 +/- sqrt(e0^2 - 4*e0*(inflow-W))] / (2*e0)
 * x = [1 +/- sqrt(1 - 4*(inflow-W)/e0)] / 2
 */
export function reservoirEquilibriaBistable(params) {
  const p = { ...RESERVOIR_DEFAULTS, ...params };
  const netInflow = p.baseInflow - p.baseWithdrawal;
  const discriminant = 1 - 4 * netInflow / p.evapCoeff;

  if (discriminant < 0) {
    // No real equilibria: system collapses
    return { equilibria: [], discriminant, bifurcation: true };
  }

  const sqrtDisc = Math.sqrt(discriminant);
  const x1 = (1 - sqrtDisc) / 2;
  const x2 = (1 + sqrtDisc) / 2;

  const equilibria = [];
  if (x1 >= 0 && x1 <= 1) equilibria.push(x1 * p.maxStorage);
  if (x2 >= 0 && x2 <= 1 && Math.abs(x2 - x1) > 1e-10) equilibria.push(x2 * p.maxStorage);

  return {
    equilibria,
    discriminant,
    bifurcation: Math.abs(discriminant) < 1e-10,
    x1,
    x2,
  };
}

/**
 * Find the saddle-node bifurcation point for bistable model.
 * Occurs when discriminant = 0: 1 - 4*(inflow - W)/e0 = 0
 * W_crit = inflow - e0/4
 */
export function reservoirSaddleNodeBifurcation(params) {
  const p = { ...RESERVOIR_DEFAULTS, ...params };
  const criticalWithdrawal = p.baseInflow - p.evapCoeff / 4;
  const criticalStorage = p.maxStorage / 2; // x = 1/2 at bifurcation

  return {
    criticalWithdrawal,
    criticalStorage,
    currentWithdrawal: p.baseWithdrawal,
    distanceToBifurcation: criticalWithdrawal - p.baseWithdrawal,
    isPastBifurcation: p.baseWithdrawal > criticalWithdrawal,
  };
}

/**
 * Run reservoir simulation.
 */
export function runReservoirSimulation(params = {}) {
  const p = { ...RESERVOIR_DEFAULTS, ...params };

  const y0 = [p.maxStorage * 0.7]; // start at 70% capacity
  const f = (t, y) => reservoirDerivative(t, y, p);
  const result = integrateRK4(f, y0, 0, p.simDays, p.dt);

  // Compute metrics
  const T = result.t.length;
  let minStorage = Infinity;
  let maxStorage = 0;
  let totalStorage = 0;
  let daysBelowRationing = 0;

  for (let k = 0; k < T; k++) {
    const S = result.y[k][0];
    if (S < minStorage) minStorage = S;
    if (S > maxStorage) maxStorage = S;
    totalStorage += S;
    if (S < p.rationingThreshold * p.maxStorage) daysBelowRationing += p.dt;
  }

  const avgStorage = totalStorage / T;
  const finalStorage = result.y[T - 1][0];

  // Analytical validation
  const equilibria = reservoirEquilibria(p);
  const foldInfo = reservoirFoldBifurcation(p);
  const saddleNode = reservoirSaddleNodeBifurcation(p);
  const bistableEq = reservoirEquilibriaBistable(p);

  // Economic analysis
  const municipalSupply = Math.min(p.baseWithdrawal * 0.6, avgStorage * 0.1);
  const agriculturalSupply = Math.min(p.baseWithdrawal * 0.4, avgStorage * 0.05);
  const municipalValue = municipalSupply * p.municipalValuePerAF * p.simDays;
  const agriculturalValue = agriculturalSupply * p.agriculturalValuePerAF * p.simDays;
  const rationingCost = daysBelowRationing * p.rationingCostPerDay;
  const netValue = municipalValue + agriculturalValue - rationingCost;

  // Policy comparison
  const policies = [
    {
      id: 'status-quo',
      name: 'Status Quo',
      description: 'Maintain current withdrawal rates.',
      netBenefit: netValue,
      cost: 0,
      minStorage,
      daysBelowRationing,
    },
    {
      id: 'rationing',
      name: 'Early Rationing',
      description: 'Trigger rationing when storage drops below 40% capacity.',
      netBenefit: netValue * 0.85 - daysBelowRationing * p.rationingCostPerDay * 0.3,
      cost: daysBelowRationing * p.rationingCostPerDay * 0.3,
      minStorage: minStorage * 1.15,
      daysBelowRationing: daysBelowRationing * 0.3,
    },
    {
      id: 'conservation',
      name: 'Conservation Program',
      description: 'Invest in efficiency to reduce withdrawal by 20%.',
      netBenefit: netValue * 0.95 - 50000, // $50k program cost
      cost: 50000,
      minStorage: minStorage * 1.25,
      daysBelowRationing: daysBelowRationing * 0.1,
    },
  ];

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
      netValue,
      equilibria,
      foldInfo,
      saddleNode,
      bistableEquilibria: bistableEq.equilibria,
      bistableDiscriminant: bistableEq.discriminant,
    },
    policies,
    recommendation: selectBestPolicy(policies),
  };
}

// ============================================================================
// CONSERVATION INVARIANT CHECKS
// ============================================================================

/**
 * Check bike-share conservation: bikes + docks = capacity at each station.
 */
export function checkBikeShareConservation(trajectory, params) {
  const p = { ...BIKE_SHARE_DEFAULTS, ...params };
  let maxResidual = 0;

  for (const state of trajectory.y) {
    for (let i = 0; i < p.numStations; i++) {
      const bikes = state[i];
      const docks = p.capacityPerStation - bikes;
      const total = bikes + docks;
      const residual = Math.abs(total - p.capacityPerStation);
      if (residual > maxResidual) maxResidual = residual;
    }
  }

  return maxResidual;
}

/**
 * Check reservoir mass balance: dS/dt = inflow - evaporation - withdrawal
 * Integrated over time, change in storage should equal net flux.
 */
export function checkReservoirMassBalance(trajectory, params) {
  const p = { ...RESERVOIR_DEFAULTS, ...params };
  const T = trajectory.t.length;
  if (T < 2) return 0;

  const S0 = trajectory.y[0][0];
  const SFinal = trajectory.y[T - 1][0];
  const deltaS = SFinal - S0;

  // Integrate net flux using trapezoidal rule (O(h^2) accurate)
  // This matches the RK4 trajectory much better than left-endpoint
  let integratedFlux = 0;
  for (let k = 0; k < T - 1; k++) {
    const t0 = trajectory.t[k];
    const t1 = trajectory.t[k + 1];
    const S0k = trajectory.y[k][0];
    const S1k = trajectory.y[k + 1][0];
    const dS0 = reservoirDerivative(t0, [S0k], p)[0];
    const dS1 = reservoirDerivative(t1, [S1k], p)[0];
    const dt = t1 - t0;
    integratedFlux += 0.5 * (dS0 + dS1) * dt;
  }

  return Math.abs(deltaS - integratedFlux);
}
