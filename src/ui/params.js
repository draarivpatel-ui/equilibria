/**
 * Equilibria Scenario Parameter Sliders
 * Pure data and formatting helpers for the live Decision-tab parameter
 * sliders ("What flips the recommendation?"). Zero dependencies.
 * No DOM access, so this module is unit-testable in Node.
 */

/**
 * Three meaningful continuous parameters per scenario, verified against
 * the exact parameter names in src/engine/models.js.
 *
 * Each definition: param (models.js key), label, min, max, step, units, digits.
 */
export const SLIDER_DEFS = {
  'bike-share': [
    { param: 'returnRate', label: 'Return rate (r)', min: 0.3, max: 1.2, step: 0.01, units: 'return ratio', digits: 2 },
    { param: 'baseDepartureRate', label: 'Base departure rate', min: 2.0, max: 5.0, step: 0.1, units: 'departures/hr/station', digits: 1 },
    { param: 'couplingStrength', label: 'Coupling strength (c)', min: 0.0, max: 1.0, step: 0.05, units: 'coupling fraction', digits: 2 },
  ],
  'er-surge': [
    { param: 'surgeMultiplier', label: 'Surge multiplier', min: 1.0, max: 3.0, step: 0.05, units: 'x baseline', digits: 2 },
    { param: 'baseArrivalRate', label: 'Base arrival rate', min: 4.0, max: 10.0, step: 0.5, units: 'patients/hr', digits: 1 },
    { param: 'numDoctors', label: 'Staffing capacity', min: 3, max: 8, step: 1, units: 'doctors', digits: 0 },
  ],
  'reservoir': [
    { param: 'baseInflow', label: 'Mean inflow (I)', min: 30, max: 70, step: 1, units: 'AF/day', digits: 0 },
    { param: 'baseWithdrawal', label: 'Base withdrawal (W)', min: 10, max: 70, step: 1, units: 'AF/day', digits: 0 },
    { param: 'evapCoeff', label: 'Drought evaporation (e0)', min: 15, max: 45, step: 1, units: 'AF/day', digits: 0 },
  ],
};

/**
 * Format a slider value with the definition's fixed digit count.
 */
export function formatSliderValue(def, value) {
  const v = Number(value);
  if (!isFinite(v)) return String(value);
  return v.toFixed(def.digits);
}

/**
 * Full readout string with exact units, e.g. "0.85 return ratio".
 */
export function sliderReadout(def, value) {
  return `${formatSliderValue(def, value)} ${def.units}`;
}
