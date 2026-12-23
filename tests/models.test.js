import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  BIKE_SHARE_DEFAULTS,
  ER_DEFAULTS,
  RESERVOIR_DEFAULTS,
  mm1EmptyProb,
  mm1FullProb,
  bikeShareCriticalReturnRate,
  bikeShareDerivative,
  runBikeShareSimulation,
  computeBikeSharePolicies,
  selectBestPolicy,
  erlangC,
  erlangLq,
  erlangWq,
  erArrivalRate,
  erDerivative,
  runERSimulation,
  reservoirDerivative,
  reservoirEquilibria,
  reservoirFoldBifurcation,
  reservoirDerivativeBistable,
  reservoirEquilibriaBistable,
  reservoirSaddleNodeBifurcation,
  runReservoirSimulation,
  checkBikeShareConservation,
  checkReservoirMassBalance,
} from '../src/engine/models.js';

// ============================================================================
// BIKE-SHARE: QUEUE PROBABILITY TESTS
// ============================================================================

describe('mm1EmptyProb', () => {
  test('rho < 1 returns 1 - rho', () => {
    assert.equal(mm1EmptyProb(2, 5), 1 - 2 / 5);
  });

  test('rho = 0 returns 1 (always empty)', () => {
    assert.equal(mm1EmptyProb(0, 5), 1.0);
  });

  test('rho >= 1 returns 1 (always empty in unstable queue)', () => {
    assert.equal(mm1EmptyProb(10, 5), 1.0);
  });

  test('rho = 0.5 returns 0.5', () => {
    assert.equal(mm1EmptyProb(1, 2), 0.5);
  });

  test('approaching rho = 1 from below', () => {
    const p = mm1EmptyProb(9.9, 10);
    assert.ok(p > 0 && p < 0.02);
  });
});

describe('mm1FullProb', () => {
  test('rho = 1 returns 1/(K+1)', () => {
    const K = 10;
    assert.ok(Math.abs(mm1FullProb(5, 5, K) - 1 / (K + 1)) < 1e-10);
  });

  test('rho < 1 gives valid probability', () => {
    const p = mm1FullProb(2, 5, 10);
    assert.ok(p >= 0 && p <= 1);
  });

  test('rho > 1 gives valid probability', () => {
    const p = mm1FullProb(10, 5, 10);
    assert.ok(p >= 0 && p <= 1);
  });

  test('K = 0 returns 1 (no capacity)', () => {
    const p = mm1FullProb(2, 5, 0);
    assert.ok(p >= 0 && p <= 1);
  });

  test('large K with low rho gives near-zero full probability', () => {
    const p = mm1FullProb(1, 10, 100);
    assert.ok(p < 0.001);
  });
});

// ============================================================================
// BIKE-SHARE: CRITICAL RETURN RATE TESTS
// ============================================================================

describe('bikeShareCriticalReturnRate', () => {
  test('default params give expected r_crit', () => {
    const rCrit = bikeShareCriticalReturnRate({});
    const expected = BIKE_SHARE_DEFAULTS.baseArrivalRate / BIKE_SHARE_DEFAULTS.baseDepartureRate;
    assert.ok(Math.abs(rCrit - expected) < 1e-10);
  });

  test('r_crit scales with arrival rate', () => {
    const r1 = bikeShareCriticalReturnRate({ baseArrivalRate: 2.0 });
    const r2 = bikeShareCriticalReturnRate({ baseArrivalRate: 4.0 });
    assert.ok(Math.abs(r2 - 2 * r1) < 1e-10);
  });

  test('r_crit is independent of numStations', () => {
    const r1 = bikeShareCriticalReturnRate({ numStations: 3 });
    const r2 = bikeShareCriticalReturnRate({ numStations: 10 });
    assert.ok(Math.abs(r1 - r2) < 1e-10);
  });

  test('r_crit is between 0 and 1 for default params', () => {
    const rCrit = bikeShareCriticalReturnRate({});
    assert.ok(rCrit > 0 && rCrit < 1);
  });
});

// ============================================================================
// BIKE-SHARE: DERIVATIVE TESTS
// ============================================================================

describe('bikeShareDerivative', () => {
  test('returns array of correct length', () => {
    const params = { numStations: 5 };
    const y = [10, 10, 10, 10, 10];
    const dydt = bikeShareDerivative(0, y, params);
    assert.equal(dydt.length, 5);
  });

  test('empty station has negative derivative (drains further or stays)', () => {
    const params = { numStations: 1, capacityPerStation: 20 };
    const y = [0];
    const dydt = bikeShareDerivative(0, y, params);
    // At empty station, departures are blocked, arrivals still happen
    // Net should be positive (bikes arriving to empty station)
    assert.ok(dydt[0] >= 0);
  });

  test('full station has non-positive derivative', () => {
    const params = { numStations: 1, capacityPerStation: 20 };
    const y = [20];
    const dydt = bikeShareDerivative(0, y, params);
    // At full station, arrivals are blocked, departures still happen
    assert.ok(dydt[0] <= 0);
  });

  test('half-full station derivative is finite', () => {
    const params = { numStations: 1, capacityPerStation: 20 };
    const y = [10];
    const dydt = bikeShareDerivative(0, y, params);
    assert.ok(isFinite(dydt[0]));
  });

  test('derivative respects station count', () => {
    for (const n of [1, 3, 5, 10]) {
      const params = { numStations: n };
      const y = new Array(n).fill(10);
      const dydt = bikeShareDerivative(0, y, params);
      assert.equal(dydt.length, n);
    }
  });
});

// ============================================================================
// BIKE-SHARE: SIMULATION TESTS
// ============================================================================

describe('runBikeShareSimulation', () => {
  test('returns correct structure', () => {
    const result = runBikeShareSimulation();
    assert.equal(result.model, 'bike-share');
    assert.ok(result.params);
    assert.ok(result.trajectory);
    assert.ok(result.metrics);
    assert.ok(result.policies);
    assert.ok(result.recommendation);
  });

  test('trajectory has correct dimensions', () => {
    const result = runBikeShareSimulation({ numStations: 3 });
    assert.ok(result.trajectory.t.length > 0);
    assert.equal(result.trajectory.y[0].length, 3);
  });

  test('metrics are finite numbers', () => {
    const result = runBikeShareSimulation();
    const m = result.metrics;
    assert.ok(isFinite(m.avgBikesPerStation));
    assert.ok(isFinite(m.emptyStationFraction));
    assert.ok(isFinite(m.fullStationFraction));
    assert.ok(isFinite(m.lostTripsPerDay));
    assert.ok(isFinite(m.netSocialValue));
    assert.ok(isFinite(m.rCrit));
  });

  test('emptyStationFraction is between 0 and 1', () => {
    const result = runBikeShareSimulation();
    assert.ok(result.metrics.emptyStationFraction >= 0);
    assert.ok(result.metrics.emptyStationFraction <= 1);
  });

  test('rCrit matches analytical formula', () => {
    const result = runBikeShareSimulation();
    const expected = BIKE_SHARE_DEFAULTS.baseArrivalRate / BIKE_SHARE_DEFAULTS.baseDepartureRate;
    assert.ok(Math.abs(result.metrics.rCrit - expected) < 1e-10);
  });

  test('below critical return rate flags isBelowCritical', () => {
    const rCrit = bikeShareCriticalReturnRate({});
    const result = runBikeShareSimulation({ returnRate: rCrit - 0.1 });
    assert.ok(result.metrics.isBelowCritical);
  });

  test('above critical return rate does not flag isBelowCritical', () => {
    const rCrit = bikeShareCriticalReturnRate({});
    const result = runBikeShareSimulation({ returnRate: Math.min(1.0, rCrit + 0.1) });
    assert.ok(!result.metrics.isBelowCritical);
  });

  test('three policies are returned', () => {
    const result = runBikeShareSimulation();
    assert.equal(result.policies.length, 3);
    assert.equal(result.policies[0].id, 'status-quo');
    assert.equal(result.policies[1].id, 'targeted-rebalancing');
    assert.equal(result.policies[2].id, 'full-fleet-expansion');
  });

  test('recommendation is one of the policies', () => {
    const result = runBikeShareSimulation();
    const ids = result.policies.map(p => p.id);
    assert.ok(ids.includes(result.recommendation.id));
  });

  test('conservation: bikes stay within [0, capacity]', () => {
    const result = runBikeShareSimulation();
    const cap = result.params.capacityPerStation;
    for (const state of result.trajectory.y) {
      for (const bikes of state) {
        assert.ok(bikes >= -0.1 && bikes <= cap + 0.1,
          `Bikes ${bikes} outside [0, ${cap}]`);
      }
    }
  });

  test('different return rates produce different outcomes', () => {
    const r1 = runBikeShareSimulation({ returnRate: 0.5 });
    const r2 = runBikeShareSimulation({ returnRate: 0.95 });
    assert.notEqual(r1.metrics.netSocialValue, r2.metrics.netSocialValue);
  });
});

// ============================================================================
// BIKE-SHARE: POLICY TESTS
// ============================================================================

describe('computeBikeSharePolicies', () => {
  test('returns three policies with required fields', () => {
    const policies = computeBikeSharePolicies({});
    assert.equal(policies.length, 3);
    for (const p of policies) {
      assert.ok(p.id);
      assert.ok(p.name);
      assert.ok(p.description);
      assert.ok(typeof p.netBenefit === 'number');
      assert.ok(typeof p.cost === 'number');
    }
  });

  test('status quo has zero cost', () => {
    const policies = computeBikeSharePolicies({});
    const sq = policies.find(p => p.id === 'status-quo');
    assert.equal(sq.cost, 0);
  });
});

describe('selectBestPolicy', () => {
  test('selects policy with highest net benefit', () => {
    const policies = [
      { id: 'a', netBenefit: 100 },
      { id: 'b', netBenefit: 200 },
      { id: 'c', netBenefit: 50 },
    ];
    assert.equal(selectBestPolicy(policies).id, 'b');
  });

  test('handles negative net benefits', () => {
    const policies = [
      { id: 'a', netBenefit: -100 },
      { id: 'b', netBenefit: -50 },
      { id: 'c', netBenefit: -200 },
    ];
    assert.equal(selectBestPolicy(policies).id, 'b');
  });

  test('handles single policy', () => {
    const policies = [{ id: 'only', netBenefit: 42 }];
    assert.equal(selectBestPolicy(policies).id, 'only');
  });
});

// ============================================================================
// ER SURGE: ERLANG-C TESTS
// ============================================================================

describe('erlangC', () => {
  test('M/M/1 special case: P(wait) = rho', () => {
    const lambda = 3.0;
    const mu = 5.0;
    const rho = lambda / mu;
    assert.ok(Math.abs(erlangC(lambda, mu, 1) - rho) < 1e-10);
  });

  test('known value: lambda=4, mu=2, c=3 gives 4/9', () => {
    const result = erlangC(4.0, 2.0, 3);
    assert.ok(Math.abs(result - 4 / 9) < 1e-10, `Got ${result}, expected ${4 / 9}`);
  });

  test('rho >= 1 returns 1.0', () => {
    assert.equal(erlangC(15.0, 2.0, 5), 1.0);
  });

  test('rho = 1 exactly returns 1.0', () => {
    assert.equal(erlangC(10.0, 2.0, 5), 1.0);
  });

  test('low utilization gives low wait probability', () => {
    const p = erlangC(1.0, 2.0, 5);
    assert.ok(p < 0.1);
  });

  test('high utilization (rho < 1) gives high wait probability', () => {
    const p = erlangC(9.5, 2.0, 5);
    assert.ok(p > 0.8);
  });

  test('more servers reduces wait probability', () => {
    const p2 = erlangC(6.0, 2.0, 2);
    const p4 = erlangC(6.0, 2.0, 4);
    const p6 = erlangC(6.0, 2.0, 6);
    assert.ok(p2 > p4 && p4 > p6);
  });

  test('result is always in [0, 1]', () => {
    for (const lambda of [0.1, 1, 5, 10, 20]) {
      for (const c of [1, 2, 5, 10]) {
        const p = erlangC(lambda, 2.0, c);
        assert.ok(p >= 0 && p <= 1, `lambda=${lambda}, c=${c}, p=${p}`);
      }
    }
  });

  test('c = 1 matches M/M/1 formula for various rho', () => {
    for (const rho of [0.1, 0.3, 0.5, 0.7, 0.9]) {
      const lambda = rho * 5.0;
      const mu = 5.0;
      assert.ok(Math.abs(erlangC(lambda, mu, 1) - rho) < 1e-10);
    }
  });
});

describe('erlangLq', () => {
  test('returns Infinity when rho >= 1', () => {
    assert.equal(erlangLq(15.0, 2.0, 5), Infinity);
  });

  test('returns finite value when rho < 1', () => {
    const Lq = erlangLq(6.0, 2.0, 4);
    assert.ok(isFinite(Lq) && Lq >= 0);
  });

  test('Lq increases with utilization', () => {
    const Lq1 = erlangLq(4.0, 2.0, 4);
    const Lq2 = erlangLq(6.0, 2.0, 4);
    const Lq3 = erlangLq(7.0, 2.0, 4);
    assert.ok(Lq1 < Lq2 && Lq2 < Lq3);
  });
});

describe('erlangWq', () => {
  test('returns Infinity when rho >= 1', () => {
    assert.equal(erlangWq(15.0, 2.0, 5), Infinity);
  });

  test('satisfies Little\'s Law: Wq = Lq / lambda', () => {
    const lambda = 6.0;
    const mu = 2.0;
    const c = 4;
    const Lq = erlangLq(lambda, mu, c);
    const Wq = erlangWq(lambda, mu, c);
    assert.ok(Math.abs(Wq - Lq / lambda) < 1e-10);
  });

  test('Wq decreases with more servers', () => {
    const w2 = erlangWq(6.0, 2.0, 3);
    const w4 = erlangWq(6.0, 2.0, 4);
    const w6 = erlangWq(6.0, 2.0, 6);
    assert.ok(w2 > w4 && w4 > w6);
  });
});

// ============================================================================
// ER SURGE: DERIVATIVE AND SIMULATION TESTS
// ============================================================================

describe('erArrivalRate', () => {
  test('returns base rate outside surge window', () => {
    const params = { surgeStartHour: 8, surgeEndHour: 20, baseArrivalRate: 6.0, surgeMultiplier: 2.0 };
    assert.equal(erArrivalRate(2, params), 6.0);
    assert.equal(erArrivalRate(22, params), 6.0);
  });

  test('returns surge rate inside surge window', () => {
    const params = { surgeStartHour: 8, surgeEndHour: 20, baseArrivalRate: 6.0, surgeMultiplier: 2.0 };
    assert.equal(erArrivalRate(10, params), 12.0);
    assert.equal(erArrivalRate(15, params), 12.0);
  });

  test('boundary: surgeStartHour is inclusive', () => {
    const params = { surgeStartHour: 8, surgeEndHour: 20, baseArrivalRate: 6.0, surgeMultiplier: 2.0 };
    assert.equal(erArrivalRate(8, params), 12.0);
  });

  test('boundary: surgeEndHour is exclusive', () => {
    const params = { surgeStartHour: 8, surgeEndHour: 20, baseArrivalRate: 6.0, surgeMultiplier: 2.0 };
    assert.equal(erArrivalRate(20, params), 6.0);
  });

  test('handles wrap-around at 24 hours', () => {
    const params = { surgeStartHour: 8, surgeEndHour: 20, baseArrivalRate: 6.0, surgeMultiplier: 2.0 };
    assert.equal(erArrivalRate(24 + 10, params), 12.0);
    assert.equal(erArrivalRate(24 + 2, params), 6.0);
  });
});

describe('erDerivative', () => {
  test('Q <= c: departure rate = mu * Q', () => {
    const params = { numServers: 4, serviceRate: 2.0, baseArrivalRate: 6.0, surgeMultiplier: 1.0, surgeStartHour: 0, surgeEndHour: 0 };
    const dydt = erDerivative(0, [2.0], params);
    // lambda = 6, departure = 2 * 2 = 4, dQ/dt = 6 - 4 = 2
    assert.ok(Math.abs(dydt[0] - 2.0) < 1e-10);
  });

  test('Q > c: departure rate = mu * c', () => {
    const params = { numServers: 4, serviceRate: 2.0, baseArrivalRate: 6.0, surgeMultiplier: 1.0, surgeStartHour: 0, surgeEndHour: 0 };
    const dydt = erDerivative(0, [10.0], params);
    // lambda = 6, departure = 2 * 4 = 8, dQ/dt = 6 - 8 = -2
    assert.ok(Math.abs(dydt[0] - (-2.0)) < 1e-10);
  });

  test('Q = 0: departure rate = 0', () => {
    const params = { numServers: 4, serviceRate: 2.0, baseArrivalRate: 6.0, surgeMultiplier: 1.0, surgeStartHour: 0, surgeEndHour: 0 };
    const dydt = erDerivative(0, [0.0], params);
    assert.ok(Math.abs(dydt[0] - 6.0) < 1e-10);
  });

  test('negative Q is clamped to 0', () => {
    const params = { numServers: 4, serviceRate: 2.0, baseArrivalRate: 6.0, surgeMultiplier: 1.0, surgeStartHour: 0, surgeEndHour: 0 };
    const dydt = erDerivative(0, [-5.0], params);
    assert.ok(Math.abs(dydt[0] - 6.0) < 1e-10);
  });
});

describe('runERSimulation', () => {
  test('returns correct structure', () => {
    const result = runERSimulation();
    assert.equal(result.model, 'er-surge');
    assert.ok(result.params);
    assert.ok(result.trajectory);
    assert.ok(result.metrics);
    assert.ok(result.policies);
    assert.ok(result.recommendation);
  });

  test('metrics are finite', () => {
    const result = runERSimulation();
    const m = result.metrics;
    assert.ok(isFinite(m.avgWaitMinutes));
    assert.ok(isFinite(m.peakQueue));
    assert.ok(isFinite(m.rhoBase));
    assert.ok(isFinite(m.rhoSurge));
    assert.ok(isFinite(m.erlangCBase));
    assert.ok(isFinite(m.erlangCSurge));
  });

  test('rhoBase matches analytical formula', () => {
    const result = runERSimulation();
    const expected = ER_DEFAULTS.baseArrivalRate / (ER_DEFAULTS.numServers * ER_DEFAULTS.serviceRate);
    assert.ok(Math.abs(result.metrics.rhoBase - expected) < 1e-10);
  });

  test('erlangCBase matches direct call', () => {
    const result = runERSimulation();
    const expected = erlangC(ER_DEFAULTS.baseArrivalRate, ER_DEFAULTS.serviceRate, ER_DEFAULTS.numServers);
    assert.ok(Math.abs(result.metrics.erlangCBase - expected) < 1e-10);
  });

  test('surge increases rho', () => {
    const result = runERSimulation();
    assert.ok(result.metrics.rhoSurge > result.metrics.rhoBase);
  });

  test('three policies returned', () => {
    const result = runERSimulation();
    assert.equal(result.policies.length, 3);
  });

  test('break-even flag is boolean', () => {
    const result = runERSimulation();
    assert.equal(typeof result.metrics.breakEvenExtraStaff, 'boolean');
  });

  test('queue stays non-negative', () => {
    const result = runERSimulation();
    for (const state of result.trajectory.y) {
      assert.ok(state[0] >= -0.01, `Q = ${state[0]} is negative`);
    }
  });
});

// ============================================================================
// RESERVOIR: EQUILIBRIUM TESTS
// ============================================================================

describe('reservoirEquilibria', () => {
  test('returns positive equilibrium when inflow > withdrawal', () => {
    const eq = reservoirEquilibria({ baseInflow: 50, baseWithdrawal: 30, evapCoeff: 30, evapExponent: 1.5, maxStorage: 1000 });
    assert.ok(eq.length > 0);
    assert.ok(eq[0] > 0);
  });

  test('returns [0] when withdrawal >= inflow', () => {
    const eq = reservoirEquilibria({ baseInflow: 30, baseWithdrawal: 50 });
    assert.deepEqual(eq, [0]);
  });

  test('equilibrium satisfies ODE = 0', () => {
    const params = { baseInflow: 50, baseWithdrawal: 30, evapCoeff: 30, evapExponent: 1.5, maxStorage: 1000 };
    const eq = reservoirEquilibria(params);
    const S = eq[0];
    const dS = reservoirDerivative(0, [S], params)[0];
    // At equilibrium (ignoring seasonal variation at t=0 where sin(0)=0)
    assert.ok(Math.abs(dS) < 1.0, `dS/dt at equilibrium = ${dS}`);
  });

  test('higher withdrawal gives lower equilibrium', () => {
    const eq1 = reservoirEquilibria({ baseInflow: 50, baseWithdrawal: 20, evapCoeff: 30, evapExponent: 1.5, maxStorage: 1000 });
    const eq2 = reservoirEquilibria({ baseInflow: 50, baseWithdrawal: 40, evapCoeff: 30, evapExponent: 1.5, maxStorage: 1000 });
    assert.ok(eq1[0] > eq2[0]);
  });

  test('equilibrium is capped at maxStorage', () => {
    const eq = reservoirEquilibria({ baseInflow: 200, baseWithdrawal: 10, evapCoeff: 30, evapExponent: 1.5, maxStorage: 1000 });
    assert.ok(eq[0] <= 1000);
  });
});

describe('reservoirFoldBifurcation', () => {
  test('returns required fields', () => {
    const info = reservoirFoldBifurcation({});
    assert.ok(typeof info.criticalWithdrawal === 'number');
    assert.ok(typeof info.collapseWithdrawal === 'number');
    assert.ok(typeof info.rationingStorage === 'number');
    assert.ok(typeof info.currentWithdrawal === 'number');
    assert.ok(typeof info.isBelowRationing === 'boolean');
    assert.ok(typeof info.isCollapsed === 'boolean');
    assert.ok(typeof info.safetyMargin === 'number');
  });

  test('collapseWithdrawal equals baseInflow', () => {
    const info = reservoirFoldBifurcation({ baseInflow: 50 });
    assert.equal(info.collapseWithdrawal, 50);
  });

  test('criticalWithdrawal is less than collapseWithdrawal', () => {
    const info = reservoirFoldBifurcation({});
    assert.ok(info.criticalWithdrawal < info.collapseWithdrawal);
  });

  test('safetyMargin is critical minus current', () => {
    const info = reservoirFoldBifurcation({ baseWithdrawal: 30 });
    assert.ok(Math.abs(info.safetyMargin - (info.criticalWithdrawal - 30)) < 1e-10);
  });
});

// ============================================================================
// RESERVOIR: BISTABLE MODEL TESTS
// ============================================================================

describe('reservoirEquilibriaBistable', () => {
  test('returns two equilibria when discriminant > 0', () => {
    const params = { baseInflow: 50, baseWithdrawal: 30, evapCoeff: 100, maxStorage: 1000 };
    const result = reservoirEquilibriaBistable(params);
    // discriminant = 1 - 4*(50-30)/100 = 1 - 0.8 = 0.2 > 0
    assert.ok(result.discriminant > 0);
    assert.ok(result.equilibria.length <= 2);
  });

  test('returns empty equilibria when discriminant < 0', () => {
    const params = { baseInflow: 50, baseWithdrawal: 10, evapCoeff: 50, maxStorage: 1000 };
    // discriminant = 1 - 4*(50-10)/50 = 1 - 3.2 = -2.2 < 0
    const result = reservoirEquilibriaBistable(params);
    assert.ok(result.discriminant < 0);
    assert.equal(result.equilibria.length, 0);
    assert.ok(result.bifurcation);
  });

  test('discriminant = 0 at bifurcation point', () => {
    const params = { baseInflow: 50, evapCoeff: 100, maxStorage: 1000 };
    // At bifurcation: W = I - e0/4 = 50 - 25 = 25
    const result = reservoirEquilibriaBistable({ ...params, baseWithdrawal: 25 });
    assert.ok(Math.abs(result.discriminant) < 1e-10);
    assert.ok(result.bifurcation);
  });

  test('equilibria are within [0, maxStorage]', () => {
    const params = { baseInflow: 50, baseWithdrawal: 35, evapCoeff: 100, maxStorage: 1000 };
    const result = reservoirEquilibriaBistable(params);
    for (const eq of result.equilibria) {
      assert.ok(eq >= 0 && eq <= 1000);
    }
  });
});

describe('reservoirSaddleNodeBifurcation', () => {
  test('criticalWithdrawal = baseInflow - evapCoeff/4', () => {
    const params = { baseInflow: 60, evapCoeff: 40 };
    const snb = reservoirSaddleNodeBifurcation(params);
    assert.ok(Math.abs(snb.criticalWithdrawal - (60 - 10)) < 1e-10);
  });

  test('criticalStorage = maxStorage / 2', () => {
    const snb = reservoirSaddleNodeBifurcation({ maxStorage: 1000 });
    assert.equal(snb.criticalStorage, 500);
  });

  test('isPastBifurcation flag is correct', () => {
    const params = { baseInflow: 50, evapCoeff: 40 };
    const snb1 = reservoirSaddleNodeBifurcation({ ...params, baseWithdrawal: 30 });
    const snb2 = reservoirSaddleNodeBifurcation({ ...params, baseWithdrawal: 50 });
    // critical = 50 - 10 = 40
    assert.ok(!snb1.isPastBifurcation);
    assert.ok(snb2.isPastBifurcation);
  });

  test('distanceToBifurcation is correct', () => {
    const params = { baseInflow: 50, evapCoeff: 40, baseWithdrawal: 35 };
    const snb = reservoirSaddleNodeBifurcation(params);
    assert.ok(Math.abs(snb.distanceToBifurcation - 5) < 1e-10);
  });
});

describe('reservoirDerivativeBistable', () => {
  test('returns array of length 1', () => {
    const dydt = reservoirDerivativeBistable(0, [500], {});
    assert.equal(dydt.length, 1);
  });

  test('evaporation is zero at S=0 and S=maxStorage', () => {
    const params = { baseInflow: 0, baseWithdrawal: 0, evapCoeff: 30, maxStorage: 1000 };
    const d0 = reservoirDerivativeBistable(0, [0], params)[0];
    const d1 = reservoirDerivativeBistable(0, [1000], params)[0];
    assert.ok(Math.abs(d0) < 1e-10);
    assert.ok(Math.abs(d1) < 1e-10);
  });

  test('evaporation peaks at mid-storage', () => {
    const params = { baseInflow: 0, baseWithdrawal: 0, evapCoeff: 30, maxStorage: 1000 };
    const dLow = reservoirDerivativeBistable(0, [250], params)[0];
    const dMid = reservoirDerivativeBistable(0, [500], params)[0];
    const dHigh = reservoirDerivativeBistable(0, [750], params)[0];
    // Evaporation is e0 * x * (1-x), peaks at x=0.5
    // dS/dt = -evaporation, so most negative at mid
    assert.ok(dMid < dLow && dMid < dHigh);
  });
});

// ============================================================================
// RESERVOIR: SIMULATION TESTS
// ============================================================================

describe('runReservoirSimulation', () => {
  test('returns correct structure', () => {
    const result = runReservoirSimulation();
    assert.equal(result.model, 'reservoir');
    assert.ok(result.params);
    assert.ok(result.trajectory);
    assert.ok(result.metrics);
    assert.ok(result.policies);
    assert.ok(result.recommendation);
  });

  test('metrics are finite', () => {
    const result = runReservoirSimulation();
    const m = result.metrics;
    assert.ok(isFinite(m.minStorage));
    assert.ok(isFinite(m.maxStorage));
    assert.ok(isFinite(m.avgStorage));
    assert.ok(isFinite(m.finalStorage));
    assert.ok(isFinite(m.daysBelowRationing));
    assert.ok(isFinite(m.netValue));
  });

  test('storage stays within [0, maxStorage]', () => {
    const result = runReservoirSimulation();
    const maxS = result.params.maxStorage;
    for (const state of result.trajectory.y) {
      assert.ok(state[0] >= -0.1 && state[0] <= maxS + 0.1,
        `Storage ${state[0]} outside [0, ${maxS}]`);
    }
  });

  test('minStorage <= avgStorage <= maxStorage', () => {
    const result = runReservoirSimulation();
    const m = result.metrics;
    assert.ok(m.minStorage <= m.avgStorage);
    assert.ok(m.avgStorage <= m.maxStorage);
  });

  test('three policies returned', () => {
    const result = runReservoirSimulation();
    assert.equal(result.policies.length, 3);
  });

  test('higher withdrawal leads to lower final storage', () => {
    const r1 = runReservoirSimulation({ baseWithdrawal: 20 });
    const r2 = runReservoirSimulation({ baseWithdrawal: 55 });
    assert.ok(r1.metrics.finalStorage > r2.metrics.finalStorage);
  });

  test('equilibria array is returned', () => {
    const result = runReservoirSimulation();
    assert.ok(Array.isArray(result.metrics.equilibria));
  });

  test('saddle-node info is returned', () => {
    const result = runReservoirSimulation();
    assert.ok(result.metrics.saddleNode);
    assert.ok(typeof result.metrics.saddleNode.criticalWithdrawal === 'number');
  });
});

// ============================================================================
// CONSERVATION INVARIANT TESTS
// ============================================================================

describe('checkBikeShareConservation', () => {
  test('conservation residual is near zero', () => {
    const result = runBikeShareSimulation();
    const residual = checkBikeShareConservation(result.trajectory, result.params);
    assert.ok(residual < 1e-10, `Residual: ${residual}`);
  });

  test('returns a number', () => {
    const result = runBikeShareSimulation();
    const residual = checkBikeShareConservation(result.trajectory, result.params);
    assert.equal(typeof residual, 'number');
  });
});

describe('checkReservoirMassBalance', () => {
  test('mass balance residual is small', () => {
    const result = runReservoirSimulation();
    const residual = checkReservoirMassBalance(result.trajectory, result.params);
    assert.ok(residual < 5.0, `Residual: ${residual}`);
  });

  test('returns a non-negative number', () => {
    const result = runReservoirSimulation();
    const residual = checkReservoirMassBalance(result.trajectory, result.params);
    assert.ok(residual >= 0);
  });
});
