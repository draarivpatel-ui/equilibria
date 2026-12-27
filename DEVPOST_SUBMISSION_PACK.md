# Equilibria: Devpost Submission Pack

**Competition:** Global Mathematical Modeling & Innovation Challenge (GIL)
**Track:** Mathematical Systems & Simulation
**Tagline:** Model. Test. Decide.
**Live Demo:** https://aariv.xyz/equilibria/
**Repository:** https://github.com/draarivpatel-ui/equilibria
**Video Walkthrough:** https://youtu.be/d1D5Q_lioH0

---

## Project Summary

Equilibria is a zero-dependency, offline-first mathematical modeling web application that builds working dynamical system models, tests their assumptions against closed-form analytical solutions, and derives actionable policy decisions from the evidence. It directly answers the track prompt: **"Build a working mathematical model, test its assumptions, and show what decision the evidence supports. What would change your recommendation?"**

The application implements three contrasting real-world dynamical systems, each with full analytical validation, sensitivity analysis, and a three-policy decision framework.

---

## Core Decision Problem

### Primary: Urban Bike-Share Rebalancing & Station Collapse Prevention

Inspired by the GIL featured prompt: *"What happens to a bike-share station when return rates fall?"*

**Model:** Coupled heterogeneous 5-station nonlinear ODE system where each station j tracks bike inventory B_j(t) in [0, C]. Heterogeneous station demand weights d_i = baseDepartureRate * w_i and a row-stochastic origin-destination transfer matrix W[i][j] couple rider departures at station i to inbound arrivals across stations j (perturbing station 0 measurably changes station 1's derivative). Smooth physical availability factors scale fulfilled departures to zero as B approaches 0 and fulfilled returns to zero as B approaches C. Explicit rebalancing transfers model truck dispatch. Summing the ODE balance over all five stations at uniform B_min = 1 yields the exact network-total critical return-rate threshold r_crit = 0.8211; at r = r_crit, total fleet drift sums to zero while individual asymmetric stations still gain or lose bikes (dB/dt = [-0.155, +0.006, +0.097, +0.007, +0.045] bikes/hr), which is why rebalancing remains worthwhile until r = 0.8614.

**Key Results:**
- Exact network-total critical return-rate threshold: r_crit = availOut(B_min) / (availIn(B_min) * (c * availOut(B_min) + (1 - c))) = 0.8211 (balances total fleet sum_j dB_j/dt = 0 at uniform B_min = 1; individual stations still drift due to asymmetric demand and OD flows)
- Smooth availability: availOut(B) = B/(B+kEmpty), availIn(B) = (C-B)/((C-B)+kFull)
- Distinct 5-station trajectories (Downtown Hub, Transit Center, University, Waterfront, Residential)
- Completed trips and lost trips integrated from the actual 24-hour coupled trajectory
- Parameterized economics in $/day: tripValue ($4.50), lostTripPenalty ($3.50), rebalancingCostPerBike ($2.00), truckFixedCost ($65/day), expansionDailyCost ($110/day)
- Non-vacuous policy flip across returnRate in [0.3, 1.2]: Targeted Rebalancing wins for returnRate < 0.8614 (including default 0.85 at +$1,258.95/day vs Status Quo +$1,242.46/day and Full Fleet Expansion +$1,241.98/day), flipping sharply to Status Quo above 0.8614 ($16.48/day baseline margin); Full Fleet Expansion wins in low-return, high-truck-cost regions of the 2D frontier
- Three-policy comparison: Status Quo vs. Targeted Rebalancing vs. Full Fleet Expansion, all real re-simulations with zero hardcoded multipliers
- Verified: above r_crit the network settles above about 1 bike per station instead of collapsing below it, while asymmetric stations still benefit from rebalancing; below r_crit network-wide drain spikes stockouts (emptyStationFraction up to 78.7%; at r = 0.534, Status Quo hits 67.4% empty at +$260.98/day vs Targeted Rebalancing at 0.0% empty and +$1,050.71/day)

**Decision Answer:** The recommended policy (with explicit $/day units), the Hero Decision Evidence charts with shaded regimes and r_crit marker, and the exact parameter flip threshold(s) with direction and dollar margin at stake.

### Contrasting Preset 1: Hospital ER Triage Queue Under Surge

**Model:** M/M/c queue with time-varying arrival rate (surge window) modeled as a fluid ODE. Default parameters set lambda_surge = 9.6/hr > capacity = 8.0/hr during the 4-hour surge window, while rho_base = 0.75 < 1 keeps baseline Erlang-C valid and finite. Steady-state baseline validated against exact Erlang-C formula; transient surge builds a real queue.

**Key Results:**
- Erlang-C wait probability validated against M/M/1 special case and known analytical values (baseline rho = 0.75 < 1)
- Transient surge trajectory via fluid ODE: dQ/dt = lambda(t) - mu * min(Q, c) with lambda_surge > c*mu
- Verified peakQueue > 0 and avgWaitMinutes > 0 under surge
- Three-policy comparison on unified -(waitCost + policyCost) $/day basis: Status Quo vs. Divert Non-Emergency vs. Hire Extra Staff, all real re-simulations
- Exact two-regime transition detected by scan-plus-bisection findFlipThreshold: Status Quo to Divert Non-Emergency at surgeMultiplier = 1.4936 ($121.22/day baseline margin). Hire Extra Staff puts 2 extra doctors on duty only during the 4-hour surge window (-$362.08/day), so no fake second flip appears.
- Honest cost-minimization verdict copy: because all three policies sit on a negative net benefit ($/day cost) basis, the verdict banner reads "Lowest daily cost: Divert Non-Emergency (saves $121.22/day vs Status Quo)" instead of claiming a negative number "wins right now"

### Contrasting Preset 2: Watershed Reservoir Drought Tipping Point

**Model:** Nonlinear storage-area evaporation ODE with smooth zero-floor protection and a C-infinity logistic drought rationing trigger. Storage NEVER goes negative under any parameter set. Unified simulated ODE and exact unforced analytical equilibrium.

**Key Results:**
- Exact unforced analytical equilibrium: S_star = S_max * ((I_mean - W) / e0)^(1/alpha) = 480.75 AF
- Critical thresholds (honest naming, not fold bifurcations): W_depletion = I_mean (50 AF/day), W_rationing = I_mean - e0*(S_ration/S_max)^alpha (45.07 AF/day)
- C-infinity logistic rationing trigger: `rationFactor(S) = (1 - cut) + cut / (1 + exp(-(S - trigger) / width))` centered at trigger = 400 AF with width = 20 AF. Well above 400 AF factor -> 1.0, well below -> 0.6. Zero chattering under fixed-step RK4 (dt = 0.5).
- Smooth drought-severity metric: `daysBelowRationing` uses a C-infinity logistic indicator centered at 300 AF, eliminating discrete jumps as parameters vary smoothly.
- Smooth zero-floor: withdrawal and evaporation scale to 0 as S approaches 0; S = max(0, S) clamped after every RK4 step
- Verified minStorage >= 0 even under extreme drought
- Unforced steady-state validation (seasonalAmplitude = 0, 5000-day horizon, dt = 0.5) matches analytical equilibrium to < 1e-4 (measured ~2e-11 AF), reported separately from the 365-day seasonal transient deviation
- Independent mass balance residual ~1e-11 AF via separate inflow/withdrawal/evaporation/spill integration (catches injected discrepancies)
- Genuine policy tipping point at W ~ 47.03 AF/day (Status Quo to Trigger-Based Rationing); at defaults Status Quo wins (~$5.77M/year vs ~$5.61M/year)
- Continuity verified: `rationNetValue - sqNetValue` scanned at 240+ points across W in [25, 45] with zero discontinuous jumps; flip count resolution-independent (identical at steps=80 and steps=240)
- Three-policy comparison in $/year: Status Quo vs. Trigger-Based Rationing vs. Demand Management + Recycling, all real re-simulations. With default parameters, Status Quo wins (~$5.77M/year vs Trigger-Based Rationing ~$5.61M/year), with a genuine tipping-point flip to Trigger-Based Rationing at W ~ 47.03 AF/day.

---

## Judging Rubric Alignment

### 1. Mathematical Reasoning & Correctness (30%)

- **RK4 integrator:** Classical 4th-order Runge-Kutta with adaptive step-halving and Richardson error estimation. Convergence order verified at approximately 4.00 across three test problems (exponential decay, logistic growth, harmonic oscillator).
- **Analytical validation:** Every numerical result is checked against closed-form solutions. Erlang-C validated against M/M/1 identity and known values. Unforced steady-state reservoir equilibrium (seasonalAmplitude = 0, 5000-day horizon, dt = 0.5) matches RK4 to < 1e-4 (measured ~2e-11 AF). Conservation invariants verified by independent flux integration (reservoir mass balance: ~1e-11 AF via separate inflow/withdrawal/evap/spill totals; harmonic oscillator energy drift: ~2.07e-14).
- **Critical threshold analysis:** Depletion and rationing thresholds computed analytically from the exact same ODE that is simulated, verified numerically.
- **Queueing theory:** Exact Erlang-C formula with Little's Law consistency checks. Baseline (rho < 1) and transient surge (lambda > capacity) clearly separated.

### 2. Validation & Sensitivity Analysis (25%)

- **Live validation dashboard:** Shows L-infinity error (< 1e-8), convergence order (~4.00), and conservation residuals in real time.
- **Tornado sensitivity:** One-at-a-time parameter variation ranked by swing on the recommended-policy net benefit (`recommendation.netBenefit`).
- **2D decision-flip frontier:** Grid sweep over two uncertain parameters with heatmap showing exact policy boundary curves.
- **Multi-transition flip detection:** Fine scan plus bisection boundary refinement detects every transition across 3+ policies and non-monotone regimes.
- **Monte Carlo stability:** Latin Hypercube sampling with seeded Mulberry32 PRNG (zero unseeded Math.random) and clamped Acklam inverse-normal CDF for normal marginals. Produces 5th/50th/95th percentile bands and recommendation flip probability.
- **Assumption stress tests:** Full analytical validation suite with 8 test categories.

### 3. Problem Formulation & Methodology (20%)

- **Clean equation rendering:** All mathematics displayed with unicode/HTML (no MathJax, no KaTeX, no external CDNs).
- **Explicit assumptions panel:** Each model documents its assumptions and limitations.
- **Three concrete policy options per scenario:** Each with description, net benefit, and cost.
- **Methodology tab:** Detailed explanation of RK4, Erlang-C, bifurcation analysis, and sensitivity methods.

### 4. Insight & Practical Relevance (15%)

- **Decision Card at top:** Recommended Policy, Expected Net Benefit (with explicit $/day or $/year units), Decision Stability %, and structured Flip Threshold(s) with parameter name, units, direction, policy transitions, and dollar margin at stake.
- **Live Scenario Parameters sliders:** Three continuous per-scenario parameters right on the Decision tab (bike-share: return rate, base departure rate, coupling strength; ER surge: surge multiplier, base arrival rate, staffing capacity; reservoir: mean inflow, base withdrawal, drought evaporation) with explicit labels, exact-unit live readouts, keyboard accessibility, and a Reset defaults button. Moving any slider immediately recomputes the simulation, verdict banner, flip thresholds, decision card, charts, and exports without mutating the preset defaults, so Reset restores the exact baselines (r_crit = 0.8211, S_star = 480.75 AF, lambda_surge = 9.6/hr, rho_base = 0.75).
- **Hero Decision Evidence charts:** Publication-grade SVG charts right on the Decision Tab showing station collapse vs return rate (`r_crit` marker and shaded collapse regime) and policy net benefit frontiers with shaded winning-policy regimes.
- **Actionable output:** Each scenario produces a specific, quantified recommendation.
- **What-would-change analysis:** The 2D frontier and flip threshold directly answer "What would change your recommendation?"

### 5. Communication & Reproducibility (10%)

- **High-contrast scientific UI:** Light/dark toggle, responsive SVG charts with viewBox.
- **Zero external dependencies:** No CDNs, no external fonts, no unseeded Math.random.
- **Offline-first:** Service worker with prefix-scoped cache cleanup (equilibria-v10).
- **3-step Show me walkthrough:** Interactive spotlight tour of the bike-share decision, reservoir tipping point, and RK4 convergence validation. Closing the tour restores the visitor's exact slider overrides.
- **WCAG AA chart labels:** Every chart text label resolves through dedicated per-theme tokens verified at >= 4.5:1 contrast against the chart background in both light and dark themes (raw series colors are used for lines and swatches only).
- **WCAG 1.4.11 form-control borders:** Every interactive control boundary (selects, buttons, clickable demo cards, slider thumb) resolves through a dedicated `--control-border` token verified at >= 3.2:1 against all background surfaces in both themes, and mobile touch targets stay >= 44px tall at the 640px breakpoint.
- **Honest edge-case copy:** Unstable queues (utilization >= 1) render "Unstable (utilization >= 1)" in the Key Metrics card, Markdown brief, and JSON export instead of Infinity; tied policies read "Tied: A and B (difference $0.00/day)"; flip transitions agree exactly across the verdict banner, Decision Card, summary, and exports.
- **Reproducible exports:** CSV (with formula-injection escaping), JSON (with FNV-1a verification digest), and auto-generated Markdown Decision Evidence Brief.
- **Comprehensive test suite:** 510 tests via node --test (510/510 passing), plus 263 static checks via npm run check (263/263 passing, 0 warnings, 0 errors).
- **Automated compliance checks:** npm run check validates syntax, zero external URLs, zero unseeded Math.random, zero personal paths, zero em/en dashes, and more.

---

## Technical Highlights

### Zero-Dependency Architecture

- No npm dependencies (package.json has empty dependencies)
- No external URLs or CDNs at runtime
- No unseeded Math.random anywhere (seeded Mulberry32 PRNG for all randomness)
- No canvas (all charts are responsive SVG with viewBox)
- No external math rendering (clean unicode/HTML equations)

### Numerical Rigor

| Test | Expected | Achieved |
|------|----------|----------|
| RK4 convergence order | 4.0 | ~4.00 |
| Exponential decay L-inf error | < 1e-8 | < 1e-10 |
| Erlang-C M/M/1 identity | exact | < 1e-10 error |
| Bike-share conservation | exact | < 1e-10 residual |
| Reservoir mass balance (independent flux integration) | < 1e-8 | ~1e-11 |
| Reservoir RK4 vs analytical eq. (seasonalAmplitude=0, 5000d) | < 1e-4 | ~2e-11 |
| Reservoir minStorage under extreme drought | >= 0 | >= 0 (verified) |
| ER surge peakQueue under lambda > capacity | > 0 | > 0 (verified) |
| Bike-share departures non-zero | > 0 | > 0 (verified) |
| Bike-share r_crit drain behavior | emptyFraction > 0 below r_crit | verified |

### Deterministic Reproducibility

- All Monte Carlo sampling uses seeded Mulberry32 PRNG
- Latin Hypercube sampling is deterministic given a seed
- JSON export includes FNV-1a hash for tamper detection
- Same inputs always produce identical outputs

---

## How to Run

```bash
# Run the test suite (510 tests)
npm test

# Run compliance checks
npm run check

# Serve the application
python3 -m http.server 8000
# Open http://localhost:8000
```

No build step. No npm install required. Zero dependencies.

---

## File Manifest

| File | Purpose |
|------|---------|
| index.html | Application shell with all tabs and panels |
| sw.js | Service worker for offline-first caching (equilibria-v10) |
| src/engine/ode.js | RK4 integrator with adaptive step-halving |
| src/engine/models.js | Three dynamical system models |
| src/engine/sensitivity.js | Tornado, frontier, Monte Carlo, validation |
| src/engine/export.js | CSV, JSON, Markdown export |
| src/ui/app.js | Main application controller |
| src/ui/charts.js | SVG chart library (line, tornado, heatmap, band) |
| src/ui/verdict.js | One-sentence verdict banner builder |
| src/ui/walkthrough.js | 3-step Show me spotlight walkthrough |
| src/ui/params.js | Scenario parameter slider definitions |
| src/ui/format.js | Number, currency, and flip-transition formatters |
| src/ui/chart-contrast.js | WCAG contrast math and chart label token map |
| src/ui/sensitivity-panel.js | Quick vs full sensitivity payload computation |
| src/ui/styles.css | Light/dark theme styles |
| tests/ode.test.js | RK4, convergence, adaptive tests |
| tests/models.test.js | Model correctness tests |
| tests/sensitivity.test.js | Sensitivity and validation tests |
| tests/export.test.js | Export format tests |
| tests/verdict.test.js | Verdict banner and UX shell tests |
| tests/scenario-params.test.js | Slider overrides, vendor scrub, ER cost verdict tests |
| tests/v6-review-fixes.test.js | Unstable-queue guards, flip direction, sensitivity state separation, chart contrast, tie wording |
| tests/v7-accessibility-fixes.test.js | Control-border contrast, 44px mobile touch targets, v7 version sync |
| tests/v9-release-fixes.test.js | Part B human-copy guards (no double-dollar, camelCase, arrows, residual on Decision view) |
| tests/integration.test.js | End-to-end and compliance tests |
| tests/sw-contract.test.js | Service worker lifecycle and shared-origin contract tests |
| scripts/check.js | Compliance validation script (263 checks) |

---

## AI Disclosure

Claude Code, Codex, Gemini, and Mistral Vibe assisted with code architecture, implementation, test generation, and adversarial mathematical review under solo developer direction; the demo video uses synthesized narration. Every numerical solver, analytical identity, conservation residual, and policy comparison runs deterministically in local JavaScript and is verified directly by the 510-test automated suite, 263 static compliance checks, and live browser checks.

---

## License

MIT License. Copyright (c) 2026 draarivpatel-ui.

---

## Contact

Live Demo: https://aariv.xyz/equilibria/
Project repository: https://github.com/draarivpatel-ui/equilibria
Video Walkthrough: https://youtu.be/d1D5Q_lioH0
Developer: draarivpatel-ui
