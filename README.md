# Equilibria

Zero-dependency, offline-first mathematical modeling and decision analysis for the Global Mathematical Modeling & Innovation Challenge (GIL).

## Overview

Equilibria is a flagship mathematical modeling web application that embodies the GIL track "Mathematical Systems & Simulation": **Model. Test. Decide.** It builds working mathematical models, tests their assumptions against analytical solutions, and shows what decision the evidence supports. It also answers the critical follow-up question: **What would change your recommendation?**

Three contrasting real-world dynamical systems are implemented:

1. **Urban Bike-Share Rebalancing & Station Collapse Prevention**: Multi-station nonlinear coupled ODE with M/M/1 queue validation, stockout probability, and exact tipping-point return-rate threshold.
2. **Hospital ER Triage Queue Under Surge**: M/M/c Erlang-C steady-state validation with transient fluid ODE surge trajectory and extra-staff break-even decision rule.
3. **Watershed Reservoir Drought Tipping Point**: Nonlinear storage-area evaporation ODE with exact analytical equilibrium finder, fold bifurcation threshold, and saddle-node bifurcation analysis.

## Features

### Numerical Engine (src/engine/)

- **ode.js**: Classical 4th-order Runge-Kutta (RK4) with adaptive step-halving and Richardson error estimation. Verified convergence order O(h^4).
- **models.js**: Three complete dynamical systems with analytical validation, policy comparison, and conservation invariant checks.
- **sensitivity.js**: One-at-a-time Tornado sensitivity, 2D decision-flip frontier maps, Latin Hypercube seeded Monte Carlo (Mulberry32 PRNG, zero unseeded Math.random), and a full analytical validation suite.
- **export.js**: CSV export with spreadsheet formula-injection escaping, JSON reproducible state with FNV-1a verification digest, and auto-generated Markdown Decision Evidence Brief.

### Validation & Sensitivity

- Live analytical-vs-numerical error display (target < 1e-8)
- RK4 step-halving convergence order verification (~4.00)
- Tornado chart ranking parameters by swing on decision metric
- 2D decision-flip frontier heatmap showing exact policy boundary curves
- Monte Carlo recommendation stability with 5th/50th/95th percentile bands
- Conservation invariant residuals (mass balance, energy drift)

### User Interface

- Crisp, high-contrast scientific UI with light/dark toggle
- Zero external URLs, zero CDNs, zero external fonts
- Responsive SVG charts with viewBox (no canvas, no Retina bugs)
- Interactive 5-step Guided Demo dock
- Offline-first with service worker (equilibria-v1, prefix-scoped cleanup)

## Quick Start

```bash
# Run tests
npm test

# Run validation checks
npm run check

# Serve locally (any static server works)
# Option 1: Python
python3 -m http.server 8000

# Option 2: Node
npx serve .

# Open http://localhost:8000
```

No build step required. No dependencies to install. Open `index.html` directly or serve the directory.

## Project Structure

```
equilibria-mathmodel/
├── index.html              # Main application shell
├── sw.js                   # Service worker (offline-first)
├── .nojekyll               # GitHub Pages marker (0 bytes)
├── LICENSE                 # MIT License
├── package.json            # Zero dependencies
├── README.md               # This file
├── DEVPOST_SUBMISSION_PACK.md
├── src/
│   ├── engine/
│   │   ├── ode.js          # RK4 + adaptive step-halving
│   │   ├── models.js       # Three dynamical systems
│   │   ├── sensitivity.js  # Tornado, frontier, Monte Carlo, validation
│   │   └── export.js       # CSV, JSON, Markdown export
│   └── ui/
│       ├── app.js          # Main application controller
│       ├── charts.js       # SVG chart library
│       └── styles.css      # Light/dark theme styles
├── tests/
│   ├── ode.test.js         # RK4, convergence, adaptive tests
│   ├── models.test.js      # Model correctness tests
│   ├── sensitivity.test.js # Sensitivity and validation tests
│   ├── export.test.js      # Export format tests
│   └── integration.test.js # End-to-end and compliance tests
└── scripts/
    └── check.js            # Validation script (npm run check)
```

## Mathematical Framework

### RK4 Integration

The classical 4th-order Runge-Kutta method:

```
k1 = f(t, y)
k2 = f(t + h/2, y + h*k1/2)
k3 = f(t + h/2, y + h*k2/2)
k4 = f(t + h, y + h*k3)
y(t+h) = y(t) + (h/6)*(k1 + 2*k2 + 2*k3 + k4)
```

Adaptive step-halving compares one full step against two half steps. The Richardson error estimate is |y_full - y_half| / 15 (since 2^4 - 1 = 15). Empirical convergence order is verified at approximately 4.00 across exponential decay, logistic growth, and harmonic oscillator test problems.

### Erlang-C (M/M/c Queue)

For arrival rate lambda, service rate mu per server, and c servers:

```
rho = lambda / (c * mu)          (utilization, must be < 1)
a = lambda / mu                   (offered load in Erlangs)
P(wait) = [a^c/(c!*(1-rho))] / [sum_{k=0}^{c-1} a^k/k! + a^c/(c!*(1-rho))]
Lq = P(wait) * rho / (1 - rho)   Wq = Lq / lambda  (Little's Law)
```

Validated against the M/M/1 special case (P(wait) = rho) and known analytical values.

### Reservoir Saddle-Node Bifurcation

For the bistable reservoir variant with parabolic evaporation E(S) = e0 * x * (1 - x) where x = S/S_max:

```
dS/dt = I - e0*x*(1-x) - W = 0
e0*x^2 - e0*x + (I - W) = 0
x = [1 +/- sqrt(1 - 4*(I-W)/e0)] / 2
```

Fold bifurcation occurs when the discriminant vanishes: W_crit = I - e0/4. Below W_crit, two equilibria exist (bistability). Above W_crit, the system collapses to the empty state.

### Bike-Share Tipping Point

The critical return rate where the system transitions from stable to collapsing:

```
r_crit = sum(lambda_i) / sum(mu_i)
```

When the actual return rate r < r_crit, bikes drain from the system and stations progressively collapse to empty.

## Testing

```bash
npm test
```

Runs 150+ tests via `node --test` covering:

- RK4 single-step exactness (polynomial, exponential, harmonic)
- Convergence order verification (O(h^4))
- Adaptive step-halving error control
- Erlang-C identities and known values
- M/M/1 queue probability formulas
- Reservoir equilibrium and bifurcation thresholds
- Bike-share conservation invariants
- Tornado sensitivity rankings
- 2D decision-flip frontier boundaries
- Monte Carlo determinism (seeded PRNG)
- CSV formula-injection escaping
- JSON digest verification
- Markdown brief generation
- Service worker cache scoping
- Zero external URL compliance
- Zero unseeded Math.random compliance

## Validation Checks

```bash
npm run check
```

Validates:

- JavaScript syntax (all files parse)
- Zero external runtime URLs
- Zero unseeded Math.random calls
- Zero absolute user directory paths in tracked files
- Zero em/en dashes in documentation
- 0-byte .nojekyll file
- MIT LICENSE present with correct copyright
- Service worker prefix-scoped cache cleanup
- Zero npm dependencies
- AI disclosure present in docs

## Reproducibility

All simulations are fully deterministic:

- Monte Carlo uses seeded Mulberry32 PRNG (zero unseeded Math.random)
- Latin Hypercube sampling is seeded and reproducible
- JSON export includes FNV-1a verification digest
- Same inputs always produce identical outputs

## Browser Support

- Chrome/Edge 90+
- Firefox 90+
- Safari 14+
- Any modern browser with ES module support and Service Worker API

## AI Disclosure

This project was developed with AI coding assistance from Mistral Vibe and Gemini. All numerical algorithms, analytical validations, and test suites were verified through deterministic automated testing. The AI assistant contributed to code structure, implementation, and test coverage. All mathematical results are computed by the deterministic JavaScript engine and verified against closed-form analytical solutions.

## License

MIT License. Copyright (c) 2026 draarivpatel-ui. See LICENSE file for details.

## Competition

Built for the Global Mathematical Modeling & Innovation Challenge (GIL).
Track: Mathematical Systems & Simulation.
Core problem: Urban Bike-Share Rebalancing & Station Collapse Prevention, with contrasting presets in hospital ER surge queuing and watershed reservoir drought tipping points.
