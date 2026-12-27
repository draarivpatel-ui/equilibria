# Equilibria

Zero-dependency, offline-first mathematical modeling and decision analysis for the Global Mathematical Modeling & Innovation Challenge (GIL).

**Live Demo:** https://aariv.xyz/equilibria/
**Repository:** https://github.com/draarivpatel-ui/equilibria
**Video Walkthrough:** https://youtu.be/d1D5Q_lioH0

## Overview

Equilibria is a flagship mathematical modeling web application that embodies the GIL track "Mathematical Systems & Simulation": **Model. Test. Decide.** It builds working mathematical models, tests their assumptions against analytical solutions, and shows what decision the evidence supports. It also answers the critical follow-up question: **What would change your recommendation?**

Three contrasting real-world dynamical systems are implemented:

1. **Urban Bike-Share Rebalancing & Station Collapse Prevention**: Coupled heterogeneous 5-station nonlinear ODE with an origin-destination rider transfer matrix, smooth physical availability factors, explicit rebalancing transfers, and an exact network-total critical return-rate threshold (`r_crit = 0.8211`, where total fleet drift sums to zero while individual asymmetric stations still gain or lose bikes) with non-vacuous policy flips across `returnRate` in `[0.3, 1.2]` (`$/day`).
2. **Hospital ER Triage Queue Under Surge**: M/M/c Erlang-C steady-state validation (baseline `rho = 0.75 < 1`) with transient fluid ODE surge trajectory (`lambda_surge = 9.6/hr > capacity = 8.0/hr`) and two-regime re-simulated policy comparison (`Status Quo` vs `Divert Non-Emergency` on a unified `-(waitCost + policyCost)` `$/day` basis; Hire Extra Staff puts extra doctors on duty only during the 4-hour surge window at `- $362.08/day`).
3. **Watershed Reservoir Drought Tipping Point**: Nonlinear storage-area evaporation ODE with smooth zero-floor protection (`1 - exp(-S/kFloor)`, `kFloor = 15 AF`), C-infinity logistic drought rationing trigger (zero chattering under fixed-step RK4), exact unforced analytical equilibrium (`seasonalAmplitude = 0`, 5000-day steady state), separate 365-day seasonal transient deviation reporting, a genuine policy tipping point at `W ~ 47.03 AF/day` (`Status Quo` to `Trigger-Based Rationing`), and critical depletion/rationing thresholds (`$/year`).

## Features

### Numerical Engine (src/engine/)

- **ode.js**: Classical 4th-order Runge-Kutta (RK4) with adaptive step-halving and Richardson error estimation. Verified convergence order O(h^4).
- **models.js**: Three complete dynamical systems with analytical validation, policy comparison, and conservation invariant checks.
- **sensitivity.js**: One-at-a-time Tornado sensitivity (ranked on recommended-policy net benefit), multi-transition scan-plus-bisection `findFlipThreshold`, 2D decision-flip frontier maps, Latin Hypercube seeded Monte Carlo with Acklam inverse-normal CDF (Mulberry32 PRNG, zero unseeded Math.random), and a full analytical validation suite.
- **export.js**: CSV export with spreadsheet formula-injection escaping, JSON reproducible state with FNV-1a verification digest, and auto-generated Markdown Decision Evidence Brief.

### Validation & Sensitivity

- Live analytical-vs-numerical error display (target < 1e-8)
- RK4 step-halving convergence order verification (~4.00)
- Hero Decision Evidence charts with shaded regime bands and vertical threshold markers (`r_crit` and exact flip thresholds)
- Tornado chart ranking parameters by swing on recommended-policy net benefit
- 2D decision-flip frontier heatmap showing exact policy boundary curves
- Monte Carlo recommendation stability with LHS stratified sampling (including clamped Acklam inverse-normal CDF), 5th/50th/95th percentile bands, and flip probability
- Conservation invariant residuals (independent mass balance ~1e-11 AF via separate inflow/withdrawal/evap/spill integration; energy drift ~2.07e-14)

### User Interface

- Crisp, high-contrast scientific UI with light/dark toggle
- Explicit monetary units everywhere (`$/day` for Bike-Share and ER Surge, `$/year` for Reservoir)
- Zero external URLs, zero CDNs, zero external fonts
- Responsive SVG charts with viewBox (no canvas, no Retina bugs)
- Interactive 3-step "Show me" spotlight walkthrough (walkthrough.js) covering the bike-share decision, reservoir tipping point, and RK4 convergence validation
- Live Scenario Parameters sliders on the Decision tab (params.js): three continuous per-scenario parameters with explicit labels, exact-unit readouts, keyboard access, and a Reset defaults button that restores the exact preset baselines (`r_crit = 0.8211`, `S_star = 480.75 AF`, `lambda_surge = 9.6/hr`, `rho_base = 0.75`) without mutating the preset defaults
- Honest edge-case copy: unstable queues (utilization >= 1) render "Unstable (utilization >= 1)" instead of Infinity in the Key Metrics card, Markdown brief, and JSON export; tied policies read "Tied: A and B (difference $0.00/day)"; flip transitions agree exactly across the verdict banner, Decision Card, summary, and exports (format.js)
- WCAG AA chart labels: every chart text label resolves through dedicated per-theme `--chart-label-*` tokens verified at >= 4.5:1 against the chart background in both themes (chart-contrast.js); raw series colors are used for lines and swatches only
- WCAG 1.4.11 form-control borders: every interactive control boundary (selects, buttons, clickable demo cards, slider thumb) resolves through a dedicated `--control-border` token verified at >= 3.2:1 against all background surfaces in both themes, and mobile touch targets stay >= 44px tall at the 640px breakpoint
- Sensitivity tab state separation (sensitivity-panel.js): the Decision tab's quick sensitivity payload and the full Sensitivity-tab analysis live in separate state fields, so slider moves mark the tab analysis stale (with a notice) instead of crashing the frontier Update button; re-running always uses the active merged parameters
- Offline-first with service worker (equilibria-v10, prefix-scoped cleanup)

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
│       ├── verdict.js      # One-sentence verdict banner builder
│       ├── walkthrough.js  # 3-step "Show me" spotlight walkthrough
│       ├── params.js       # Scenario parameter slider definitions
│       ├── format.js       # Number, currency, flip-transition formatters
│       ├── chart-contrast.js # WCAG contrast math and label token map
│       ├── sensitivity-panel.js # Quick vs full sensitivity payloads
│       └── styles.css      # Light/dark theme styles
├── tests/
│   ├── ode.test.js         # RK4, convergence, adaptive tests
│   ├── models.test.js      # Model correctness tests
│   ├── sensitivity.test.js # Sensitivity and validation tests
│   ├── export.test.js      # Export format tests
│   ├── verdict.test.js     # Verdict banner and UX shell tests
│   ├── scenario-params.test.js # Slider overrides, vendor scrub, ER cost verdict
│   ├── v6-review-fixes.test.js # Unstable guards, flip direction, contrast, ties
│   ├── v7-accessibility-fixes.test.js # Control-border contrast, 44px touch targets, v7 sync
│   ├── v9-release-fixes.test.js # Part B human-copy guards, no double-dollar/camelCase/arrows/residual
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

### Reservoir Critical Thresholds

For the power-law evaporation model E(S) = e0 * (S/S_max)^alpha with smooth zero-floor:

```
dS/dt = I(t) - W(S) - E(S)
W(S) = baseWithdrawal * rationFactor(S) * (1 - exp(-S/kFloor))  (smooth zero-floor, kFloor = 15 AF)
E(S) = e0 * (S/S_max)^alpha * (1 - exp(-S/kFloor))
```

C-infinity logistic drought rationing trigger (zero chattering under fixed-step RK4):

```
rationFactor(S) = (1 - cut) + cut / (1 + exp(-(S - trigger) / width))
trigger = rationingTriggerLevel * S_max     (default 0.4 * 1000 = 400 AF)
width   = rationingSmoothWidth * S_max      (default 0.02 * 1000 = 20 AF)
cut     = rationingCut                       (default 0.4)

Properties:
  S >> trigger:  rationFactor -> 1.0          (no rationing)
  S = trigger:   rationFactor -> 1 - cut/2    (half rationing, 0.8)
  S << trigger:  rationFactor -> 1 - cut      (full rationing, 0.6)
```

The smooth drought-severity indicator for the `daysBelowRationing` metric uses the same logistic form centered at `rationingThreshold * S_max` (default 300 AF), eliminating discrete jumps as parameters vary:

```
belowFraction(S) = 1 / (1 + exp((S - threshold) / width))
daysBelowRationing = integral of belowFraction(S(t)) dt
```

Exact analytical steady-state equilibrium (constant mean inflow I_mean):

```
S_star = S_max * ((I_mean - W) / e0)^(1/alpha)   when 0 < I_mean - W < e0
```

Critical thresholds (monotone power-law, not fold bifurcations):

```
W_depletion = I_mean                                            (storage collapses to zero)
W_rationing = I_mean - e0 * (S_ration/S_max)^alpha             (equilibrium below rationing threshold)
```

Under unforced steady-state conditions (`seasonalAmplitude = 0`, 5000-day horizon, `dt = 0.5`), RK4 matches the analytical equilibrium (`480.75 AF`) to `< 1e-4` (measured `~2e-11 AF`). Under the default 365-day seasonal run (`seasonalAmplitude = 0.3`), the UI separately reports the 365-day seasonal transient deviation alongside the unforced steady-state validation residual. Mass balance is verified independently (~`1e-11 AF` residual) by integrating inflow, withdrawal, evaporation, and spill as separate augmented state variables, so missing water cannot hide behind a shared net-flux accumulator.

### Bike-Share Coupled Network & Critical Return Rate

Smooth physical availability factors:

```
availOut(B) = B / (B + kEmpty)              (fulfilled departures scale to 0 as B -> 0)
availIn(B)  = (C - B) / ((C - B) + kFull)   (fulfilled returns scale to 0 as B -> C)
```

Coupled heterogeneous 5-station ODE (`W[i][j]` row-stochastic origin-destination matrix, heterogeneous demand weights `d_i = baseDepartureRate * w_i`, coupling fraction `c = 0.5`):

```
dep_i(B) = d_i * availOut(B_i)
a_j(B)   = returnRate * sum_i [ c * dep_i(B) + (1 - c) * d_i ] * W[i][j]
dB_j/dt  = a_j(B) * availIn(B_j) - dep_j(B) + u_rebal_j
u_rebal_j = rebalanceRate * max(0, targetLevel * C - B_j)
```

Network-aggregate critical return rate derived from summing `dB_j/dt = 0` over all stations at service threshold `B_min` (using `sum_j W[i][j] = 1`):

```
r_crit = availOut(B_min) / (availIn(B_min) * (c * availOut(B_min) + (1 - c)))
```

At defaults (`r_crit = 0.8211`), `r_crit` is the **network-total mass-balance threshold** (`sum_j dB_j/dt = 0` at uniform `B_min = 1`): when `returnRate < r_crit`, total network inventory collapses below `B_min` and empty-station stockouts spike sharply. At `returnRate = r_crit`, individual stations still experience nonzero net drift (`dB/dt = [-0.155, +0.006, +0.097, +0.007, +0.045]` bikes/hr) because of heterogeneous demand weights and the asymmetric origin-destination transfer matrix. That per-station imbalance explains why **Targeted Rebalancing** (`+$1,258.95/day`) beats **Status Quo** (`+$1,242.46/day`) at default `returnRate = 0.85 > r_crit`, flipping cleanly to `Status Quo` only above `returnRate = 0.8614`, while `Full Fleet Expansion` (`+$1,241.98/day` at defaults) wins in low-return, high-truck-cost regions of the 2D frontier. All economics (`completedTripsPerDay`, `lostTripsPerDay`, `netBenefitPerDay` in `$/day`) are integrated from the actual 24-hour trajectory, and all three policies are real re-simulations with zero hardcoded multipliers.

## Testing

```bash
npm test
```

Runs 510 tests via `node --test` (510/510 passing), plus 263 static checks via `npm run check` (263/263 passing, 0 warnings, 0 errors). Covering:

- RK4 single-step exactness (polynomial, exponential, harmonic)
- Convergence order verification (O(h^4))
- Adaptive step-halving error control
- Erlang-C identities and known values
- Smooth availability factors (availOut, availIn)
- Reservoir equilibrium and critical thresholds
- Bike-share conservation invariants
- Bike-share departure non-zero and r_crit drain regression tests
- ER surge peakQueue > 0 and avgWaitMinutes > 0 regression tests
- Reservoir minStorage >= 0 under extreme drought regression tests
- Reservoir smooth trigger continuity: zero chattering jumps across W in [25, 45], resolution-independent flip count (steps=80 vs steps=240), C-infinity logistic ration factor verification
- RK4 vs analytical equilibrium match under unforced steady state (`seasonalAmplitude = 0`, 5000 days: `< 1e-4`, measured `~2e-11 AF`)
- Independent mass balance residual `~1e-11 AF` (separate inflow/withdrawal/evap/spill integration, catches injected discrepancies)
- Inter-station coupling perturbation test and heterogeneous 5-station trajectories
- Multi-regime scan-plus-bisection `findFlipThreshold` (two-regime ER transition at 1.4936, reservoir tipping point at W ~ 47.03, and non-vacuous bike-share flip)
- Real re-simulated policy verification (zero hardcoded multipliers)
- Tornado sensitivity rankings on recommended-policy net benefit
- 2D decision-flip frontier boundaries
- Monte Carlo determinism and clamped Acklam inverse-normal CDF LHS stability
- CSV formula-injection escaping
- JSON digest verification
- Markdown brief generation
- Scenario parameter slider definitions (3 per scenario, exact models.js parameter names, defaults in range)
- Custom parameter overrides shift outcomes, cross the decision flip thresholds cleanly (bike-share 0.8614, ER 1.4936, reservoir W ~ 47.03), and never mutate the preset defaults; Reset restores the exact baseline numbers
- Zero AI vendor names in runtime code, HTML shell, and Markdown/JSON/CSV exports, with explicit competition-required tool disclosure in README and Devpost docs
- Honest ER surge cost-minimization verdict copy (lowest daily cost with savings vs status quo)
- Unstable ER queue guards: `numDoctors = 3` (rho_base = 1) and arrivalRate >= 2 x numDoctors render "Unstable (utilization >= 1)" in the UI, Markdown brief, and JSON (null plus explicit status string), never Infinity or NaN
- Flip transition direction: "rises above" keeps the stored below-to-above order, "drops below" reverses it, so the Decision Card, summary, verdict banner, and Markdown brief agree exactly (ER 1.4936 drops below: switches from Divert Non-Emergency to Status Quo)
- Sensitivity state separation: quick payload (no paramRanges) vs full tab payload (frontier + paramRanges) stay in separate state fields; frontier Update with unknown params returns null instead of crashing; recompute uses active merged slider parameters
- WCAG AA chart label contrast: all seven `--chart-label-*` tokens score >= 4.5:1 against the chart background in both light and dark themes (computed ratios asserted in tests and in `npm run check`)
- WCAG 1.4.11 form-control border contrast: `--control-border` scores >= 3.2:1 against `--bg-primary`, `--bg-secondary`, and `--bg-tertiary` in both themes, and the token is asserted on the `.btn`, `.scenario-selector select`, `.frontier-controls select`, and `.demo-step` rules (computed ratios asserted in tests and in `npm run check`)
- Mobile touch targets: the 640px breakpoint keeps buttons, icon buttons, tabs, selects, and the range slider at >= 44px hit height (asserted in tests)
- Tie wording: top-two policies within $0.01 read "Tied: A and B (difference $0.00/day)" instead of "wins right now, leading by $0.00"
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

Claude Code, Codex, Gemini, and Mistral Vibe assisted with code architecture, implementation, test generation, and adversarial mathematical review under solo developer direction; the demo video uses synthesized narration. Every numerical solver, analytical identity, conservation residual, and policy comparison is implemented in deterministic local JavaScript and verified directly by the 510-test automated suite, 263 static compliance checks, and live browser checks.

## License

MIT License. Copyright (c) 2026 draarivpatel-ui. See LICENSE file for details.

## Competition

Built for the Global Mathematical Modeling & Innovation Challenge (GIL).
Track: Mathematical Systems & Simulation.
Core problem: Urban Bike-Share Rebalancing & Station Collapse Prevention, with contrasting presets in hospital ER surge queuing and watershed reservoir drought tipping points.
