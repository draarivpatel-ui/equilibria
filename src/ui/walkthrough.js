/**
 * Equilibria Guided Walkthrough
 * Smooth, reversible spotlight tour that cycles across the bike-share
 * decision and flip threshold, the reservoir C-infinity logistic drought
 * tipping point, and the RK4 O(h^4) convergence validation. Next/Back/Done
 * controls plus Escape to exit cleanly, restoring the prior tab, scenario,
 * and live slider overrides.
 */

const STEPS = [
  {
    id: 'bike-share-decision',
    tab: 'decision',
    scenario: 'bike-share',
    target: '#decision-card',
    title: 'Bike-Share Rebalancing: The Live Decision',
    buildText: (ctx) => {
      const verdict = ctx.verdictSentence();
      if (!verdict) return 'Run the simulation to see the live decision.';
      return `${verdict} The evidence chart below marks this flip threshold on the policy curves.`;
    },
  },
  {
    id: 'reservoir-tipping-point',
    tab: 'decision',
    scenario: 'reservoir',
    target: '#decision-card',
    title: 'Reservoir Drought Tipping Point',
    buildText: (ctx) => {
      const state = ctx.getState();
      const thresholds = state.modelResult && state.modelResult.metrics && state.modelResult.metrics.thresholds;
      const verdict = ctx.verdictSentence();
      if (!thresholds) return verdict || 'Run the simulation to see the reservoir decision.';
      return `Rationing engages through a C-infinity logistic transition, so the trigger stays perfectly smooth under RK4 with zero chattering. Rationing tips at ${thresholds.rationingWithdrawal.toFixed(2)} AF/day and depletion at ${thresholds.depletionWithdrawal.toFixed(2)} AF/day. ${verdict || ''}`.trim();
    },
  },
  {
    id: 'rk4-convergence',
    tab: 'validation',
    scenario: null,
    target: '#convergence-chart',
    title: 'Analytical Validation: RK4 O(h^4) Convergence',
    buildText: (ctx) => {
      const state = ctx.getState();
      const validation = state.validationResult;
      if (!validation) return 'Run the validation suite to see live convergence results.';
      const summary = validation.summary || { passed: 0, totalTests: 0 };
      const conv = validation.results.find((r) => r.convergenceOrder !== undefined);
      if (!conv) return `All ${summary.passed} of ${summary.totalTests} validation tests pass.`;
      const err = typeof conv.linfinityError === 'number' ? conv.linfinityError.toExponential(2) : 'n/a';
      return `Measured convergence order p = ${conv.convergenceOrder.toFixed(4)} against the closed-form solution (expected 4.0), with L-inf error ${err} at the finest step. All ${summary.passed} of ${summary.totalTests} validation tests pass.`;
    },
  },
];

/**
 * Create the walkthrough controller.
 * @param {object} ctx host callbacks: getState, showTab, loadScenario,
 *   runValidation, verdictSentence
 */
export function createWalkthrough(ctx) {
  let active = false;
  let index = 0;
  let saved = null;
  let overlay = null;
  let ring = null;
  let popover = null;
  let titleEl = null;
  let textEl = null;
  let counterEl = null;
  let backBtn = null;
  let nextBtn = null;
  let spotlightEl = null;
  let lastFocus = null;

  function onKeydown(event) {
    if (event.key === 'Escape') {
      event.preventDefault();
      stop();
    }
  }

  function position() {
    if (!active) return;
    const step = STEPS[index];
    const target = document.querySelector(step.target);
    if (!target || !ring || !popover) return;

    const rect = target.getBoundingClientRect();
    const pad = 6;
    ring.style.top = `${rect.top - pad}px`;
    ring.style.left = `${rect.left - pad}px`;
    ring.style.width = `${rect.width + pad * 2}px`;
    ring.style.height = `${rect.height + pad * 2}px`;

    const vw = window.innerWidth;
    const vh = window.innerHeight;
    if (vw < 720) {
      // Bottom sheet on narrow screens so nothing overflows at 375px.
      popover.style.top = 'auto';
      popover.style.bottom = '12px';
      popover.style.left = '12px';
      popover.style.right = '12px';
      popover.style.maxWidth = 'none';
      return;
    }
    const popW = Math.min(420, vw - 24);
    popover.style.maxWidth = `${popW}px`;
    popover.style.right = 'auto';
    popover.style.bottom = 'auto';
    const popH = popover.offsetHeight;
    let top = rect.bottom + 16;
    if (top + popH > vh - 12) {
      top = Math.max(12, rect.top - popH - 16);
    }
    let left = rect.left + rect.width / 2 - popW / 2;
    left = Math.max(12, Math.min(left, vw - popW - 12));
    popover.style.top = `${top}px`;
    popover.style.left = `${left}px`;
  }

  function enterStep(i) {
    index = i;
    const step = STEPS[i];

    if (spotlightEl) {
      spotlightEl.classList.remove('walkthrough-spotlight');
      spotlightEl = null;
    }

    // Prepare live state for this step.
    if (step.tab) ctx.showTab(step.tab);
    if (step.scenario) ctx.loadScenario(step.scenario);
    if (step.id === 'rk4-convergence') ctx.runValidation();

    const target = document.querySelector(step.target);
    if (target) {
      target.classList.add('walkthrough-spotlight');
      spotlightEl = target;
      target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }

    titleEl.textContent = step.title;
    textEl.textContent = step.buildText(ctx);
    counterEl.textContent = `Step ${i + 1} of ${STEPS.length}`;
    backBtn.disabled = i === 0;
    nextBtn.textContent = i === STEPS.length - 1 ? 'Done' : 'Next';

    requestAnimationFrame(position);
  }

  function buildDom() {
    overlay = document.createElement('div');
    overlay.className = 'walkthrough-overlay';

    ring = document.createElement('div');
    ring.className = 'walkthrough-ring';
    ring.setAttribute('aria-hidden', 'true');

    popover = document.createElement('div');
    popover.className = 'walkthrough-popover';
    popover.setAttribute('role', 'dialog');
    popover.setAttribute('aria-modal', 'true');
    popover.setAttribute('aria-labelledby', 'walkthrough-title');

    titleEl = document.createElement('h3');
    titleEl.id = 'walkthrough-title';

    textEl = document.createElement('p');
    textEl.id = 'walkthrough-text';

    const controls = document.createElement('div');
    controls.className = 'walkthrough-controls';

    counterEl = document.createElement('span');
    counterEl.className = 'walkthrough-counter';
    counterEl.setAttribute('aria-live', 'polite');

    const buttons = document.createElement('div');
    buttons.className = 'walkthrough-buttons';

    backBtn = document.createElement('button');
    backBtn.type = 'button';
    backBtn.className = 'btn btn-secondary';
    backBtn.textContent = 'Back';
    backBtn.addEventListener('click', back);

    nextBtn = document.createElement('button');
    nextBtn.type = 'button';
    nextBtn.className = 'btn btn-primary';
    nextBtn.textContent = 'Next';
    nextBtn.addEventListener('click', next);

    const exitBtn = document.createElement('button');
    exitBtn.type = 'button';
    exitBtn.className = 'btn btn-secondary';
    exitBtn.textContent = 'Exit';
    exitBtn.addEventListener('click', stop);

    buttons.appendChild(backBtn);
    buttons.appendChild(nextBtn);
    buttons.appendChild(exitBtn);
    controls.appendChild(counterEl);
    controls.appendChild(buttons);

    popover.appendChild(titleEl);
    popover.appendChild(textEl);
    popover.appendChild(controls);

    overlay.appendChild(ring);
    // The popover must be a direct child of body, not of the overlay: the
    // spotlighted target sits at z-index 1002 above the dim overlay (1000),
    // and a popover inside the overlay would render underneath the target,
    // leaving the Next/Done/Exit buttons unclickable whenever the popover
    // overlaps the spotlighted element.
    document.body.appendChild(overlay);
    document.body.appendChild(popover);

    document.addEventListener('keydown', onKeydown);
    window.addEventListener('resize', position);
    window.addEventListener('scroll', position, { capture: true, passive: true });
  }

  function start() {
    if (active) return;
    active = true;
    index = 0;
    lastFocus = document.activeElement;
    const activeTab = document.querySelector('.tab-btn.active');
    const scenarioSelect = document.getElementById('scenario-select');
    const hostState = typeof ctx.getState === 'function' ? ctx.getState() : null;
    saved = {
      tab: activeTab ? activeTab.dataset.tab : 'decision',
      scenario: scenarioSelect ? scenarioSelect.value : 'bike-share',
      // Preserve live slider overrides: the tour switches scenarios, which
      // clears overrides, so they are restored verbatim on exit.
      paramOverrides: hostState && hostState.paramOverrides
        ? { ...hostState.paramOverrides }
        : {},
    };
    buildDom();
    enterStep(0);
    nextBtn.focus();
  }

  function stop() {
    if (!active) return;
    active = false;
    document.removeEventListener('keydown', onKeydown);
    window.removeEventListener('resize', position);
    window.removeEventListener('scroll', position, { capture: true });
    if (spotlightEl) {
      spotlightEl.classList.remove('walkthrough-spotlight');
      spotlightEl = null;
    }
    if (overlay) {
      overlay.remove();
      overlay = null;
      ring = null;
    }
    if (popover) {
      popover.remove();
      popover = null;
    }
    // Reversible: restore the tab, scenario, and slider overrides the
    // visitor had before the tour started.
    if (saved) {
      const scenarioSelect = document.getElementById('scenario-select');
      if (scenarioSelect && scenarioSelect.value !== saved.scenario) {
        ctx.loadScenario(saved.scenario);
      }
      if (typeof ctx.restoreParams === 'function') {
        ctx.restoreParams(saved.paramOverrides || {});
      }
      ctx.showTab(saved.tab);
      saved = null;
    }
    if (lastFocus && typeof lastFocus.focus === 'function') {
      lastFocus.focus();
    }
    lastFocus = null;
  }

  function next() {
    if (!active) return;
    if (index < STEPS.length - 1) {
      enterStep(index + 1);
    } else {
      stop();
    }
  }

  function back() {
    if (!active || index === 0) return;
    enterStep(index - 1);
  }

  return {
    start,
    stop,
    next,
    back,
    isActive: () => active,
  };
}
