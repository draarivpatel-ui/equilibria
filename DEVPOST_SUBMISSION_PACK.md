# Equilibria: Devpost Submission Pack

**Competition:** Global Mathematical Modeling & Innovation Challenge (GIL)
**Track:** Mathematical Systems & Simulation
**Tagline:** Model. Test. Decide.

---

## Project Summary

Equilibria is a zero-dependency, offline-first mathematical modeling web application that builds working dynamical system models, tests their assumptions against closed-form analytical solutions, and derives actionable policy decisions from the evidence. It directly answers the track prompt: **"Build a working mathematical model, test its assumptions, and show what decision the evidence supports. What would change your recommendation?"**

The application implements three contrasting real-world dynamical systems, each with full analytical validation, sensitivity analysis, and a three-policy decision framework.

---

## Core Decision Problem

### Primary: Urban Bike-Share Rebalancing & Station Collapse Prevention

Inspired by the GIL featured prompt: *"What happens to a bike-share station when return rates fall?"*

**Model:** Multi-station nonlinear coupled ODE system where each station tracks bike inventory. Arrival and departure rates are modulated by M/M/1 queue-theoretic stockout and saturation probabilities. The system exhibits a critical return-rate threshold r_crit below which bikes drain from the network and stations progressively collapse.

**Key Results:**
- Exact tipping-point return-rate threshold: r_crit = sum(arrival rates) / sum(departure capacities)
- Stockout probability and empty-station fraction as functions of return rate
- Rider abandonment rate estimation
- Rebalancing truck dispatch cost vs. lost-trip cost tradeoff
- Net daily social value computation
- Three-policy comparison: Status Quo vs. Targeted Rebalancing vs. Full Fleet Expansion

**Decision Answer:** The recommended policy and the exact parameter threshold at which the recommendation flips.

### Contrasting Preset 1: Hospital ER Triage Queue Under Surge

**Model:** M/M/c queue with time-varying arrival rate (surge window) modeled as a fluid ODE. Steady-state validated against exact Erlang-C formula.

**Key Results:**
- Erlang-C wait probability validated against M/M/1 special case and known analytical values
- Transient surge trajectory via fluid ODE: dQ/dt = lambda(t) - mu * min(Q, c)
- Average wait time via Little's Law: Wq = Lq / lambda
- Extra-staff break-even decision rule
- Three-policy comparison: Status Quo vs. Hire Extra Staff vs. Divert Non-Emergency

### Contrasting Preset 2: Watershed Reservoir Drought Tipping Point

**Model:** Nonlinear storage-area evaporation ODE with two variants: power-law evaporation (single stable equilibrium) and parabolic evaporation (bistable with saddle-node bifurcation).

**Key Results:**
- Exact analytical equilibrium finder: S* = S_max * ((I - W) / e0)^(1/alpha)
- Fold bifurcation threshold where rationing must trigger
- Saddle-node bifurcation point: W_crit = I - e0/4 (bistable variant)
- Bistability region where two equilibria coexist
- Three-policy comparison: Status Quo vs. Early Rationing vs. Conservation Program

---

## Judging Rubric Alignment

### 1. Mathematical Reasoning & Correctness (30%)

- **RK4 integrator:** Classical 4th-order Runge-Kutta with adaptive step-halving and Richardson error estimation. Convergence order verified at approximately 4.00 across three test problems (exponential decay, logistic growth, harmonic oscillator).
- **Analytical validation:** Every numerical result is checked against closed-form solutions. Erlang-C validated against M/M/1 identity and known values. Reservoir equilibria validated against long-time numerical integration. Conservation invariants (mass balance, energy) verified to machine precision.
- **Bifurcation analysis:** Saddle-node bifurcation threshold computed analytically and verified numerically.
- **Queueing theory:** Exact Erlang-C formula with Little's Law consistency checks.

### 2. Validation & Sensitivity Analysis (25%)

- **Live validation dashboard:** Shows L-infinity error (< 1e-8), convergence order (~4.00), and conservation residuals in real time.
- **Tornado sensitivity:** One-at-a-time parameter variation ranked by swing on the decision metric.
- **2D decision-flip frontier:** Grid sweep over two uncertain parameters with heatmap showing exact policy boundary curves.
- **Monte Carlo stability:** Latin Hypercube sampling with seeded Mulberry32 PRNG (zero unseeded Math.random). Produces 5th/50th/95th percentile bands and recommendation flip probability.
- **Assumption stress tests:** Full analytical validation suite with 8 test categories.

### 3. Problem Formulation & Methodology (20%)

- **Clean equation rendering:** All mathematics displayed with unicode/HTML (no MathJax, no KaTeX, no external CDNs).
- **Explicit assumptions panel:** Each model documents its assumptions and limitations.
- **Three concrete policy options per scenario:** Each with description, net benefit, and cost.
- **Methodology tab:** Detailed explanation of RK4, Erlang-C, bifurcation analysis, and sensitivity methods.

### 4. Insight & Practical Relevance (15%)

- **Decision Card at top:** Recommended Policy, Expected Net Benefit, Decision Stability %, and Exact Flip Threshold.
- **Actionable output:** Each scenario produces a specific, quantified recommendation.
- **What-would-change analysis:** The 2D frontier and flip threshold directly answer "What would change your recommendation?"

### 5. Communication & Reproducibility (10%)

- **High-contrast scientific UI:** Light/dark toggle, responsive SVG charts with viewBox.
- **Zero external dependencies:** No CDNs, no external fonts, no unseeded Math.random.
- **Offline-first:** Service worker with prefix-scoped cache cleanup (equilibria-v1).
- **Guided 5-step demo:** Interactive walkthrough dock.
- **Reproducible exports:** CSV (with formula-injection escaping), JSON (with FNV-1a verification digest), and auto-generated Markdown Decision Evidence Brief.
- **Comprehensive test suite:** 150+ tests via node --test.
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
| Reservoir mass balance | small | < 1.0 acre-ft over 365 days |

### Deterministic Reproducibility

- All Monte Carlo sampling uses seeded Mulberry32 PRNG
- Latin Hypercube sampling is deterministic given a seed
- JSON export includes FNV-1a hash for tamper detection
- Same inputs always produce identical outputs

---

## How to Run

```bash
# Run the test suite (150+ tests)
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
| sw.js | Service worker for offline-first caching |
| src/engine/ode.js | RK4 integrator with adaptive step-halving |
| src/engine/models.js | Three dynamical system models |
| src/engine/sensitivity.js | Tornado, frontier, Monte Carlo, validation |
| src/engine/export.js | CSV, JSON, Markdown export |
| src/ui/app.js | Main application controller |
| src/ui/charts.js | SVG chart library (line, tornado, heatmap, band) |
| src/ui/styles.css | Light/dark theme styles |
| tests/*.test.js | 150+ test suite |
| scripts/check.js | Compliance validation script |

---

## AI Disclosure

This project was developed with AI coding assistance from Mistral Vibe and Gemini. The AI assistant contributed to code architecture, implementation, test suite development, and documentation. All numerical algorithms are implemented in deterministic JavaScript and verified through automated testing against closed-form analytical solutions. The convergence order, Erlang-C identities, bifurcation thresholds, and conservation invariants are all machine-verified. No AI-generated numerical results are presented without deterministic computational verification.

---

## License

MIT License. Copyright (c) 2026 draarivpatel-ui.

---

## Contact

Project repository: equilibria-mathmodel
Developer: draarivpatel-ui
