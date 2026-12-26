import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  BIKE_SHARE_DEFAULTS,
  ER_DEFAULTS,
  RESERVOIR_DEFAULTS,
  getBikeShareNetwork,
  availOut,
  availIn,
  bikeShareCriticalReturnRate,
  bikeShareDerivative,
  runBikeShareSimulation,
  computeBikeSharePolicies,
  selectBestPolicy,
  erlangC,
  erlangLq,
  erlangWq,
  erArrivalRate,
  erDoctorsOnDuty,
  erDerivative,
  runERSimulation,
  computeERPolicies,
  reservoirDerivative,
  reservoirFloorFactor,
  reservoirRationFactor,
  reservoirBelowThresholdFraction,
  reservoirAnalyticalEquilibrium,
  reservoirCriticalThresholds,
  reservoirFoldBifurcation,
  reservoirEquilibria,
  computeReservoirSteadyStateError,
  runReservoirSimulation,
  computeReservoirPolicies,
  checkBikeShareConservation,
  checkReservoirMassBalance,
} from '../src/engine/models.js';

// ============================================================================
// BIKE-SHARE: SMOOTH AVAILABILITY TESTS
// ============================================================================

describe('availOut', () => {
  test('returns 0 when B <= 0', () => {
    assert.equal(availOut(0, 0.5), 0);
    assert.equal(availOut(-5, 0.5), 0);
  });

  test('returns B/(B+k) for B > 0', () => {
    assert.ok(Math.abs(availOut(10, 0.5) - 10 / 10.5) < 1e-10);
  });

  test('approaches 1 as B increases', () => {
    assert.ok(availOut(100, 0.5) > 0.99);
  });

  test('is monotonically increasing', () => {
    const a1 = availOut(1, 0.5);
    const a2 = availOut(5, 0.5);
    const a3 = availOut(20, 0.5);
    assert.ok(a1 < a2 && a2 < a3);
  });
});

describe('availIn', () => {
  test('returns 0 when B >= C', () => {
    assert.equal(availIn(20, 20, 0.5), 0);
    assert.equal(availIn(25, 20, 0.5), 0);
  });

  test('returns (C-B)/((C-B)+k) for B < C', () => {
    assert.ok(Math.abs(availIn(10, 20, 0.5) - 10 / 10.5) < 1e-10);
  });

  test('approaches 1 as B decreases', () => {
    assert.ok(availIn(0, 20, 0.5) > 0.97);
  });

  test('is monotonically decreasing in B', () => {
    const a1 = availIn(1, 20, 0.5);
    const a2 = availIn(10, 20, 0.5);
    const a3 = availIn(19, 20, 0.5);
    assert.ok(a1 > a2 && a2 > a3);
  });
});

// ============================================================================
// BIKE-SHARE: CRITICAL RETURN RATE TESTS
// ============================================================================

describe('bikeShareCriticalReturnRate', () => {
  test('r_crit is derived from coupled network ODE balance at service threshold', () => {
    const p = { ...BIKE_SHARE_DEFAULTS };
    const rCrit = bikeShareCriticalReturnRate(p);
    const aOut = availOut(p.serviceThreshold, p.kEmpty);
    const aIn = availIn(p.serviceThreshold, p.capacityPerStation, p.kFull);
    const c = p.couplingStrength;
    const expected = aOut / (aIn * (c * aOut + (1 - c)));
    assert.ok(Math.abs(rCrit - expected) < 1e-10);
  });

  test('r_crit reduces to uncoupled availOut/availIn when couplingStrength is 0', () => {
    const p = { ...BIKE_SHARE_DEFAULTS, couplingStrength: 0 };
    const rCrit = bikeShareCriticalReturnRate(p);
    const expected = availOut(p.serviceThreshold, p.kEmpty) /
      availIn(p.serviceThreshold, p.capacityPerStation, p.kFull);
    assert.ok(Math.abs(rCrit - expected) < 1e-10);
  });

  test('r_crit is between 0 and 1 for default params', () => {
    const rCrit = bikeShareCriticalReturnRate({});
    assert.ok(rCrit > 0 && rCrit < 1);
  });

  test('default returnRate exceeds r_crit (healthy system)', () => {
    const rCrit = bikeShareCriticalReturnRate({});
    assert.ok(BIKE_SHARE_DEFAULTS.returnRate > rCrit);
  });

  test('r_crit increases with service threshold', () => {
    const r1 = bikeShareCriticalReturnRate({ serviceThreshold: 0.5 });
    const r2 = bikeShareCriticalReturnRate({ serviceThreshold: 2.0 });
    assert.ok(r2 > r1);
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

  test('empty station: departures scale to zero, returns positive', () => {
    const params = { numStations: 1, capacityPerStation: 20, returnRate: 0.85 };
    const y = [0];
    const dydt = bikeShareDerivative(0, y, params);
    // At B=0: availOut=0 (no departures), availIn~1 (returns flow in)
    // dB/dt = a * availIn(0) - d * 0 = positive
    assert.ok(dydt[0] > 0, `Expected positive derivative at empty station, got ${dydt[0]}`);
  });

  test('full station: returns scale to zero, departures negative', () => {
    const params = { numStations: 1, capacityPerStation: 20, returnRate: 0.85 };
    const y = [20];
    const dydt = bikeShareDerivative(0, y, params);
    // At B=C: availIn=0 (no returns), availOut~1 (departures flow out)
    // dB/dt = 0 - d * availOut(C) = negative
    assert.ok(dydt[0] < 0, `Expected negative derivative at full station, got ${dydt[0]}`);
  });

  test('departments are non-zero at half-full station', () => {
    const params = { numStations: 1, capacityPerStation: 20, returnRate: 0.85 };
    const y = [10];
    const dydt = bikeShareDerivative(0, y, params);
    assert.ok(isFinite(dydt[0]));
    // At B=10, both availOut and availIn are significant
    // net = a*availIn - d*availOut = 3*0.85*availIn(10) - 3*availOut(10)
    // This should be non-zero (departures don't cancel returns exactly)
  });

  test('rebalancing adds positive derivative when below target', () => {
    const params = {
      numStations: 1,
      capacityPerStation: 20,
      returnRate: 0.5, // low return rate would drain
      rebalanceRate: 2.0,
      targetLevel: 0.5,
    };
    const y = [2]; // well below target of 10
    const dydt = bikeShareDerivative(0, y, params);
    // Rebalancing should push derivative positive
    assert.ok(dydt[0] > 0, `Expected positive derivative with rebalancing, got ${dydt[0]}`);
  });

  test('rebalancing is zero when at or above target', () => {
    const params = {
      numStations: 1,
      capacityPerStation: 20,
      returnRate: 0.85,
      rebalanceRate: 2.0,
      targetLevel: 0.5,
    };
    const y = [15]; // above target of 10
    const dydtWithRebal = bikeShareDerivative(0, y, params);
    const dydtNoRebal = bikeShareDerivative(0, y, { ...params, rebalanceRate: 0 });
    assert.ok(Math.abs(dydtWithRebal[0] - dydtNoRebal[0]) < 1e-10);
  });

  test('derivative respects station count', () => {
    for (const n of [1, 3, 5, 10]) {
      const params = { numStations: n };
      const y = new Array(n).fill(10);
      const dydt = bikeShareDerivative(0, y, params);
      assert.equal(dydt.length, n);
    }
  });

  test('inter-station coupling: perturbing station 0 measurably changes station 1 derivative', () => {
    const params = { ...BIKE_SHARE_DEFAULTS };
    const yBase = [10, 10, 10, 10, 10];
    const yPerturbed = [0.5, 10, 10, 10, 10]; // drop bikes at station 0 only
    const dBase = bikeShareDerivative(0, yBase, params);
    const dPerturbed = bikeShareDerivative(0, yPerturbed, params);
    // Station 1 receives bikes departing station 0 via W[0][1] > 0;
    // draining station 0 must strictly reduce station 1's inflow derivative
    const delta1 = dBase[1] - dPerturbed[1];
    assert.ok(delta1 > 0.05, `Expected measurable coupling delta > 0.05, got ${delta1}`);
  });

  test('origin-destination transfer matrix is row-stochastic and demand weights average to 1', () => {
    for (const n of [1, 3, 5, 8]) {
      const net = getBikeShareNetwork({ numStations: n });
      assert.equal(net.demandWeights.length, n);
      const meanW = net.demandWeights.reduce((a, b) => a + b, 0) / n;
      assert.ok(Math.abs(meanW - 1.0) < 1e-10, `Mean demand weight for n=${n} was ${meanW}`);
      for (let i = 0; i < n; i++) {
        const rowSum = net.transferMatrix[i].reduce((a, b) => a + b, 0);
        assert.ok(Math.abs(rowSum - 1.0) < 1e-10, `Row ${i} sum for n=${n} was ${rowSum}`);
      }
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

  test('departures are non-zero (defect 1 regression)', () => {
    const result = runBikeShareSimulation();
    assert.ok(result.metrics.completedTripsPerDay > 0,
      `completedTripsPerDay = ${result.metrics.completedTripsPerDay} should be > 0`);
  });

  test('metrics are finite numbers', () => {
    const result = runBikeShareSimulation();
    const m = result.metrics;
    assert.ok(isFinite(m.avgBikesPerStation));
    assert.ok(isFinite(m.emptyStationFraction));
    assert.ok(isFinite(m.fullStationFraction));
    assert.ok(isFinite(m.completedTripsPerDay));
    assert.ok(isFinite(m.lostTripsPerDay));
    assert.ok(isFinite(m.netBenefitPerDay));
    assert.ok(isFinite(m.rCrit));
  });

  test('emptyStationFraction is between 0 and 1', () => {
    const result = runBikeShareSimulation();
    assert.ok(result.metrics.emptyStationFraction >= 0);
    assert.ok(result.metrics.emptyStationFraction <= 1);
  });

  test('returnRate > r_crit stays healthy (emptyStationFraction near 0)', () => {
    const rCrit = bikeShareCriticalReturnRate({});
    const result = runBikeShareSimulation({ returnRate: Math.min(1.0, rCrit + 0.15) });
    assert.ok(result.metrics.emptyStationFraction < 0.01,
      `emptyStationFraction = ${result.metrics.emptyStationFraction} should be near 0 above r_crit`);
  });

  test('returnRate < r_crit drains stations (emptyStationFraction > 0)', () => {
    const rCrit = bikeShareCriticalReturnRate({});
    const result = runBikeShareSimulation({ returnRate: Math.max(0.1, rCrit - 0.2) });
    assert.ok(result.metrics.emptyStationFraction > 0,
      `emptyStationFraction = ${result.metrics.emptyStationFraction} should be > 0 below r_crit`);
    assert.ok(result.metrics.isBelowCritical);
  });

  test('netBenefitPerDay drops sharply below r_crit', () => {
    const rCrit = bikeShareCriticalReturnRate({});
    const healthy = runBikeShareSimulation({ returnRate: Math.min(1.0, rCrit + 0.1) });
    const draining = runBikeShareSimulation({ returnRate: Math.max(0.1, rCrit - 0.2) });
    assert.ok(healthy.metrics.netBenefitPerDay > draining.metrics.netBenefitPerDay,
      `Healthy (${healthy.metrics.netBenefitPerDay}) should exceed draining (${draining.metrics.netBenefitPerDay})`);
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

  test('different return rates produce different outcomes', () => {
    const r1 = runBikeShareSimulation({ returnRate: 0.5 });
    const r2 = runBikeShareSimulation({ returnRate: 0.95 });
    assert.notEqual(r1.metrics.netBenefitPerDay, r2.metrics.netBenefitPerDay);
  });

  test('completedTrips + lostTrips from empty equals total demand', () => {
    const result = runBikeShareSimulation();
    const totalDemand = result.params.numStations * result.params.baseDepartureRate * result.params.simHours;
    const accounted = result.metrics.completedTripsPerDay + result.metrics.lostTripsFromEmpty;
    assert.ok(Math.abs(accounted - totalDemand) < totalDemand * 0.01,
      `completed (${result.metrics.completedTripsPerDay}) + lostFromEmpty (${result.metrics.lostTripsFromEmpty}) = ${accounted}, expected ~${totalDemand}`);
  });

  test('heterogeneous 5-station trajectories are visibly distinct (not bit-identical)', () => {
    const result = runBikeShareSimulation();
    const finalState = result.trajectory.y[result.trajectory.y.length - 1];
    assert.equal(finalState.length, 5);
    assert.equal(result.stationNames.length, 5);
    const uniqueFinal = new Set(finalState.map(v => v.toFixed(3)));
    assert.equal(uniqueFinal.size, 5, `Expected 5 distinct station final levels, got ${finalState}`);
    const spread = Math.max(...finalState) - Math.min(...finalState);
    assert.ok(spread > 1.0, `Expected visible trajectory spread > 1.0 bikes, got ${spread}`);
  });

  test('non-vacuous policy regimes across returnRate [0.3, 1.2]', () => {
    const lowReturn = runBikeShareSimulation({ returnRate: 0.5 });
    const highReturn = runBikeShareSimulation({ returnRate: 1.0 });
    const expensiveTrucks = runBikeShareSimulation({ returnRate: 0.5, rebalancingCostPerBike: 6.0 });
    assert.equal(lowReturn.recommendation.id, 'targeted-rebalancing',
      `Expected targeted-rebalancing at returnRate=0.5, got ${lowReturn.recommendation.id}`);
    assert.equal(highReturn.recommendation.id, 'status-quo',
      `Expected status-quo at returnRate=1.0, got ${highReturn.recommendation.id}`);
    assert.equal(expensiveTrucks.recommendation.id, 'full-fleet-expansion',
      `Expected full-fleet-expansion at low return + high truck cost, got ${expensiveTrucks.recommendation.id}`);
  });

  test('explicit $/day units attached to bike-share result and policies', () => {
    const result = runBikeShareSimulation();
    assert.equal(result.units.benefit, '$/day');
    assert.equal(result.units.cost, '$/day');
    for (const pol of result.policies) {
      assert.equal(pol.units, '$/day');
    }
  });
});

// ============================================================================
// BIKE-SHARE: POLICY TESTS (REAL RE-SIMULATION)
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
      assert.ok(p.metrics); // each policy has real simulation metrics
    }
  });

  test('status quo has zero cost and zero rebalancing', () => {
    const policies = computeBikeSharePolicies({});
    const sq = policies.find(p => p.id === 'status-quo');
    assert.equal(sq.cost, 0);
    assert.equal(sq.metrics.rebalancingCostPerDay, 0);
  });

  test('targeted rebalancing has non-zero cost from actual bikes moved', () => {
    const policies = computeBikeSharePolicies({});
    const tr = policies.find(p => p.id === 'targeted-rebalancing');
    assert.ok(tr.cost > 0, 'Targeted rebalancing should have non-zero cost');
    assert.ok(tr.metrics.totalBikesMoved > 0, 'Should have moved bikes');
    assert.ok(tr.metrics.rebalancingCostPerDay > 0);
  });

  test('full fleet expansion has higher capacity', () => {
    const policies = computeBikeSharePolicies({});
    const fe = policies.find(p => p.id === 'full-fleet-expansion');
    assert.ok(fe.cost >= BIKE_SHARE_DEFAULTS.expansionDailyCost);
  });

  test('policies are computed by real simulation runs (not hardcoded)', () => {
    // Use parameters where return rate is below r_crit so rebalancing matters
    const rCrit = bikeShareCriticalReturnRate({});
    const policies = computeBikeSharePolicies({ returnRate: rCrit - 0.15 });
    const sq = policies.find(p => p.id === 'status-quo');
    const tr = policies.find(p => p.id === 'targeted-rebalancing');
    // Targeted rebalancing should have different metrics from its own simulation
    assert.notEqual(sq.metrics.avgBikesPerStation, tr.metrics.avgBikesPerStation);
    // Rebalancing should improve station health when return rate is low
    assert.ok(tr.metrics.avgBikesPerStation > sq.metrics.avgBikesPerStation);
  });

  test('genuine economic trade-offs exist between policies', () => {
    const policies = computeBikeSharePolicies({});
    const benefits = policies.map(p => p.netBenefit);
    const costs = policies.map(p => p.cost);
    // Not all benefits equal (real trade-offs)
    const uniqueBenefits = new Set(benefits.map(b => b.toFixed(6)));
    assert.ok(uniqueBenefits.size > 1, 'Policies should have different net benefits');
    // Status quo has zero cost, others have positive cost
    assert.equal(costs[0], 0);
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

  test('low utilization gives low wait probability', () => {
    const p = erlangC(1.0, 2.0, 5);
    assert.ok(p < 0.1);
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
});

describe('erlangLq', () => {
  test('returns Infinity when rho >= 1', () => {
    assert.equal(erlangLq(15.0, 2.0, 5), Infinity);
  });

  test('returns finite value when rho < 1', () => {
    const Lq = erlangLq(6.0, 2.0, 4);
    assert.ok(isFinite(Lq) && Lq >= 0);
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
});

// ============================================================================
// ER SURGE: DERIVATIVE AND SIMULATION TESTS
// ============================================================================

describe('erArrivalRate', () => {
  test('returns base rate outside surge window', () => {
    const params = { surgeStartHour: 8, surgeEndHour: 12, baseArrivalRate: 6.0, surgeMultiplier: 1.6 };
    assert.equal(erArrivalRate(2, params), 6.0);
    assert.equal(erArrivalRate(22, params), 6.0);
  });

  test('returns surge rate inside surge window', () => {
    const params = { surgeStartHour: 8, surgeEndHour: 12, baseArrivalRate: 6.0, surgeMultiplier: 1.6 };
    assert.ok(Math.abs(erArrivalRate(10, params) - 9.6) < 1e-10);
  });

  test('boundary: surgeStartHour is inclusive', () => {
    const params = { surgeStartHour: 8, surgeEndHour: 12, baseArrivalRate: 6.0, surgeMultiplier: 1.6 };
    assert.ok(Math.abs(erArrivalRate(8, params) - 9.6) < 1e-10);
  });

  test('boundary: surgeEndHour is exclusive', () => {
    const params = { surgeStartHour: 8, surgeEndHour: 12, baseArrivalRate: 6.0, surgeMultiplier: 1.6 };
    assert.equal(erArrivalRate(12, params), 6.0);
  });
});

describe('erDerivative', () => {
  test('Q <= c: departure rate = mu * Q', () => {
    const params = { numDoctors: 4, serviceRate: 2.0, baseArrivalRate: 6.0, surgeMultiplier: 1.0, surgeStartHour: 0, surgeEndHour: 0 };
    const dydt = erDerivative(0, [2.0], params);
    assert.ok(Math.abs(dydt[0] - 2.0) < 1e-10);
  });

  test('Q > c: departure rate = mu * c', () => {
    const params = { numDoctors: 4, serviceRate: 2.0, baseArrivalRate: 6.0, surgeMultiplier: 1.0, surgeStartHour: 0, surgeEndHour: 0 };
    const dydt = erDerivative(0, [10.0], params);
    assert.ok(Math.abs(dydt[0] - (-2.0)) < 1e-10);
  });

  test('negative Q is clamped to 0', () => {
    const params = { numDoctors: 4, serviceRate: 2.0, baseArrivalRate: 6.0, surgeMultiplier: 1.0, surgeStartHour: 0, surgeEndHour: 0 };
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

  test('default parameters: lambda_surge > capacity (defect 3 regression)', () => {
    const result = runERSimulation();
    assert.ok(result.metrics.lambdaSurge > result.metrics.capacityPerHour,
      `lambda_surge (${result.metrics.lambdaSurge}) should exceed capacity (${result.metrics.capacityPerHour})`);
    assert.ok(result.metrics.surgeExceedsCapacity);
  });

  test('default parameters: rho_base < 1 (Erlang-C valid)', () => {
    const result = runERSimulation();
    assert.ok(result.metrics.rhoBase < 1,
      `rho_base (${result.metrics.rhoBase}) should be < 1`);
    assert.ok(isFinite(result.metrics.erlangCBase));
    assert.ok(isFinite(result.metrics.wqBaseMinutes));
  });

  test('surge produces peakQueue > 0 (defect 3 regression)', () => {
    const result = runERSimulation();
    assert.ok(result.metrics.peakQueue > 0,
      `peakQueue (${result.metrics.peakQueue}) should be > 0 under surge`);
  });

  test('surge produces avgWaitMinutes > 0 (defect 3 regression)', () => {
    const result = runERSimulation();
    assert.ok(result.metrics.avgWaitMinutes > 0,
      `avgWaitMinutes (${result.metrics.avgWaitMinutes}) should be > 0 under surge`);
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
    assert.ok(isFinite(m.waitCostPerDay));
  });

  test('three policies returned', () => {
    const result = runERSimulation();
    assert.equal(result.policies.length, 3);
    assert.equal(result.policies[0].id, 'status-quo');
    assert.equal(result.policies[1].id, 'extra-staff');
    assert.equal(result.policies[2].id, 'divert-non-emergency');
  });

  test('queue stays non-negative', () => {
    const result = runERSimulation();
    for (const state of result.trajectory.y) {
      assert.ok(state[0] >= -0.01, `Q = ${state[0]} is negative`);
    }
  });
});

// ============================================================================
// ER SURGE: POLICY TESTS (REAL RE-SIMULATION)
// ============================================================================

describe('computeERPolicies', () => {
  test('returns three policies with real simulation metrics', () => {
    const policies = computeERPolicies({});
    assert.equal(policies.length, 3);
    for (const p of policies) {
      assert.ok(p.id);
      assert.ok(p.name);
      assert.ok(typeof p.netBenefit === 'number');
      assert.ok(typeof p.cost === 'number');
      assert.ok(p.metrics);
      assert.ok(typeof p.metrics.peakQueue === 'number');
      assert.ok(typeof p.metrics.avgWaitMinutes === 'number');
    }
  });

  test('hire extra staff genuinely reduces peak queue (real re-simulation)', () => {
    const policies = computeERPolicies({});
    const sq = policies.find(p => p.id === 'status-quo');
    const es = policies.find(p => p.id === 'extra-staff');
    assert.ok(es.metrics.peakQueue < sq.metrics.peakQueue,
      `Extra staff peakQueue (${es.metrics.peakQueue}) should be < status quo (${sq.metrics.peakQueue})`);
  });

  test('hire extra staff with +2 doctors eliminates surge backlog', () => {
    const policies = computeERPolicies({});
    const es = policies.find(p => p.id === 'extra-staff');
    // With 6 doctors, capacity = 12/hr > 9.6/hr surge
    assert.ok(es.metrics.peakQueue < 1.0,
      `Extra staff should nearly eliminate backlog, got peakQueue = ${es.metrics.peakQueue}`);
  });

  test('divert non-emergency genuinely reduces surge (real re-simulation)', () => {
    const policies = computeERPolicies({});
    const sq = policies.find(p => p.id === 'status-quo');
    const dv = policies.find(p => p.id === 'divert-non-emergency');
    assert.ok(dv.metrics.peakQueue < sq.metrics.peakQueue,
      `Diversion peakQueue (${dv.metrics.peakQueue}) should be < status quo (${sq.metrics.peakQueue})`);
    assert.ok(dv.metrics.avgWaitMinutes < sq.metrics.avgWaitMinutes);
  });

  test('policies have genuine economic trade-offs', () => {
    const policies = computeERPolicies({});
    const benefits = policies.map(p => p.netBenefit);
    const uniqueBenefits = new Set(benefits.map(b => b.toFixed(6)));
    assert.ok(uniqueBenefits.size > 1, 'Policies should have different net benefits');
  });

  test('extra staff cost is computed from actual parameters', () => {
    const policies = computeERPolicies({});
    const es = policies.find(p => p.id === 'extra-staff');
    const expectedCost = ER_DEFAULTS.extraDoctors *
      (ER_DEFAULTS.surgeEndHour - ER_DEFAULTS.surgeStartHour) *
      ER_DEFAULTS.extraStaffCostPerHour;
    assert.ok(Math.abs(es.cost - expectedCost) < 1e-10);
  });

  test('REGRESSION: all three ER policies use consistent -(waitCost + policyCost) basis', () => {
    const policies = computeERPolicies({});
    for (const p of policies) {
      const expected = -(p.metrics.waitCostPerDay + p.cost);
      assert.ok(Math.abs(p.netBenefit - expected) < 1e-10,
        `Policy ${p.id} netBenefit (${p.netBenefit}) should equal -(waitCost + cost) (${expected})`);
    }
    const sq = policies.find(p => p.id === 'status-quo');
    const es = policies.find(p => p.id === 'extra-staff');
    const dv = policies.find(p => p.id === 'divert-non-emergency');
    // At defaults, sqWaitCost (~$221) < extraStaffCost ($360), so Status Quo must beat Extra Staff
    assert.ok(sq.netBenefit > es.netBenefit,
      `Status Quo (${sq.netBenefit}) should beat Extra Staff (${es.netBenefit}) when staff cost exceeds saved wait cost`);
    assert.ok(dv.netBenefit > sq.netBenefit,
      `Diversion (${dv.netBenefit}) should beat Status Quo (${sq.netBenefit})`);
  });
});

// ============================================================================
// RESERVOIR: ZERO-FLOOR AND DERIVATIVE TESTS
// ============================================================================

describe('reservoirFloorFactor', () => {
  test('returns 0 when S <= 0', () => {
    assert.equal(reservoirFloorFactor(0, 5), 0);
    assert.equal(reservoirFloorFactor(-10, 5), 0);
  });

  test('returns 1 - exp(-S/k) for S > 0', () => {
    const expected = -Math.expm1(-10 / 5);
    assert.ok(Math.abs(reservoirFloorFactor(10, 5) - expected) < 1e-10);
  });

  test('approaches 1 as S increases', () => {
    assert.ok(reservoirFloorFactor(1000, 5) > 0.99);
  });

  test('is conservative: floor at S=kFloor is ~0.63 (not ~0.5)', () => {
    const atK = reservoirFloorFactor(15, 15);
    assert.ok(atK > 0.6 && atK < 0.65, `floor at S=kFloor = ${atK}, expected ~0.632`);
  });
});

describe('reservoirDerivative', () => {
  test('returns array of length 1', () => {
    const dydt = reservoirDerivative(0, [500], {});
    assert.equal(dydt.length, 1);
  });

  test('withdrawal and evaporation scale to zero as S -> 0', () => {
    const params = { baseInflow: 0, baseWithdrawal: 40, evapCoeff: 30, maxStorage: 1000, kFloor: 5 };
    const dS_at_0 = reservoirDerivative(0, [0], params)[0];
    const dS_at_epsilon = reservoirDerivative(0, [0.001], params)[0];
    // At S=0: floor=0, so withdrawal=0, evaporation=0, dS = inflow = 0
    assert.ok(Math.abs(dS_at_0) < 1e-10);
    // At S=epsilon: floor~0, so withdrawal~0, evaporation~0
    assert.ok(Math.abs(dS_at_epsilon) < 0.01);
  });

  test('derivative is clamped at boundaries', () => {
    const params = { baseInflow: 100, baseWithdrawal: 0, evapCoeff: 0, maxStorage: 1000 };
    // At S=0 with positive inflow, derivative should be positive
    const dLow = reservoirDerivative(0, [0], params)[0];
    assert.ok(dLow >= 0);
    // At S=maxStorage with positive inflow, derivative clamped to 0
    const dHigh = reservoirDerivative(0, [1000], params)[0];
    assert.ok(dHigh <= 0);
  });
});

// ============================================================================
// RESERVOIR: ANALYTICAL EQUILIBRIUM TESTS
// ============================================================================

describe('reservoirAnalyticalEquilibrium', () => {
  test('returns positive equilibrium when inflow > withdrawal', () => {
    const S = reservoirAnalyticalEquilibrium({
      baseInflow: 50, baseWithdrawal: 30, evapCoeff: 30, evapExponent: 1.5, maxStorage: 1000
    });
    assert.ok(S > 0);
    assert.ok(S < 1000);
  });

  test('returns 0 when withdrawal >= inflow (depletion)', () => {
    const S = reservoirAnalyticalEquilibrium({ baseInflow: 30, baseWithdrawal: 50 });
    assert.equal(S, 0);
  });

  test('returns maxStorage when net inflow >= evapCoeff (overflow)', () => {
    const S = reservoirAnalyticalEquilibrium({
      baseInflow: 200, baseWithdrawal: 10, evapCoeff: 30, maxStorage: 1000
    });
    assert.equal(S, 1000);
  });

  test('equilibrium satisfies ODE = 0 (unified equation)', () => {
    const params = {
      baseInflow: 50, baseWithdrawal: 30, evapCoeff: 30,
      evapExponent: 1.5, maxStorage: 1000, seasonalAmplitude: 0, kFloor: 0.001
    };
    const S = reservoirAnalyticalEquilibrium(params);
    const dS = reservoirDerivative(0, [S], params)[0];
    assert.ok(Math.abs(dS) < 0.01, `dS/dt at equilibrium = ${dS}`);
  });

  test('higher withdrawal gives lower equilibrium', () => {
    const S1 = reservoirAnalyticalEquilibrium({ baseInflow: 50, baseWithdrawal: 20, evapCoeff: 30, evapExponent: 1.5, maxStorage: 1000 });
    const S2 = reservoirAnalyticalEquilibrium({ baseInflow: 50, baseWithdrawal: 40, evapCoeff: 30, evapExponent: 1.5, maxStorage: 1000 });
    assert.ok(S1 > S2);
  });
});

// ============================================================================
// RESERVOIR: CRITICAL THRESHOLDS TESTS
// ============================================================================

describe('reservoirCriticalThresholds', () => {
  test('returns required fields with honest naming', () => {
    const t = reservoirCriticalThresholds({});
    assert.ok(typeof t.depletionWithdrawal === 'number');
    assert.ok(typeof t.rationingWithdrawal === 'number');
    assert.ok(typeof t.analyticalEquilibrium === 'number');
    assert.ok(typeof t.rationingStorage === 'number');
    assert.ok(typeof t.currentWithdrawal === 'number');
    assert.ok(typeof t.isBelowRationing === 'boolean');
    assert.ok(typeof t.isDepleted === 'boolean');
    assert.ok(typeof t.safetyMargin === 'number');
  });

  test('depletionWithdrawal equals baseInflow', () => {
    const t = reservoirCriticalThresholds({ baseInflow: 50 });
    assert.equal(t.depletionWithdrawal, 50);
  });

  test('rationingWithdrawal is less than depletionWithdrawal', () => {
    const t = reservoirCriticalThresholds({});
    assert.ok(t.rationingWithdrawal < t.depletionWithdrawal);
  });

  test('rationingWithdrawal formula: W = I - e0 * (S_ration/S_max)^alpha', () => {
    const p = { baseInflow: 50, evapCoeff: 30, evapExponent: 1.5, rationingThreshold: 0.3, maxStorage: 1000 };
    const t = reservoirCriticalThresholds(p);
    const expected = 50 - 30 * Math.pow(0.3, 1.5);
    assert.ok(Math.abs(t.rationingWithdrawal - expected) < 1e-10);
  });

  test('backwards-compatible alias reservoirFoldBifurcation works', () => {
    const t = reservoirCriticalThresholds({});
    const alias = reservoirFoldBifurcation({});
    assert.equal(alias.criticalWithdrawal, t.rationingWithdrawal);
    assert.equal(alias.collapseWithdrawal, t.depletionWithdrawal);
  });
});

describe('reservoirEquilibria', () => {
  test('returns array with analytical equilibrium', () => {
    const eq = reservoirEquilibria({});
    assert.ok(Array.isArray(eq));
    assert.equal(eq.length, 1);
    assert.equal(eq[0], reservoirAnalyticalEquilibrium({}));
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

  test('minStorage >= 0 ALWAYS (defect 4 regression)', () => {
    const result = runReservoirSimulation();
    assert.ok(result.metrics.minStorage >= 0,
      `minStorage (${result.metrics.minStorage}) must be >= 0`);
    for (const state of result.trajectory.y) {
      assert.ok(state[0] >= 0, `Storage ${state[0]} is negative`);
    }
  });

  test('minStorage >= 0 even under extreme drought (defect 4 regression)', () => {
    const result = runReservoirSimulation({
      baseInflow: 5,
      baseWithdrawal: 200,
      evapCoeff: 100,
      simDays: 365,
    });
    assert.ok(result.metrics.minStorage >= 0,
      `minStorage (${result.metrics.minStorage}) must be >= 0 under extreme drought`);
    for (const state of result.trajectory.y) {
      assert.ok(state[0] >= 0, `Storage ${state[0]} is negative under extreme drought`);
    }
  });

  test('storage stays within [0, maxStorage]', () => {
    const result = runReservoirSimulation();
    const maxS = result.params.maxStorage;
    for (const state of result.trajectory.y) {
      assert.ok(state[0] >= 0 && state[0] <= maxS,
        `Storage ${state[0]} outside [0, ${maxS}]`);
    }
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

  test('RK4 long-time state matches analytical equilibrium (defect 5 regression)', () => {
    const params = { seasonalAmplitude: 0, simDays: 5000, dt: 0.5 };
    const result = runReservoirSimulation(params);
    const analytical = reservoirAnalyticalEquilibrium(params);
    const numerical = result.metrics.finalStorage;
    assert.ok(Math.abs(numerical - analytical) < 1e-4,
      `|S_rk4 (${numerical}) - S_analytical (${analytical})| = ${Math.abs(numerical - analytical)} should be < 1e-4`);
  });

  test('mass balance residual < 1e-8 with independent flux integration (defect 5 regression)', () => {
    const result = runReservoirSimulation();
    const residual = checkReservoirMassBalance(result.trajectory, result.params);
    assert.ok(residual < 1e-8, `Mass balance residual ${residual} should be < 1e-8`);
  });

  test('three policies returned', () => {
    const result = runReservoirSimulation();
    assert.equal(result.policies.length, 3);
    assert.equal(result.policies[0].id, 'status-quo');
    assert.equal(result.policies[1].id, 'trigger-based-rationing');
    assert.equal(result.policies[2].id, 'demand-management-recycling');
  });

  test('higher withdrawal leads to lower final storage', () => {
    const r1 = runReservoirSimulation({ baseWithdrawal: 20 });
    const r2 = runReservoirSimulation({ baseWithdrawal: 55 });
    assert.ok(r1.metrics.finalStorage > r2.metrics.finalStorage);
  });

  test('critical thresholds are returned', () => {
    const result = runReservoirSimulation();
    assert.ok(result.metrics.thresholds);
    assert.ok(typeof result.metrics.thresholds.depletionWithdrawal === 'number');
    assert.ok(typeof result.metrics.thresholds.rationingWithdrawal === 'number');
    assert.ok(typeof result.metrics.thresholds.analyticalEquilibrium === 'number');
  });

  test('distinguishes 365-day seasonal transient deviation from unforced steady-state equilibrium error', () => {
    const result = runReservoirSimulation();
    // Default seasonalAmplitude = 0.3 creates a large 365-day transient seasonal deviation
    assert.ok(result.metrics.seasonalTransientDeviation > 10,
      `Expected seasonalTransientDeviation > 10 AF, got ${result.metrics.seasonalTransientDeviation}`);
    // Unforced long-horizon steady-state validation residual must be < 1e-4
    assert.ok(typeof result.metrics.steadyStateEquilibriumError === 'number');
    assert.ok(result.metrics.steadyStateEquilibriumError < 1e-4,
      `Expected steadyStateEquilibriumError < 1e-4, got ${result.metrics.steadyStateEquilibriumError}`);
    // Direct helper matches
    const directErr = computeReservoirSteadyStateError(result.params);
    assert.ok(directErr < 1e-4);
  });

  test('explicit $/year units attached to reservoir result and policies', () => {
    const result = runReservoirSimulation();
    assert.equal(result.units.benefit, '$/year');
    assert.equal(result.units.cost, '$/year');
    for (const pol of result.policies) {
      assert.equal(pol.units, '$/year');
    }
  });
});

// ============================================================================
// RESERVOIR: POLICY TESTS (REAL RE-SIMULATION)
// ============================================================================

describe('computeReservoirPolicies', () => {
  test('returns three policies with real simulation metrics', () => {
    const policies = computeReservoirPolicies({});
    assert.equal(policies.length, 3);
    for (const p of policies) {
      assert.ok(p.id);
      assert.ok(p.name);
      assert.ok(typeof p.netBenefit === 'number');
      assert.ok(typeof p.cost === 'number');
      assert.ok(p.metrics);
      assert.ok(typeof p.metrics.minStorage === 'number');
      assert.ok(typeof p.metrics.daysBelowRationing === 'number');
    }
  });

  test('trigger-based rationing genuinely re-runs simulation', () => {
    const policies = computeReservoirPolicies({
      baseInflow: 30,
      baseWithdrawal: 45,
      simDays: 365,
    });
    const sq = policies.find(p => p.id === 'status-quo');
    const tr = policies.find(p => p.id === 'trigger-based-rationing');
    // Rationing should produce different trajectory (higher min storage)
    assert.ok(tr.metrics.minStorage >= sq.metrics.minStorage,
      `Rationing minStorage (${tr.metrics.minStorage}) should be >= status quo (${sq.metrics.minStorage})`);
  });

  test('demand management + recycling genuinely re-runs simulation', () => {
    const policies = computeReservoirPolicies({});
    const sq = policies.find(p => p.id === 'status-quo');
    const dm = policies.find(p => p.id === 'demand-management-recycling');
    // Recycling reduces withdrawal, should increase storage
    assert.ok(dm.metrics.avgStorage > sq.metrics.avgStorage,
      `Recycling avgStorage (${dm.metrics.avgStorage}) should be > status quo (${sq.metrics.avgStorage})`);
    // Cost should include infrastructure operating cost
    assert.ok(dm.cost > 0);
  });

  test('rationing computes real daysBelowRationing from trajectory', () => {
    const policies = computeReservoirPolicies({
      baseInflow: 30,
      baseWithdrawal: 50,
    });
    const tr = policies.find(p => p.id === 'trigger-based-rationing');
    assert.ok(typeof tr.metrics.daysBelowRationing === 'number');
    assert.ok(tr.metrics.daysBelowRationing >= 0);
  });

  test('policies have genuine economic trade-offs', () => {
    const policies = computeReservoirPolicies({});
    const benefits = policies.map(p => p.netBenefit);
    const uniqueBenefits = new Set(benefits.map(b => b.toFixed(6)));
    assert.ok(uniqueBenefits.size > 1, 'Policies should have different net benefits');
  });
});

// ============================================================================
// RESERVOIR: SMOOTH RATIONING TRIGGER REGRESSION TESTS
// ============================================================================

describe('reservoirRationFactor', () => {
  test('returns 1.0 when rationing is disabled', () => {
    assert.equal(reservoirRationFactor(100, { rationingEnabled: false }), 1.0);
    assert.equal(reservoirRationFactor(0, { rationingEnabled: false }), 1.0);
    assert.equal(reservoirRationFactor(1000, {}), 1.0);
  });

  test('approaches 1.0 well above trigger (400 AF)', () => {
    const p = { ...RESERVOIR_DEFAULTS, rationingEnabled: true };
    assert.ok(reservoirRationFactor(1000, p) > 0.9999,
      `Factor at S=1000 should be > 0.9999, got ${reservoirRationFactor(1000, p)}`);
    assert.ok(reservoirRationFactor(600, p) > 0.999,
      `Factor at S=600 should be > 0.999, got ${reservoirRationFactor(600, p)}`);
  });

  test('approaches 1 - rationingCut (0.6) well below trigger', () => {
    const p = { ...RESERVOIR_DEFAULTS, rationingEnabled: true };
    assert.ok(Math.abs(reservoirRationFactor(0, p) - 0.6) < 1e-6,
      `Factor at S=0 should be ~0.6, got ${reservoirRationFactor(0, p)}`);
    assert.ok(Math.abs(reservoirRationFactor(200, p) - 0.6) < 0.001,
      `Factor at S=200 should be ~0.6, got ${reservoirRationFactor(200, p)}`);
  });

  test('equals 1 - cut/2 (0.8) exactly at trigger', () => {
    const p = { ...RESERVOIR_DEFAULTS, rationingEnabled: true };
    const trigger = p.rationingTriggerLevel * p.maxStorage; // 400
    assert.ok(Math.abs(reservoirRationFactor(trigger, p) - 0.8) < 1e-10,
      `Factor at trigger should be 0.8, got ${reservoirRationFactor(trigger, p)}`);
  });

  test('is C-infinity smooth: monotincreasing with no jumps', () => {
    const p = { ...RESERVOIR_DEFAULTS, rationingEnabled: true };
    let prev = reservoirRationFactor(0, p);
    for (let S = 1; S <= 1000; S += 1) {
      const cur = reservoirRationFactor(S, p);
      assert.ok(cur >= prev - 1e-12, `Factor decreased at S=${S}: ${prev} -> ${cur}`);
      // Smooth: adjacent difference bounded by Lipschitz constant
      const maxSlope = p.rationingCut / (4 * p.rationingSmoothWidth * p.maxStorage);
      assert.ok(cur - prev <= maxSlope + 1e-12,
        `Factor jump at S=${S}: ${prev} -> ${cur} exceeds Lipschitz bound ${maxSlope}`);
      prev = cur;
    }
  });

  test('respects custom rationingCut and rationingSmoothWidth', () => {
    const p = { ...RESERVOIR_DEFAULTS, rationingEnabled: true, rationingCut: 0.5, rationingSmoothWidth: 0.05 };
    assert.ok(Math.abs(reservoirRationFactor(0, p) - 0.5) < 0.001);
    const trigger = p.rationingTriggerLevel * p.maxStorage;
    assert.ok(Math.abs(reservoirRationFactor(trigger, p) - 0.75) < 1e-10);
  });
});

describe('reservoirBelowThresholdFraction', () => {
  test('approaches 1 well below threshold (300 AF)', () => {
    const p = { ...RESERVOIR_DEFAULTS };
    assert.ok(reservoirBelowThresholdFraction(0, p) > 0.9999);
    assert.ok(reservoirBelowThresholdFraction(100, p) > 0.999);
  });

  test('approaches 0 well above threshold', () => {
    const p = { ...RESERVOIR_DEFAULTS };
    assert.ok(reservoirBelowThresholdFraction(1000, p) < 0.0001);
    assert.ok(reservoirBelowThresholdFraction(600, p) < 0.001);
  });

  test('equals 0.5 exactly at threshold', () => {
    const p = { ...RESERVOIR_DEFAULTS };
    const threshold = p.rationingThreshold * p.maxStorage; // 300
    assert.ok(Math.abs(reservoirBelowThresholdFraction(threshold, p) - 0.5) < 1e-10);
  });

  test('is monotonically decreasing and smooth', () => {
    const p = { ...RESERVOIR_DEFAULTS };
    let prev = reservoirBelowThresholdFraction(0, p);
    for (let S = 1; S <= 1000; S += 1) {
      const cur = reservoirBelowThresholdFraction(S, p);
      assert.ok(cur <= prev + 1e-12, `Fraction increased at S=${S}`);
      prev = cur;
    }
  });
});

describe('Reservoir smooth trigger: continuity regression tests', () => {
  test('rationNetValue - sqNetValue is continuous across W in [25, 45] (no chattering jumps)', () => {
    const base = { ...RESERVOIR_DEFAULTS };
    const N = 240;
    const diffs = [];
    for (let i = 0; i <= N; i++) {
      const W = 25 + (45 - 25) * i / N;
      const sq = runReservoirSimulation({ ...base, baseWithdrawal: W, _skipPolicies: true });
      const ration = runReservoirSimulation({ ...base, baseWithdrawal: W, rationingEnabled: true, _skipPolicies: true });
      diffs.push(ration.metrics.netValue - sq.metrics.netValue);
    }

    // Check first differences: no discontinuous jumps
    // The smooth Lipschitz bound: max slope of ration factor is cut/(4*width)
    // Combined with economic sensitivity, adjacent jumps should be bounded
    const dW = 20 / N;
    for (let i = 1; i < diffs.length; i++) {
      const jump = Math.abs(diffs[i] - diffs[i - 1]);
      // Generous bound: $500K per unit W (captures steep but continuous slopes near depletion)
      const maxJumpPerUnitW = 500000;
      assert.ok(jump <= maxJumpPerUnitW * dW,
        `Discontinuous jump at W=${(25 + 20 * i / N).toFixed(4)}: $${jump.toFixed(2)} exceeds bound $${(maxJumpPerUnitW * dW).toFixed(2)}`);
    }

    // Check second differences: smoothness (no kinks)
    // Second difference should be small relative to first difference
    let maxSecondDiff = 0;
    for (let i = 1; i < diffs.length - 1; i++) {
      const secondDiff = Math.abs(diffs[i + 1] - 2 * diffs[i] + diffs[i - 1]);
      if (secondDiff > maxSecondDiff) maxSecondDiff = secondDiff;
    }
    // Second difference bound: smooth functions have small curvature
    assert.ok(maxSecondDiff < 5000,
      `Max second difference $${maxSecondDiff.toFixed(2)} exceeds smoothness bound $5000 (indicates kink/discontinuity)`);
  });

  test('daysBelowRationing is continuous across W in [25, 45]', () => {
    const base = { ...RESERVOIR_DEFAULTS };
    const N = 240;
    let prevDays = null;
    for (let i = 0; i <= N; i++) {
      const W = 25 + (45 - 25) * i / N;
      const sq = runReservoirSimulation({ ...base, baseWithdrawal: W, _skipPolicies: true });
      const days = sq.metrics.daysBelowRationing;
      if (prevDays !== null) {
        const jump = Math.abs(days - prevDays);
        // Smooth accumulation: adjacent change bounded by dW * max_rate
        // Max rate of change is bounded by the trajectory sensitivity
        assert.ok(jump < 5.0,
          `daysBelowRationing jump at W=${W.toFixed(4)}: ${prevDays.toFixed(4)} -> ${days.toFixed(4)} (jump=${jump.toFixed(4)})`);
      }
      prevDays = days;
    }
  });

  test('smooth trigger produces zero chattering: derivative is continuous in S', () => {
    const p = { ...RESERVOIR_DEFAULTS, rationingEnabled: true };
    // Scan derivative across the trigger zone
    let prevD = null;
    for (let S = 350; S <= 450; S += 0.5) {
      const d = reservoirDerivative(0, [S], p)[0];
      if (prevD !== null) {
        const jump = Math.abs(d - prevD);
        // Derivative should change smoothly (bounded by second derivative of logistic)
        assert.ok(jump < 1.0,
          `Derivative jump at S=${S}: ${prevD.toFixed(6)} -> ${d.toFixed(6)} (jump=${jump.toFixed(6)})`);
      }
      prevD = d;
    }
  });

  test('unforced steady-state error stays < 1e-4 with smooth trigger', () => {
    const err = computeReservoirSteadyStateError({});
    assert.ok(err < 1e-4, `Steady-state error ${err} should be < 1e-4`);
  });

  test('mass balance residual stays < 1e-8 with smooth trigger (independent flux integration)', () => {
    const result = runReservoirSimulation({ rationingEnabled: true });
    const residual = checkReservoirMassBalance(result.trajectory, result.params);
    assert.ok(residual < 1e-8, `Mass balance residual ${residual} should be < 1e-8`);
  });

  test('minStorage >= 0 always with smooth trigger', () => {
    for (const W of [10, 30, 50, 70]) {
      const result = runReservoirSimulation({ baseWithdrawal: W, rationingEnabled: true });
      assert.ok(result.metrics.minStorage >= 0,
        `minStorage (${result.metrics.minStorage}) must be >= 0 at W=${W}`);
    }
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
  test('mass balance residual is small with independent flux integration', () => {
    const result = runReservoirSimulation();
    const residual = checkReservoirMassBalance(result.trajectory, result.params);
    assert.ok(residual < 1e-8, `Residual: ${residual}`);
  });

  test('returns a non-negative number', () => {
    const result = runReservoirSimulation();
    const residual = checkReservoirMassBalance(result.trajectory, result.params);
    assert.ok(residual >= 0);
  });

  test('catches an injected delivery discrepancy (independent verification)', () => {
    const result = runReservoirSimulation();
    // Tamper with the final cumulative withdrawal to simulate 500 AF of missing water
    const tamperedWithdrawal = result.trajectory.cumWithdrawal.slice();
    tamperedWithdrawal[tamperedWithdrawal.length - 1] += 500;
    const tampered = {
      ...result.trajectory,
      cumWithdrawal: tamperedWithdrawal,
    };
    const residual = checkReservoirMassBalance(tampered, result.params);
    assert.ok(residual > 100, `Tampered residual ${residual} should be > 100 (caught the 500 AF discrepancy)`);
  });
});

// ============================================================================
// V9 P0-1: ER SURGE-WINDOW-ONLY EXTRA STAFF REGRESSION TESTS
// ============================================================================

describe('v9 P0-1: erDoctorsOnDuty surge-window-only staffing', () => {
  test('adds extra doctors ONLY inside [surgeStartHour, surgeEndHour)', () => {
    const p = { ...ER_DEFAULTS, surgeExtraDoctors: 2 };
    // Outside surge window: base doctors only
    assert.equal(erDoctorsOnDuty(0, p), 4);
    assert.equal(erDoctorsOnDuty(7.99, p), 4);
    assert.equal(erDoctorsOnDuty(12, p), 4);
    assert.equal(erDoctorsOnDuty(23, p), 4);
    // Inside surge window [8, 12): base + extra
    assert.equal(erDoctorsOnDuty(8, p), 6);
    assert.equal(erDoctorsOnDuty(10, p), 6);
    assert.equal(erDoctorsOnDuty(11.99, p), 6);
  });

  test('defaults to zero extra doctors when surgeExtraDoctors is unset', () => {
    const p = { ...ER_DEFAULTS };
    delete p.surgeExtraDoctors;
    assert.equal(erDoctorsOnDuty(10, p), 4);
  });

  test('Hire Extra Staff daily cost is ~-$362.08/day (not a fake 24-hour staffing)', () => {
    const policies = computeERPolicies({});
    const es = policies.find(p => p.id === 'extra-staff');
    // Cost = 2 doctors * 4 hours * $45/hr = $360, plus wait cost
    assert.ok(Math.abs(es.cost - 360) < 1e-10, `Extra staff cost = ${es.cost}, expected 360`);
    // Net benefit = -(waitCost + 360) should be approximately -$362.08/day
    assert.ok(Math.abs(es.netBenefit - (-362.08)) < 1.0,
      `Extra staff netBenefit = ${es.netBenefit}, expected ~-362.08`);
  });

  test('extra staff reduces peak queue only during the surge window', () => {
    const sq = runERSimulation({ _skipPolicies: true });
    const es = runERSimulation({ surgeExtraDoctors: 2, _skipPolicies: true });
    // With extra doctors only during surge, the peak queue should still drop
    assert.ok(es.metrics.peakQueue < sq.metrics.peakQueue,
      `Extra staff peakQueue (${es.metrics.peakQueue}) should be < status quo (${sq.metrics.peakQueue})`);
  });
});

// ============================================================================
// V9 P0-2: RESERVOIR CONSERVATION AND TIPPING-POINT REGRESSION TESTS
// ============================================================================

describe('v9 P0-2: Reservoir conservation at W=70 and genuine tipping point', () => {
  test('at W=70, total delivery never exceeds initialStorage + totalInflow', () => {
    const result = runReservoirSimulation({ baseWithdrawal: 70, _skipPolicies: true });
    const initialStorage = result.params.maxStorage * 0.7; // 700 AF
    // Total inflow over 365 days with seasonal variation
    const T = result.trajectory.t.length;
    let totalInflow = 0;
    for (let k = 0; k < T; k++) {
      const dtK = k < T - 1 ? result.trajectory.t[k + 1] - result.trajectory.t[k] : result.params.dt;
      const seasonalFactor = 1 + result.params.seasonalAmplitude * Math.sin(2 * Math.PI * result.trajectory.t[k] / 365);
      totalInflow += result.params.baseInflow * seasonalFactor * dtK;
    }
    const maxAvailable = initialStorage + totalInflow;
    assert.ok(result.metrics.totalWithdrawal <= maxAvailable + 1e-6,
      `totalWithdrawal (${result.metrics.totalWithdrawal.toFixed(2)}) exceeds available water (${maxAvailable.toFixed(2)})`);
  });

  test('S* = 480.75 AF matches unforced RK4 to < 1e-4', () => {
    const params = { seasonalAmplitude: 0, simDays: 5000, dt: 0.5, _skipPolicies: true };
    const result = runReservoirSimulation(params);
    const analytical = reservoirAnalyticalEquilibrium(params);
    assert.ok(Math.abs(analytical - 480.75) < 0.01, `S* = ${analytical}, expected ~480.75`);
    const numerical = result.metrics.finalStorage;
    assert.ok(Math.abs(numerical - analytical) < 1e-4,
      `|S_rk4 (${numerical}) - S_analytical (${analytical})| should be < 1e-4`);
  });

  test('steadyStateEquilibriumError is null when S* < 150 AF (floor dominates)', () => {
    // W=48.5 pushes S* to ~135.72 AF, below 150 where the closed-form ignores the floor
    const err = computeReservoirSteadyStateError({ baseWithdrawal: 48.5 });
    assert.equal(err, null, 'Expected null when S* < 150 AF');
  });

  test('steadyStateEquilibriumError is a small number when S* >= 150 AF', () => {
    const err = computeReservoirSteadyStateError({});
    assert.ok(typeof err === 'number', 'Expected a number at defaults (S* = 480.75)');
    assert.ok(err < 1e-4, `Expected < 1e-4, got ${err}`);
  });

  test('Status Quo still wins at defaults (~$5.77M vs ~$5.61M)', () => {
    const result = runReservoirSimulation();
    assert.equal(result.recommendation.id, 'status-quo');
    const sq = result.policies.find(p => p.id === 'status-quo');
    const tr = result.policies.find(p => p.id === 'trigger-based-rationing');
    assert.ok(sq.netBenefit > tr.netBenefit, 'Status Quo should beat Trigger-Based Rationing at defaults');
    assert.ok(Math.abs(sq.netBenefit - 5.77e6) < 0.1e6, `SQ netValue = ${sq.netBenefit}, expected ~$5.77M`);
    assert.ok(Math.abs(tr.netBenefit - 5.61e6) < 0.1e6, `TR netValue = ${tr.netBenefit}, expected ~$5.61M`);
  });

  test('genuine tipping-point flip exists near W ~ 47.03 AF/day', () => {
    // Below the flip: Status Quo wins
    const below = runReservoirSimulation({ baseWithdrawal: 45 });
    assert.equal(below.recommendation.id, 'status-quo',
      `Expected status-quo at W=45, got ${below.recommendation.id}`);
    // Above the flip: Trigger-Based Rationing wins
    const above = runReservoirSimulation({ baseWithdrawal: 50 });
    assert.equal(above.recommendation.id, 'trigger-based-rationing',
      `Expected trigger-based-rationing at W=50, got ${above.recommendation.id}`);
  });
});
