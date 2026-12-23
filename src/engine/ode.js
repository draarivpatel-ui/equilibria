/**
 * Equilibria ODE Engine
 * Pure JS ES module. Zero dependencies. Zero unseeded randomness.
 * Classical RK4 with adaptive step-halving and Richardson error estimation.
 */

/**
 * Classical 4th-order Runge-Kutta single step.
 * @param {Function} f - derivative function f(t, y) returning array of dy/dt
 * @param {number} t - current time
 * @param {number[]} y - current state vector
 * @param {number} h - step size
 * @returns {number[]} next state vector
 */
export function rk4Step(f, t, y, h) {
  const n = y.length;
  const k1 = f(t, y);
  const y2 = new Array(n);
  for (let i = 0; i < n; i++) y2[i] = y[i] + 0.5 * h * k1[i];
  const k2 = f(t + 0.5 * h, y2);
  const y3 = new Array(n);
  for (let i = 0; i < n; i++) y3[i] = y[i] + 0.5 * h * k2[i];
  const k3 = f(t + 0.5 * h, y3);
  const y4 = new Array(n);
  for (let i = 0; i < n; i++) y4[i] = y[i] + h * k3[i];
  const k4 = f(t + h, y4);
  const out = new Array(n);
  for (let i = 0; i < n; i++) {
    out[i] = y[i] + (h / 6) * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]);
  }
  return out;
}

/**
 * Integrate ODE system from t0 to t1 with fixed step RK4.
 * @param {Function} f - derivative function f(t, y)
 * @param {number[]} y0 - initial state
 * @param {number} t0 - start time
 * @param {number} t1 - end time
 * @param {number} h - fixed step size
 * @returns {{t: number[], y: number[][]}} trajectory
 */
export function integrateRK4(f, y0, t0, t1, h) {
  const t = [t0];
  const y = [y0.slice()];
  let tCur = t0;
  let yCur = y0.slice();
  const nSteps = Math.ceil((t1 - t0) / h);
  for (let i = 0; i < nSteps; i++) {
    const hStep = Math.min(h, t1 - tCur);
    if (hStep <= 0) break;
    yCur = rk4Step(f, tCur, yCur, hStep);
    tCur += hStep;
    t.push(tCur);
    y.push(yCur.slice());
  }
  return { t, y };
}

/**
 * Adaptive RK4 with step-halving Richardson error estimation.
 * Takes one full step and two half steps, compares results.
 * Error estimate: |y_full - y_half2| / (2^4 - 1) = |diff| / 15
 * @param {Function} f - derivative function
 * @param {number[]} y0 - initial state
 * @param {number} t0 - start time
 * @param {number} t1 - end time
 * @param {object} opts - { h0, tol, hMin, hMax }
 * @returns {{t: number[], y: number[][], hUsed: number[], errorEstimates: number[], avgOrder: number}}
 */
export function integrateAdaptive(f, y0, t0, t1, opts = {}) {
  const h0 = opts.h0 ?? 0.01;
  const tol = opts.tol ?? 1e-8;
  const hMin = opts.hMin ?? 1e-10;
  const hMax = opts.hMax ?? 0.5;
  const safety = 0.9;

  const t = [t0];
  const y = [y0.slice()];
  const hUsed = [];
  const errorEstimates = [];

  let tCur = t0;
  let yCur = y0.slice();
  let h = Math.min(h0, hMax);

  while (tCur < t1 - 1e-14) {
    h = Math.min(h, t1 - tCur, hMax);
    if (h < hMin) h = hMin;

    // One full step
    const yFull = rk4Step(f, tCur, yCur, h);
    // Two half steps
    const yHalf1 = rk4Step(f, tCur, yCur, h / 2);
    const yHalf2 = rk4Step(f, tCur + h / 2, yHalf1, h / 2);

    // Richardson error estimate: difference scaled by 1/(2^p - 1) for order p=4
    let err = 0;
    for (let i = 0; i < yCur.length; i++) {
      const diff = Math.abs(yFull[i] - yHalf2[i]);
      if (diff > err) err = diff;
    }
    const scaledErr = err / 15; // 2^4 - 1 = 15

    if (scaledErr <= tol || h <= hMin) {
      // Accept the more accurate two-half-step result
      yCur = yHalf2;
      tCur += h;
      t.push(tCur);
      y.push(yCur.slice());
      hUsed.push(h);
      errorEstimates.push(scaledErr);
      // Increase step for next iteration
      if (scaledErr > 0) {
        h = h * Math.min(2.0, Math.max(0.5, safety * Math.pow(tol / scaledErr, 0.2)));
      } else {
        h = h * 2;
      }
    } else {
      // Reject, reduce step
      h = h * Math.max(0.1, safety * Math.pow(tol / scaledErr, 0.2));
    }
  }

  return { t, y, hUsed, errorEstimates };
}

/**
 * Estimate empirical convergence order by comparing solutions at h and h/2.
 * For a method of order p: ||y_h - y_exact|| ~ C * h^p
 * So: p ~ log2(||y_h - y_{h/2}|| / ||y_{h/2} - y_{h/4}||)
 * @param {Function} f - derivative function
 * @param {number[]} y0 - initial state
 * @param {number} t0 - start time
 * @param {number} t1 - end time
 * @param {Function} exactSolution - optional exact solution function (t) => y
 * @returns {{order: number, errors: number[], hValues: number[]}}
 */
export function estimateConvergenceOrder(f, y0, t0, t1, exactSolution = null) {
  const hValues = [0.1, 0.05, 0.025, 0.0125];
  const errors = [];

  for (const h of hValues) {
    const result = integrateRK4(f, y0, t0, t1, h);
    const yFinal = result.y[result.y.length - 1];
    if (exactSolution) {
      const yExact = exactSolution(t1);
      let err = 0;
      for (let i = 0; i < yFinal.length; i++) {
        const diff = Math.abs(yFinal[i] - yExact[i]);
        if (diff > err) err = diff;
      }
      errors.push(err);
    } else {
      // Use Richardson: compare with finer grid
      const fineResult = integrateRK4(f, y0, t0, t1, h / 2);
      const yFine = fineResult.y[fineResult.y.length - 1];
      let err = 0;
      for (let i = 0; i < yFinal.length; i++) {
        const diff = Math.abs(yFinal[i] - yFine[i]);
        if (diff > err) err = diff;
      }
      errors.push(err);
    }
  }

  // Estimate order from consecutive error ratios
  let orderSum = 0;
  let orderCount = 0;
  for (let i = 0; i < errors.length - 1; i++) {
    if (errors[i] > 0 && errors[i + 1] > 0) {
      const ratio = errors[i] / errors[i + 1];
      const order = Math.log2(ratio);
      orderSum += order;
      orderCount++;
    }
  }

  return {
    order: orderCount > 0 ? orderSum / orderCount : 0,
    errors,
    hValues,
  };
}

/**
 * Compute L-infinity norm of difference between two trajectories.
 * @param {number[][]} y1 - first trajectory
 * @param {number[][]} y2 - second trajectory
 * @returns {number} L-infinity norm of difference
 */
export function linfinityDiff(y1, y2) {
  const n = Math.min(y1.length, y2.length);
  let maxDiff = 0;
  for (let i = 0; i < n; i++) {
    const dim = Math.min(y1[i].length, y2[i].length);
    for (let j = 0; j < dim; j++) {
      const diff = Math.abs(y1[i][j] - y2[i][j]);
      if (diff > maxDiff) maxDiff = diff;
    }
  }
  return maxDiff;
}
