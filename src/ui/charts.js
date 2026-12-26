/**
 * Equilibria SVG Chart Library
 * Responsive SVG charts with viewBox. Zero dependencies. Zero canvas.
 * All charts use viewBox for proper scaling at any resolution.
 */

import { labelTokenForColor, pickOnColorText } from './chart-contrast.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * Create an SVG element with attributes.
 */
function svgEl(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, v);
  }
  return el;
}

/**
 * Get CSS variable value from computed style.
 */
function cssVar(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

/**
 * Resolve a WCAG AA text color for a label associated with a raw series
 * color. Maps the series color to its dedicated --chart-label-* token
 * (verified >= 4.5:1 against the chart background in both themes) and
 * falls back to the neutral label token, then the provided fallback.
 * Raw series colors are never used directly for small text.
 */
function labelFill(color, fallback) {
  const token = labelTokenForColor(color);
  if (token) {
    const value = cssVar(token);
    if (value) return value;
  }
  const neutral = cssVar('--chart-label-neutral');
  if (neutral) return neutral;
  return fallback;
}

/**
 * Format a number for axis labels.
 */
function formatAxisLabel(v) {
  if (Math.abs(v) >= 1e6) return (v / 1e6).toFixed(1) + 'M';
  if (Math.abs(v) >= 1e3) return (v / 1e3).toFixed(1) + 'k';
  if (Math.abs(v) < 0.01 && v !== 0) return v.toExponential(1);
  if (Number.isInteger(v)) return String(v);
  return v.toFixed(2);
}

// ============================================================================
// LINE CHART
// ============================================================================

/**
 * Render a multi-series line chart.
 * @param {HTMLElement} container - target element
 * @param {object} config - { series: [{name, data: [{x, y}], color}], xLabel, yLabel, title }
 */
export function renderLineChart(container, config) {
  const { series, xLabel = '', yLabel = '', title = '' } = config;
  const width = 800;
  const height = 400;
  const margin = { top: 40, right: 30, bottom: 60, left: 70 };
  const innerW = width - margin.left - margin.right;
  const innerH = height - margin.top - margin.bottom;

  // Compute domains
  let xMin = Infinity, xMax = -Infinity, yMin = Infinity, yMax = -Infinity;
  for (const s of series) {
    for (const d of s.data) {
      if (d.x < xMin) xMin = d.x;
      if (d.x > xMax) xMax = d.x;
      if (d.y < yMin) yMin = d.y;
      if (d.y > yMax) yMax = d.y;
    }
  }
  if (yMin === yMax) { yMin -= 1; yMax += 1; }
  const yPad = (yMax - yMin) * 0.05;
  yMin -= yPad;
  yMax += yPad;

  const xScale = (x) => margin.left + ((x - xMin) / (xMax - xMin)) * innerW;
  const yScale = (y) => margin.top + innerH - ((y - yMin) / (yMax - yMin)) * innerH;

  const svg = svgEl('svg', {
    viewBox: `0 0 ${width} ${height}`,
    preserveAspectRatio: 'xMidYMid meet',
    role: 'img',
    'aria-label': title || 'Line chart',
  });

  const gridColor = cssVar('--chart-grid') || '#334155';
  const axisColor = cssVar('--chart-axis') || '#64748b';
  const textColor = cssVar('--text-secondary') || '#94a3b8';

  // Grid lines
  const numYTicks = 6;
  for (let i = 0; i <= numYTicks; i++) {
    const yVal = yMin + (yMax - yMin) * i / numYTicks;
    const yPos = yScale(yVal);
    svg.appendChild(svgEl('line', {
      x1: margin.left, y1: yPos, x2: width - margin.right, y2: yPos,
      stroke: gridColor, 'stroke-width': 1, 'stroke-dasharray': '4,4',
    }));
    const label = svgEl('text', {
      x: margin.left - 10, y: yPos + 4,
      'text-anchor': 'end', fill: textColor, 'font-size': 12,
    });
    label.textContent = formatAxisLabel(yVal);
    svg.appendChild(label);
  }

  const numXTicks = 8;
  for (let i = 0; i <= numXTicks; i++) {
    const xVal = xMin + (xMax - xMin) * i / numXTicks;
    const xPos = xScale(xVal);
    svg.appendChild(svgEl('line', {
      x1: xPos, y1: margin.top, x2: xPos, y2: height - margin.bottom,
      stroke: gridColor, 'stroke-width': 1, 'stroke-dasharray': '4,4',
    }));
    const label = svgEl('text', {
      x: xPos, y: height - margin.bottom + 20,
      'text-anchor': 'middle', fill: textColor, 'font-size': 12,
    });
    label.textContent = formatAxisLabel(xVal);
    svg.appendChild(label);
  }

  // Axes
  svg.appendChild(svgEl('line', {
    x1: margin.left, y1: height - margin.bottom,
    x2: width - margin.right, y2: height - margin.bottom,
    stroke: axisColor, 'stroke-width': 2,
  }));
  svg.appendChild(svgEl('line', {
    x1: margin.left, y1: margin.top,
    x2: margin.left, y2: height - margin.bottom,
    stroke: axisColor, 'stroke-width': 2,
  }));

  // Axis labels
  if (xLabel) {
    const xl = svgEl('text', {
      x: width / 2, y: height - 10,
      'text-anchor': 'middle', fill: textColor, 'font-size': 13, 'font-weight': 500,
    });
    xl.textContent = xLabel;
    svg.appendChild(xl);
  }
  if (yLabel) {
    const yl = svgEl('text', {
      x: 20, y: height / 2,
      'text-anchor': 'middle', fill: textColor, 'font-size': 13, 'font-weight': 500,
      transform: `rotate(-90, 20, ${height / 2})`,
    });
    yl.textContent = yLabel;
    svg.appendChild(yl);
  }

  // Title
  if (title) {
    const t = svgEl('text', {
      x: width / 2, y: 20,
      'text-anchor': 'middle', fill: textColor, 'font-size': 14, 'font-weight': 600,
    });
    t.textContent = title;
    svg.appendChild(t);
  }

  // Data lines
  const defaultColors = ['#3b82f6', '#22c55e', '#f59e0b', '#ef4444', '#8b5cf6', '#ec4899'];
  series.forEach((s, idx) => {
    const color = s.color || defaultColors[idx % defaultColors.length];
    const points = s.data.map(d => `${xScale(d.x)},${yScale(d.y)}`).join(' ');
    svg.appendChild(svgEl('polyline', {
      points,
      fill: 'none',
      stroke: color,
      'stroke-width': 2,
      'stroke-linejoin': 'round',
      'stroke-linecap': 'round',
    }));
  });

  // Legend
  if (series.length > 1) {
    const legendY = height - 5;
    let legendX = margin.left;
    series.forEach((s, idx) => {
      const color = s.color || defaultColors[idx % defaultColors.length];
      svg.appendChild(svgEl('rect', {
        x: legendX, y: legendY - 10, width: 12, height: 12,
        fill: color, rx: 2,
      }));
      const label = svgEl('text', {
        x: legendX + 18, y: legendY,
        fill: textColor, 'font-size': 11,
      });
      label.textContent = s.name;
      svg.appendChild(label);
      legendX += 18 + s.name.length * 7 + 20;
    });
  }

  container.innerHTML = '';
  container.appendChild(svg);
}

// ============================================================================
// HERO EVIDENCE CHART (Threshold + Shaded Regimes + Multi-Series)
// ============================================================================

/**
 * Render a publication-grade evidence chart with shaded regime bands,
 * multi-series curves, and labeled vertical threshold markers.
 * @param {HTMLElement} container - target element
 * @param {object} config - {
 *   series: [{ name, data: [{x, y}], color, dashed? }],
 *   regimes?: [{ min, max, label, color }],
 *   markers?: [{ x, label, color, dashed? }],
 *   xLabel, yLabel, title, yFormat?
 * }
 */
export function renderEvidenceChart(container, config) {
  const {
    series,
    regimes = [],
    markers = [],
    xLabel = '',
    yLabel = '',
    title = '',
    yFormat = null,
  } = config;

  const width = 760;
  const height = 380;
  const margin = { top: 48, right: 28, bottom: 72, left: 78 };
  const innerW = width - margin.left - margin.right;
  const innerH = height - margin.top - margin.bottom;

  let xMin = Infinity, xMax = -Infinity, yMin = Infinity, yMax = -Infinity;
  for (const s of series) {
    for (const d of s.data) {
      if (d.x < xMin) xMin = d.x;
      if (d.x > xMax) xMax = d.x;
      if (d.y < yMin) yMin = d.y;
      if (d.y > yMax) yMax = d.y;
    }
  }
  if (!isFinite(xMin) || xMin === xMax) { xMin = 0; xMax = 1; }
  if (!isFinite(yMin) || yMin === yMax) { yMin = 0; yMax = 1; }
  const yPad = (yMax - yMin) * 0.08;
  yMin -= yPad;
  yMax += yPad;
  if (config.yMinClamp !== undefined) yMin = Math.max(config.yMinClamp, yMin);
  if (config.yMaxClamp !== undefined) yMax = Math.min(config.yMaxClamp, yMax);

  const xScale = (x) => margin.left + ((x - xMin) / (xMax - xMin)) * innerW;
  const yScale = (y) => margin.top + innerH - ((y - yMin) / (yMax - yMin)) * innerH;

  const svg = svgEl('svg', {
    viewBox: `0 0 ${width} ${height}`,
    preserveAspectRatio: 'xMidYMid meet',
    role: 'img',
    'aria-label': title || 'Evidence chart',
  });

  const gridColor = cssVar('--chart-grid') || '#334155';
  const axisColor = cssVar('--chart-axis') || '#64748b';
  const textColor = cssVar('--text-secondary') || '#94a3b8';
  const primaryText = cssVar('--text-primary') || '#f1f5f9';

  // Shaded regime regions behind grid & lines
  for (const reg of regimes) {
    const rx1 = Math.max(margin.left, xScale(Math.max(xMin, reg.min)));
    const rx2 = Math.min(width - margin.right, xScale(Math.min(xMax, reg.max)));
    const rw = Math.max(0, rx2 - rx1);
    if (rw > 0) {
      svg.appendChild(svgEl('rect', {
        x: rx1,
        y: margin.top,
        width: rw,
        height: innerH,
        fill: reg.color || '#3b82f6',
        opacity: 0.12,
      }));
      if (reg.label && rw > 54) {
        const regLabel = svgEl('text', {
          x: rx1 + rw / 2,
          y: margin.top + 16,
          'text-anchor': 'middle',
          fill: labelFill(reg.color, textColor),
          'font-size': 11,
          'font-weight': 600,
        });
        regLabel.textContent = reg.label;
        svg.appendChild(regLabel);
      }
    }
  }

  // Horizontal grid lines & Y ticks
  const numYTicks = 5;
  for (let i = 0; i <= numYTicks; i++) {
    const yVal = yMin + ((yMax - yMin) * i) / numYTicks;
    const yPos = yScale(yVal);
    svg.appendChild(svgEl('line', {
      x1: margin.left, y1: yPos, x2: width - margin.right, y2: yPos,
      stroke: gridColor, 'stroke-width': 1, 'stroke-dasharray': '4,4',
    }));
    const label = svgEl('text', {
      x: margin.left - 10, y: yPos + 4,
      'text-anchor': 'end', fill: textColor, 'font-size': 11,
    });
    label.textContent = yFormat ? yFormat(yVal) : formatAxisLabel(yVal);
    svg.appendChild(label);
  }

  // Vertical grid lines & X ticks
  const numXTicks = 6;
  for (let i = 0; i <= numXTicks; i++) {
    const xVal = xMin + ((xMax - xMin) * i) / numXTicks;
    const xPos = xScale(xVal);
    svg.appendChild(svgEl('line', {
      x1: xPos, y1: margin.top, x2: xPos, y2: height - margin.bottom,
      stroke: gridColor, 'stroke-width': 1, 'stroke-dasharray': '4,4',
    }));
    const label = svgEl('text', {
      x: xPos, y: height - margin.bottom + 18,
      'text-anchor': 'middle', fill: textColor, 'font-size': 11,
    });
    label.textContent = formatAxisLabel(xVal);
    svg.appendChild(label);
  }

  // Axes
  svg.appendChild(svgEl('line', {
    x1: margin.left, y1: height - margin.bottom,
    x2: width - margin.right, y2: height - margin.bottom,
    stroke: axisColor, 'stroke-width': 2,
  }));
  svg.appendChild(svgEl('line', {
    x1: margin.left, y1: margin.top,
    x2: margin.left, y2: height - margin.bottom,
    stroke: axisColor, 'stroke-width': 2,
  }));

  // Vertical threshold markers (e.g. r_crit, policy flip thresholds)
  markers.forEach((m, idx) => {
    if (m.x < xMin || m.x > xMax) return;
    const xPos = xScale(m.x);
    const color = m.color || '#ef4444';
    svg.appendChild(svgEl('line', {
      x1: xPos, y1: margin.top,
      x2: xPos, y2: height - margin.bottom,
      stroke: color,
      'stroke-width': 2,
      'stroke-dasharray': m.dashed === false ? '' : '6,4',
    }));
    if (m.label) {
      // Stagger vertical label placement slightly if multiple markers sit close
      const nearRight = xPos > width - margin.right - 120;
      const anchor = nearRight ? 'end' : 'start';
      const dx = nearRight ? -6 : 6;
      const yOffset = margin.top + 32 + (idx % 3) * 16;
      const mLabel = svgEl('text', {
        x: xPos + dx,
        y: yOffset,
        'text-anchor': anchor,
        fill: labelFill(color, textColor),
        'font-size': 11,
        'font-weight': 700,
      });
      mLabel.textContent = m.label;
      svg.appendChild(mLabel);
    }
  });

  // Series polylines
  const defaultColors = ['#3b82f6', '#22c55e', '#f59e0b', '#ef4444', '#8b5cf6'];
  series.forEach((s, idx) => {
    const color = s.color || defaultColors[idx % defaultColors.length];
    const points = s.data.map(d => `${xScale(d.x)},${yScale(d.y)}`).join(' ');
    const attrs = {
      points,
      fill: 'none',
      stroke: color,
      'stroke-width': s.strokeWidth || 2.5,
      'stroke-linejoin': 'round',
      'stroke-linecap': 'round',
    };
    if (s.dashed) attrs['stroke-dasharray'] = '6,4';
    svg.appendChild(svgEl('polyline', attrs));
  });

  // Title
  if (title) {
    const t = svgEl('text', {
      x: width / 2, y: 22,
      'text-anchor': 'middle', fill: primaryText, 'font-size': 14, 'font-weight': 600,
    });
    t.textContent = title;
    svg.appendChild(t);
  }

  // Axis titles
  if (xLabel) {
    const xl = svgEl('text', {
      x: margin.left + innerW / 2, y: height - 28,
      'text-anchor': 'middle', fill: textColor, 'font-size': 12, 'font-weight': 500,
    });
    xl.textContent = xLabel;
    svg.appendChild(xl);
  }
  if (yLabel) {
    const yl = svgEl('text', {
      x: 18, y: margin.top + innerH / 2,
      'text-anchor': 'middle', fill: textColor, 'font-size': 12, 'font-weight': 500,
      transform: `rotate(-90, 18, ${margin.top + innerH / 2})`,
    });
    yl.textContent = yLabel;
    svg.appendChild(yl);
  }

  // Bottom legend
  if (series.length > 0) {
    const legendY = height - 8;
    let legendX = margin.left;
    series.forEach((s, idx) => {
      const color = s.color || defaultColors[idx % defaultColors.length];
      svg.appendChild(svgEl('rect', {
        x: legendX, y: legendY - 10, width: 12, height: 12,
        fill: color, rx: 2,
      }));
      const label = svgEl('text', {
        x: legendX + 16, y: legendY,
        fill: textColor, 'font-size': 11,
      });
      label.textContent = s.name;
      svg.appendChild(label);
      legendX += 16 + s.name.length * 6.5 + 18;
    });
  }

  container.innerHTML = '';
  container.appendChild(svg);
}

// ============================================================================
// BAR CHART (Tornado)
// ============================================================================

/**
 * Render a horizontal tornado/bar chart.
 * @param {HTMLElement} container - target element
 * @param {object} config - { data: [{label, lowDelta, highDelta, baseline}], title }
 */
export function renderTornadoChart(container, config) {
  const { data, title = 'Tornado Sensitivity' } = config;
  const width = 800;
  const rowHeight = 36;
  const margin = { top: 50, right: 40, bottom: 40, left: 200 };
  const height = margin.top + margin.bottom + data.length * rowHeight;
  const innerW = width - margin.left - margin.right;

  // Compute domain
  let maxAbs = 0;
  for (const d of data) {
    maxAbs = Math.max(maxAbs, Math.abs(d.lowDelta), Math.abs(d.highDelta));
  }
  if (maxAbs === 0) maxAbs = 1;

  const xScale = (v) => margin.left + innerW / 2 + (v / maxAbs) * (innerW / 2);
  const centerX = margin.left + innerW / 2;

  const svg = svgEl('svg', {
    viewBox: `0 0 ${width} ${height}`,
    preserveAspectRatio: 'xMidYMid meet',
    role: 'img',
    'aria-label': title,
  });

  const gridColor = cssVar('--chart-grid') || '#334155';
  const axisColor = cssVar('--chart-axis') || '#64748b';
  const textColor = cssVar('--text-secondary') || '#94a3b8';
  const lowColor = '#ef4444';
  const highColor = '#22c55e';

  // Title
  const t = svgEl('text', {
    x: width / 2, y: 25,
    'text-anchor': 'middle', fill: textColor, 'font-size': 14, 'font-weight': 600,
  });
  t.textContent = title;
  svg.appendChild(t);

  // Center axis
  svg.appendChild(svgEl('line', {
    x1: centerX, y1: margin.top - 10,
    x2: centerX, y2: height - margin.bottom + 10,
    stroke: axisColor, 'stroke-width': 2,
  }));

  // Bars
  data.forEach((d, i) => {
    const y = margin.top + i * rowHeight;
    const barH = rowHeight - 8;

    // Label
    const label = svgEl('text', {
      x: margin.left - 10, y: y + barH / 2 + 4,
      'text-anchor': 'end', fill: textColor, 'font-size': 12,
    });
    label.textContent = d.label;
    svg.appendChild(label);

    // Low bar (left of center)
    const lowW = Math.abs(d.lowDelta) / maxAbs * (innerW / 2);
    if (lowW > 0) {
      svg.appendChild(svgEl('rect', {
        x: centerX - lowW, y: y + 2,
        width: lowW, height: barH - 4,
        fill: lowColor, rx: 2, opacity: 0.85,
      }));
    }

    // High bar (right of center)
    const highW = Math.abs(d.highDelta) / maxAbs * (innerW / 2);
    if (highW > 0) {
      svg.appendChild(svgEl('rect', {
        x: centerX, y: y + 2,
        width: highW, height: barH - 4,
        fill: highColor, rx: 2, opacity: 0.85,
      }));
    }

    // Swing value label
    const swingLabel = svgEl('text', {
      x: width - margin.right + 5, y: y + barH / 2 + 4,
      'text-anchor': 'start', fill: textColor, 'font-size': 11,
    });
    swingLabel.textContent = formatAxisLabel(d.swing ?? Math.abs(d.highDelta - d.lowDelta));
    svg.appendChild(swingLabel);
  });

  // Legend
  const legendY = height - 10;
  svg.appendChild(svgEl('rect', { x: margin.left, y: legendY - 10, width: 12, height: 12, fill: lowColor, rx: 2 }));
  const lowLabel = svgEl('text', { x: margin.left + 18, y: legendY, fill: textColor, 'font-size': 11 });
  lowLabel.textContent = 'Low value';
  svg.appendChild(lowLabel);

  svg.appendChild(svgEl('rect', { x: margin.left + 120, y: legendY - 10, width: 12, height: 12, fill: highColor, rx: 2 }));
  const highLabel = svgEl('text', { x: margin.left + 138, y: legendY, fill: textColor, 'font-size': 11 });
  highLabel.textContent = 'High value';
  svg.appendChild(highLabel);

  container.innerHTML = '';
  container.appendChild(svg);
}

// ============================================================================
// HEATMAP (2D Decision Frontier)
// ============================================================================

/**
 * Render a 2D heatmap for decision-flip frontier.
 * @param {HTMLElement} container - target element
 * @param {object} config - { grid: string[][], xValues: number[], yValues: number[], policies: string[], xLabel, yLabel }
 */
export function renderHeatmap(container, config) {
  const { grid, xValues, yValues, policies, xLabel = '', yLabel = '' } = config;
  const cellSize = 30;
  const margin = { top: 40, right: 120, bottom: 60, left: 80 };
  const rows = grid.length;
  const cols = grid[0]?.length ?? 0;
  const width = margin.left + margin.right + cols * cellSize;
  const height = margin.top + margin.bottom + rows * cellSize;

  const svg = svgEl('svg', {
    viewBox: `0 0 ${width} ${height}`,
    preserveAspectRatio: 'xMidYMid meet',
    role: 'img',
    'aria-label': 'Decision frontier heatmap',
  });

  const textColor = cssVar('--text-secondary') || '#94a3b8';
  const axisColor = cssVar('--chart-axis') || '#64748b';

  // Policy colors
  const policyColors = {
    'status-quo': '#64748b',
    'targeted-rebalancing': '#3b82f6',
    'full-fleet-expansion': '#22c55e',
    'extra-staff': '#22c55e',
    'divert-non-emergency': '#f59e0b',
    'divert-ambulance': '#f59e0b',
    'trigger-based-rationing': '#f59e0b',
    'demand-management-recycling': '#22c55e',
    'rationing': '#f59e0b',
    'conservation': '#22c55e',
    'unknown': '#475569',
  };

  // Draw cells
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < cols; j++) {
      const policy = grid[i][j];
      const color = policyColors[policy] || policyColors.unknown;
      svg.appendChild(svgEl('rect', {
        x: margin.left + j * cellSize,
        y: margin.top + i * cellSize,
        width: cellSize - 1,
        height: cellSize - 1,
        fill: color,
        rx: 2,
      }));
    }
  }

  // X axis labels
  const xStep = Math.max(1, Math.floor(cols / 8));
  for (let j = 0; j < cols; j += xStep) {
    const label = svgEl('text', {
      x: margin.left + j * cellSize + cellSize / 2,
      y: height - margin.bottom + 20,
      'text-anchor': 'middle', fill: textColor, 'font-size': 11,
    });
    label.textContent = formatAxisLabel(xValues[j]);
    svg.appendChild(label);
  }

  // Y axis labels
  const yStep = Math.max(1, Math.floor(rows / 8));
  for (let i = 0; i < rows; i += yStep) {
    const label = svgEl('text', {
      x: margin.left - 10,
      y: margin.top + i * cellSize + cellSize / 2 + 4,
      'text-anchor': 'end', fill: textColor, 'font-size': 11,
    });
    label.textContent = formatAxisLabel(yValues[i]);
    svg.appendChild(label);
  }

  // Axis titles
  if (xLabel) {
    const xl = svgEl('text', {
      x: margin.left + cols * cellSize / 2, y: height - 10,
      'text-anchor': 'middle', fill: textColor, 'font-size': 13, 'font-weight': 500,
    });
    xl.textContent = xLabel;
    svg.appendChild(xl);
  }
  if (yLabel) {
    const yl = svgEl('text', {
      x: 20, y: margin.top + rows * cellSize / 2,
      'text-anchor': 'middle', fill: textColor, 'font-size': 13, 'font-weight': 500,
      transform: `rotate(-90, 20, ${margin.top + rows * cellSize / 2})`,
    });
    yl.textContent = yLabel;
    svg.appendChild(yl);
  }

  // Legend
  const legendX = width - margin.right + 20;
  let legendY = margin.top;
  const uniquePolicies = [...new Set(grid.flat())];
  for (const policy of uniquePolicies) {
    const color = policyColors[policy] || policyColors.unknown;
    svg.appendChild(svgEl('rect', {
      x: legendX, y: legendY, width: 14, height: 14, fill: color, rx: 2,
    }));
    const label = svgEl('text', {
      x: legendX + 20, y: legendY + 11,
      fill: textColor, 'font-size': 11,
    });
    label.textContent = policy.replace(/-/g, ' ');
    svg.appendChild(label);
    legendY += 22;
  }

  container.innerHTML = '';
  container.appendChild(svg);
}

// ============================================================================
// PERCENTILE BAND CHART (Monte Carlo)
// ============================================================================

/**
 * Render a percentile band chart for Monte Carlo results.
 * @param {HTMLElement} container - target element
 * @param {object} config - { percentiles: {p5, p50, p95}, policyCounts: {}, baselinePolicy, title }
 */
export function renderPercentileBand(container, config) {
  const { percentiles, policyCounts, baselinePolicy, title = 'Monte Carlo Distribution' } = config;
  const width = 800;
  const height = 300;
  const margin = { top: 50, right: 40, bottom: 80, left: 80 };
  const innerW = width - margin.left - margin.right;
  const innerH = height - margin.top - margin.bottom;

  const svg = svgEl('svg', {
    viewBox: `0 0 ${width} ${height}`,
    preserveAspectRatio: 'xMidYMid meet',
    role: 'img',
    'aria-label': title,
  });

  const textColor = cssVar('--text-secondary') || '#94a3b8';
  const axisColor = cssVar('--chart-axis') || '#64748b';
  const gridColor = cssVar('--chart-grid') || '#334155';

  // Title
  const t = svgEl('text', {
    x: width / 2, y: 25,
    'text-anchor': 'middle', fill: textColor, 'font-size': 14, 'font-weight': 600,
  });
  t.textContent = title;
  svg.appendChild(t);

  // Percentile band visualization
  const { p5, p50, p95 } = percentiles;
  const range = p95 - p5;
  const domainMin = p5 - range * 0.2;
  const domainMax = p95 + range * 0.2;
  const xScale = (v) => margin.left + ((v - domainMin) / (domainMax - domainMin)) * innerW;

  const bandY = margin.top + innerH / 2 - 20;
  const bandH = 40;

  // 5-95 band
  svg.appendChild(svgEl('rect', {
    x: xScale(p5), y: bandY,
    width: xScale(p95) - xScale(p5), height: bandH,
    fill: '#3b82f6', opacity: 0.2, rx: 4,
  }));

  // 5-95 whiskers
  svg.appendChild(svgEl('line', {
    x1: xScale(p5), y1: bandY - 10, x2: xScale(p5), y2: bandY + bandH + 10,
    stroke: '#3b82f6', 'stroke-width': 2,
  }));
  svg.appendChild(svgEl('line', {
    x1: xScale(p95), y1: bandY - 10, x2: xScale(p95), y2: bandY + bandH + 10,
    stroke: '#3b82f6', 'stroke-width': 2,
  }));

  // Median line
  svg.appendChild(svgEl('line', {
    x1: xScale(p50), y1: bandY - 15, x2: xScale(p50), y2: bandY + bandH + 15,
    stroke: '#22c55e', 'stroke-width': 3,
  }));

  // Labels
  const p5Label = svgEl('text', {
    x: xScale(p5), y: bandY + bandH + 30,
    'text-anchor': 'middle', fill: textColor, 'font-size': 11,
  });
  p5Label.textContent = `5th: ${formatAxisLabel(p5)}`;
  svg.appendChild(p5Label);

  const p50Label = svgEl('text', {
    x: xScale(p50), y: bandY - 25,
    'text-anchor': 'middle', fill: labelFill('#22c55e', textColor), 'font-size': 12, 'font-weight': 600,
  });
  p50Label.textContent = `50th: ${formatAxisLabel(p50)}`;
  svg.appendChild(p50Label);

  const p95Label = svgEl('text', {
    x: xScale(p95), y: bandY + bandH + 30,
    'text-anchor': 'middle', fill: textColor, 'font-size': 11,
  });
  p95Label.textContent = `95th: ${formatAxisLabel(p95)}`;
  svg.appendChild(p95Label);

  // Axis
  svg.appendChild(svgEl('line', {
    x1: margin.left, y1: height - margin.bottom,
    x2: width - margin.right, y2: height - margin.bottom,
    stroke: axisColor, 'stroke-width': 2,
  }));

  // Policy distribution bars
  const policyEntries = Object.entries(policyCounts);
  const totalSamples = policyEntries.reduce((s, [, c]) => s + c, 0);
  const barY = height - margin.bottom + 15;
  const barMaxW = innerW;
  let barX = margin.left;

  const policyColors = {
    'status-quo': '#64748b',
    'targeted-rebalancing': '#3b82f6',
    'full-fleet-expansion': '#22c55e',
    'extra-staff': '#22c55e',
    'divert-non-emergency': '#f59e0b',
    'divert-ambulance': '#f59e0b',
    'trigger-based-rationing': '#f59e0b',
    'demand-management-recycling': '#22c55e',
    'rationing': '#f59e0b',
    'conservation': '#22c55e',
  };

  for (const [policy, count] of policyEntries) {
    const share = count / totalSamples;
    const barW = share * barMaxW;
    const color = policyColors[policy] || '#475569';
    svg.appendChild(svgEl('rect', {
      x: barX, y: barY, width: barW, height: 20,
      fill: color, rx: 2,
    }));
    if (share > 0.08) {
      const label = svgEl('text', {
        x: barX + barW / 2, y: barY + 14,
        'text-anchor': 'middle', fill: pickOnColorText(color), 'font-size': 10, 'font-weight': 600,
      });
      label.textContent = `${(share * 100).toFixed(0)}%`;
      svg.appendChild(label);
    }
    barX += barW;
  }

  // Policy legend
  let legendX = margin.left;
  const legendY = barY + 35;
  for (const [policy, count] of policyEntries) {
    const color = policyColors[policy] || '#475569';
    const share = (count / totalSamples * 100).toFixed(1);
    const isBaseline = policy === baselinePolicy;
    svg.appendChild(svgEl('rect', {
      x: legendX, y: legendY - 10, width: 10, height: 10, fill: color, rx: 2,
    }));
    const label = svgEl('text', {
      x: legendX + 14, y: legendY,
      fill: isBaseline ? labelFill('#22c55e', textColor) : textColor,
      'font-size': 10,
      'font-weight': isBaseline ? 600 : 400,
    });
    label.textContent = `${policy.replace(/-/g, ' ')}: ${share}%`;
    svg.appendChild(label);
    legendX += 14 + label.textContent.length * 6 + 15;
  }

  container.innerHTML = '';
  container.appendChild(svg);
}

// ============================================================================
// CONVERGENCE ORDER CHART
// ============================================================================

/**
 * Render a log-log convergence plot.
 * @param {HTMLElement} container - target element
 * @param {object} config - { hValues: number[], errors: number[], order: number, title }
 */
export function renderConvergenceChart(container, config) {
  const { hValues, errors, order, title = 'RK4 Convergence Order' } = config;
  const width = 600;
  const height = 400;
  const margin = { top: 50, right: 40, bottom: 60, left: 80 };
  const innerW = width - margin.left - margin.right;
  const innerH = height - margin.top - margin.bottom;

  const svg = svgEl('svg', {
    viewBox: `0 0 ${width} ${height}`,
    preserveAspectRatio: 'xMidYMid meet',
    role: 'img',
    'aria-label': title,
  });

  const textColor = cssVar('--text-secondary') || '#94a3b8';
  const axisColor = cssVar('--chart-axis') || '#64748b';
  const gridColor = cssVar('--chart-grid') || '#334155';

  // Log transforms
  const logH = hValues.map(h => Math.log10(h));
  const logE = errors.map(e => Math.log10(Math.max(e, 1e-16)));

  const hMin = Math.min(...logH);
  const hMax = Math.max(...logH);
  const eMin = Math.min(...logE);
  const eMax = Math.max(...logE);

  const xScale = (lh) => margin.left + ((lh - hMin) / (hMax - hMin)) * innerW;
  const yScale = (le) => margin.top + innerH - ((le - eMin) / (eMax - eMin)) * innerH;

  // Title
  const t = svgEl('text', {
    x: width / 2, y: 25,
    'text-anchor': 'middle', fill: textColor, 'font-size': 14, 'font-weight': 600,
  });
  t.textContent = `${title} (order = ${order.toFixed(3)})`;
  svg.appendChild(t);

  // Grid
  for (let i = 0; i <= 5; i++) {
    const yPos = margin.top + innerH * i / 5;
    svg.appendChild(svgEl('line', {
      x1: margin.left, y1: yPos, x2: width - margin.right, y2: yPos,
      stroke: gridColor, 'stroke-width': 1, 'stroke-dasharray': '4,4',
    }));
    const eVal = Math.pow(10, eMax - (eMax - eMin) * i / 5);
    const label = svgEl('text', {
      x: margin.left - 10, y: yPos + 4,
      'text-anchor': 'end', fill: textColor, 'font-size': 11,
    });
    label.textContent = eVal.toExponential(0);
    svg.appendChild(label);
  }

  // Axes
  svg.appendChild(svgEl('line', {
    x1: margin.left, y1: height - margin.bottom,
    x2: width - margin.right, y2: height - margin.bottom,
    stroke: axisColor, 'stroke-width': 2,
  }));
  svg.appendChild(svgEl('line', {
    x1: margin.left, y1: margin.top,
    x2: margin.left, y2: height - margin.bottom,
    stroke: axisColor, 'stroke-width': 2,
  }));

  // Data points and line
  const points = logH.map((lh, i) => `${xScale(lh)},${yScale(logE[i])}`).join(' ');
  svg.appendChild(svgEl('polyline', {
    points, fill: 'none', stroke: '#3b82f6', 'stroke-width': 2,
  }));

  for (let i = 0; i < logH.length; i++) {
    svg.appendChild(svgEl('circle', {
      cx: xScale(logH[i]), cy: yScale(logE[i]), r: 5,
      fill: '#3b82f6',
    }));
    const label = svgEl('text', {
      x: xScale(logH[i]), y: height - margin.bottom + 20,
      'text-anchor': 'middle', fill: textColor, 'font-size': 11,
    });
    label.textContent = hValues[i].toFixed(4);
    svg.appendChild(label);
  }

  // Reference slope line (order 4)
  const refStart = { x: xScale(logH[0]), y: yScale(logE[0]) };
  const refEnd = {
    x: xScale(logH[logH.length - 1]),
    y: yScale(logE[0] - 4 * (logH[0] - logH[logH.length - 1])),
  };
  svg.appendChild(svgEl('line', {
    x1: refStart.x, y1: refStart.y, x2: refEnd.x, y2: refEnd.y,
    stroke: '#22c55e', 'stroke-width': 1.5, 'stroke-dasharray': '6,4',
  }));

  const refLabel = svgEl('text', {
    x: refEnd.x - 5, y: refEnd.y - 5,
    'text-anchor': 'end', fill: labelFill('#22c55e', textColor), 'font-size': 11,
  });
  refLabel.textContent = 'slope = -4 (O(h^4))';
  svg.appendChild(refLabel);

  // Axis labels
  const xl = svgEl('text', {
    x: width / 2, y: height - 10,
    'text-anchor': 'middle', fill: textColor, 'font-size': 13,
  });
  xl.textContent = 'Step size h';
  svg.appendChild(xl);

  const yl = svgEl('text', {
    x: 20, y: height / 2,
    'text-anchor': 'middle', fill: textColor, 'font-size': 13,
    transform: `rotate(-90, 20, ${height / 2})`,
  });
  yl.textContent = 'L-infinity error';
  svg.appendChild(yl);

  container.innerHTML = '';
  container.appendChild(svg);
}
