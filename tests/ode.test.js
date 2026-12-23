import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  rk4Step,
  integrateRK4,
  integrateAdaptive,
  estimateConvergenceOrder,
  linfinityDiff,
} from '../src/engine/ode.js';

// ============================================================================
// RK4 SINGLE STEP TESTS
// ============================================================================

describe('rk4Step', () => {
  test('exponential decay single step is accurate', () => {
    const k = 1.0;
    const f = (t, y) => [-k * y[0]];
    const y0 = [1.0];
    const h = 0.1;
    const result = rk4Step(f, 0, y0, h);
    const expected = Math.exp(-k * h);
    // Single RK4 step has local error O(h^5) ~ 1e-5 for h=0.1
    assert.ok(Math.abs(result[0] - expected) < 1e-6, `Expected ${expected}, got ${result[0]}`);
  });

  test('constant derivative is exact', () => {
    const f = (t, y) => [2.0];
    const y0 = [0.0];
    const h = 0.5;
    const result = rk4Step(f, 0, y0, h);
    assert.equal(result[0], 1.0);
  });

  test('linear ODE dy/dt = y single step', () => {
    const f = (t, y) => [y[0]];
    const y0 = [1.0];
    const h = 0.1;
    const result = rk4Step(f, 0, y0, h);
    const expected = Math.exp(h);
    assert.ok(Math.abs(result[0] - expected) < 1e-6);
  });

  test('multi-dimensional system single step', () => {
    // Harmonic oscillator: y1' = y2, y2' = -y1
    const f = (t, y) => [y[1], -y[0]];
    const y0 = [1.0, 0.0];
    const h = 0.1;
    const result = rk4Step(f, 0, y0, h);
    const expectedY1 = Math.cos(h);
    const expectedY2 = -Math.sin(h);
    assert.ok(Math.abs(result[0] - expectedY1) < 1e-6);
    assert.ok(Math.abs(result[1] - expectedY2) < 1e-6);
  });

  test('zero derivative preserves state', () => {
    const f = (t, y) => [0, 0, 0];
    const y0 = [1.0, 2.0, 3.0];
    const result = rk4Step(f, 0, y0, 0.5);
    assert.deepEqual(result, y0);
  });

  test('RK4 is exact for cubic polynomials (order 4)', () => {
    // dy/dt = 3t^2, y(0) = 0 => y(t) = t^3
    // RK4 should be exact for polynomials up to degree 4
    const f = (t, y) => [3 * t * t];
    const y0 = [0.0];
    const h = 0.5;
    const result = rk4Step(f, 0, y0, h);
    const expected = Math.pow(h, 3);
    assert.ok(Math.abs(result[0] - expected) < 1e-14);
  });

  test('RK4 is exact for quartic polynomials', () => {
    // dy/dt = 4t^3, y(0) = 0 => y(t) = t^4
    const f = (t, y) => [4 * t * t * t];
    const y0 = [0.0];
    const h = 0.3;
    const result = rk4Step(f, 0, y0, h);
    const expected = Math.pow(h, 4);
    assert.ok(Math.abs(result[0] - expected) < 1e-14);
  });

  test('negative step size works', () => {
    const f = (t, y) => [y[0]];
    const y0 = [Math.exp(1)];
    const h = -0.1;
    const result = rk4Step(f, 1, y0, h);
    const expected = Math.exp(0.9);
    assert.ok(Math.abs(result[0] - expected) < 1e-6);
  });
});

// ============================================================================
// INTEGRATE RK4 TESTS
// ============================================================================

describe('integrateRK4', () => {
  test('exponential decay over interval', () => {
    const k = 2.0;
    const f = (t, y) => [-k * y[0]];
    const y0 = [5.0];
    const result = integrateRK4(f, y0, 0, 3.0, 0.01);
    const finalY = result.y[result.y.length - 1][0];
    const expected = 5.0 * Math.exp(-k * 3.0);
    assert.ok(Math.abs(finalY - expected) < 1e-8);
  });

  test('returns correct number of points', () => {
    const f = (t, y) => [1.0];
    const result = integrateRK4(f, [0], 0, 1.0, 0.1);
    assert.equal(result.t.length, 11); // 0, 0.1, 0.2, ..., 1.0
    assert.equal(result.y.length, 11);
  });

  test('time points are correct', () => {
    const f = (t, y) => [1.0];
    const result = integrateRK4(f, [0], 0, 1.0, 0.25);
    assert.deepEqual(result.t, [0, 0.25, 0.5, 0.75, 1.0]);
  });

  test('logistic growth convergence', () => {
    const r = 1.0;
    const K = 10.0;
    const f = (t, y) => [r * y[0] * (1 - y[0] / K)];
    const y0 = [1.0];
    const result = integrateRK4(f, y0, 0, 10.0, 0.01);
    const finalY = result.y[result.y.length - 1][0];
    // At t=10, logistic should be very close to K
    assert.ok(finalY > 9.9 && finalY <= K + 0.01);
  });

  test('harmonic oscillator energy conservation', () => {
    const omega = 1.0;
    const f = (t, y) => [y[1], -omega * omega * y[0]];
    const y0 = [1.0, 0.0];
    const result = integrateRK4(f, y0, 0, 20.0, 0.001);
    const E0 = 0.5 * y0[1] * y0[1] + 0.5 * omega * omega * y0[0] * y0[0];
    for (const state of result.y) {
      const E = 0.5 * state[1] * state[1] + 0.5 * omega * omega * state[0] * state[0];
      assert.ok(Math.abs(E - E0) < 1e-8, `Energy drift: ${Math.abs(E - E0)}`);
    }
  });

  test('empty interval returns initial condition', () => {
    const f = (t, y) => [1.0];
    const result = integrateRK4(f, [42.0], 5.0, 5.0, 0.1);
    assert.equal(result.t.length, 1);
    assert.equal(result.y[0][0], 42.0);
  });

  test('non-uniform final step handles remainder', () => {
    const f = (t, y) => [1.0];
    const result = integrateRK4(f, [0], 0, 1.05, 0.1);
    const lastT = result.t[result.t.length - 1];
    assert.ok(Math.abs(lastT - 1.05) < 1e-12);
  });

  test('multi-dimensional trajectory shapes', () => {
    const f = (t, y) => [y[1], -y[0], 1.0];
    const y0 = [1.0, 0.0, 0.0];
    const result = integrateRK4(f, y0, 0, 1.0, 0.1);
    for (const state of result.y) {
      assert.equal(state.length, 3);
    }
  });
});

// ============================================================================
// ADAPTIVE STEP TESTS
// ============================================================================

describe('integrateAdaptive', () => {
  test('adaptive achieves target tolerance', () => {
    const k = 1.0;
    const f = (t, y) => [-k * y[0]];
    const y0 = [1.0];
    const result = integrateAdaptive(f, y0, 0, 2.0, { h0: 0.1, tol: 1e-10 });
    const finalY = result.y[result.y.length - 1][0];
    const expected = Math.exp(-2.0);
    assert.ok(Math.abs(finalY - expected) < 1e-8);
  });

  test('adaptive uses fewer steps for smooth problems', () => {
    const f = (t, y) => [-0.1 * y[0]];
    const y0 = [1.0];
    const adaptive = integrateAdaptive(f, y0, 0, 5.0, { h0: 0.01, tol: 1e-8 });
    const fixed = integrateRK4(f, y0, 0, 5.0, 0.001);
    assert.ok(adaptive.t.length < fixed.t.length);
  });

  test('adaptive error estimates are recorded', () => {
    const f = (t, y) => [-y[0]];
    const result = integrateAdaptive(f, [1.0], 0, 1.0, { h0: 0.1, tol: 1e-8 });
    assert.equal(result.errorEstimates.length, result.hUsed.length);
    assert.equal(result.errorEstimates.length, result.t.length - 1);
  });

  test('adaptive handles stiff decay', () => {
    const k = 50.0;
    const f = (t, y) => [-k * y[0]];
    const y0 = [1.0];
    const result = integrateAdaptive(f, y0, 0, 1.0, { h0: 0.01, tol: 1e-8, hMin: 1e-8 });
    const finalY = result.y[result.y.length - 1][0];
    const expected = Math.exp(-50.0);
    assert.ok(Math.abs(finalY - expected) < 1e-6);
  });

  test('adaptive step size varies', () => {
    // Problem with varying difficulty
    const f = (t, y) => [Math.sin(10 * t) * y[0]];
    const result = integrateAdaptive(f, [1.0], 0, 5.0, { h0: 0.01, tol: 1e-8 });
    const hValues = result.hUsed;
    const minH = Math.min(...hValues);
    const maxH = Math.max(...hValues);
    assert.ok(maxH > minH, 'Step size should adapt');
  });

  test('adaptive respects hMax', () => {
    const f = (t, y) => [0.0];
    const result = integrateAdaptive(f, [1.0], 0, 10.0, { h0: 0.01, tol: 1e-8, hMax: 0.5 });
    for (const h of result.hUsed) {
      assert.ok(h <= 0.5 + 1e-12);
    }
  });
});

// ============================================================================
// CONVERGENCE ORDER TESTS
// ============================================================================

describe('estimateConvergenceOrder', () => {
  test('exponential decay converges at order ~4', () => {
    const k = 1.5;
    const f = (t, y) => [-k * y[0]];
    const y0 = [10.0];
    const exact = (t) => [y0[0] * Math.exp(-k * t)];
    const result = estimateConvergenceOrder(f, y0, 0, 5.0, exact);
    assert.ok(result.order > 3.8 && result.order < 4.2, `Order: ${result.order}`);
  });

  test('logistic growth converges at order ~4', () => {
    const r = 0.8;
    const K = 100.0;
    const f = (t, y) => [r * y[0] * (1 - y[0] / K)];
    const y0 = [10.0];
    const exact = (t) => {
      const A = (K - y0[0]) / y0[0];
      return [K / (1 + A * Math.exp(-r * t))];
    };
    const result = estimateConvergenceOrder(f, y0, 0, 10.0, exact);
    assert.ok(result.order > 3.8 && result.order < 4.2, `Order: ${result.order}`);
  });

  test('harmonic oscillator converges at order ~4', () => {
    const omega = 2.0;
    const f = (t, y) => [y[1], -omega * omega * y[0]];
    const y0 = [1.0, 0.0];
    const exact = (t) => [
      Math.cos(omega * t),
      -omega * Math.sin(omega * t),
    ];
    const result = estimateConvergenceOrder(f, y0, 0, 10.0, exact);
    assert.ok(result.order > 3.8 && result.order < 4.2, `Order: ${result.order}`);
  });

  test('errors decrease with smaller h', () => {
    const f = (t, y) => [-y[0]];
    const y0 = [1.0];
    const exact = (t) => [Math.exp(-t)];
    const result = estimateConvergenceOrder(f, y0, 0, 2.0, exact);
    for (let i = 0; i < result.errors.length - 1; i++) {
      assert.ok(result.errors[i] > result.errors[i + 1],
        `Error should decrease: ${result.errors[i]} > ${result.errors[i + 1]}`);
    }
  });

  test('returns hValues and errors arrays', () => {
    const f = (t, y) => [-y[0]];
    const result = estimateConvergenceOrder(f, [1.0], 0, 1.0, (t) => [Math.exp(-t)]);
    assert.equal(result.hValues.length, 4);
    assert.equal(result.errors.length, 4);
  });

  test('Richardson estimation without exact solution', () => {
    const f = (t, y) => [-y[0]];
    const result = estimateConvergenceOrder(f, [1.0], 0, 1.0, null);
    assert.ok(result.order > 3.5, `Order: ${result.order}`);
  });
});

// ============================================================================
// LINFINITY DIFF TESTS
// ============================================================================

describe('linfinityDiff', () => {
  test('identical trajectories have zero diff', () => {
    const y = [[1, 2], [3, 4], [5, 6]];
    assert.equal(linfinityDiff(y, y), 0);
  });

  test('computes max absolute difference', () => {
    const y1 = [[1, 2], [3, 4]];
    const y2 = [[1, 2], [3, 10]];
    assert.equal(linfinityDiff(y1, y2), 6);
  });

  test('handles different length trajectories', () => {
    const y1 = [[1], [2], [3]];
    const y2 = [[1], [2]];
    assert.equal(linfinityDiff(y1, y2), 0);
  });

  test('handles multi-dimensional state', () => {
    const y1 = [[1, 2, 3], [4, 5, 6]];
    const y2 = [[1, 2, 3], [4, 5, 100]];
    assert.equal(linfinityDiff(y1, y2), 94);
  });

  test('negative differences use absolute value', () => {
    const y1 = [[10]];
    const y2 = [[3]];
    assert.equal(linfinityDiff(y1, y2), 7);
  });
});
