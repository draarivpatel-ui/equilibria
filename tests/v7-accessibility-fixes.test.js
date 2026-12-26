import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { contrastRatio } from '../src/ui/chart-contrast.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');

function readRepo(rel) {
  return readFileSync(join(ROOT, rel), 'utf-8');
}

function parseThemeVars(css, selectorRegex) {
  const match = css.match(selectorRegex);
  if (!match) return null;
  const vars = {};
  const varRegex = /--([a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{6})/g;
  let m;
  while ((m = varRegex.exec(match[1])) !== null) {
    vars[m[1]] = m[2];
  }
  return vars;
}

function extractBlock(css, startMarker) {
  const start = css.indexOf(startMarker);
  if (start === -1) return null;
  const open = css.indexOf('{', start);
  if (open === -1) return null;
  let depth = 0;
  for (let i = open; i < css.length; i++) {
    if (css[i] === '{') depth++;
    else if (css[i] === '}') {
      depth--;
      if (depth === 0) return css.slice(open + 1, i);
    }
  }
  return null;
}

function ruleBody(css, selectorRegex) {
  const m = css.match(selectorRegex);
  return m ? m[1] : null;
}

const css = readRepo('src/ui/styles.css');
const themes = [
  { name: 'dark', vars: parseThemeVars(css, /:root\s*\{([\s\S]*?)\}/) },
  { name: 'light', vars: parseThemeVars(css, /\[data-theme="light"\]\s*\{([\s\S]*?)\}/) },
];

describe('v7 P1: form-control border contrast (WCAG 1.4.11)', () => {
  test('--control-border is defined in both themes', () => {
    for (const theme of themes) {
      assert.ok(theme.vars, `${theme.name} theme block found`);
      assert.ok(theme.vars['control-border'], `${theme.name} defines --control-border`);
    }
  });

  test('--control-border meets >= 3.2:1 against every background surface in both themes', () => {
    for (const theme of themes) {
      for (const surface of ['bg-primary', 'bg-secondary', 'bg-tertiary']) {
        const ratio = contrastRatio(theme.vars['control-border'], theme.vars[surface]);
        assert.ok(
          ratio >= 3.2,
          `${theme.name}: --control-border on --${surface} = ${ratio.toFixed(2)}:1 (need >= 3.2:1)`,
        );
      }
    }
  });

  test('scenario select border uses var(--control-border)', () => {
    const body = ruleBody(css, /\.scenario-selector\s+select\s*\{([^}]*)\}/);
    assert.ok(body, '.scenario-selector select rule found');
    assert.ok(body.includes('var(--control-border)'));
  });

  test('frontier selects border uses var(--control-border)', () => {
    const body = ruleBody(css, /\.frontier-controls\s+select\s*\{([^}]*)\}/);
    assert.ok(body, '.frontier-controls select rule found');
    assert.ok(body.includes('var(--control-border)'));
  });

  test('base .btn border uses var(--control-border)', () => {
    const body = ruleBody(css, /\.btn\s*\{([^}]*)\}/);
    assert.ok(body, '.btn rule found');
    assert.ok(body.includes('var(--control-border)'));
  });

  test('clickable .demo-step border uses var(--control-border)', () => {
    const body = ruleBody(css, /\.demo-step\s*\{([^}]*)\}/);
    assert.ok(body, '.demo-step rule found');
    assert.ok(body.includes('var(--control-border)'));
  });

  test('primary button border uses --accent-light so the fill boundary passes in dark theme', () => {
    const rest = ruleBody(css, /\.btn-primary\s*\{([^}]*)\}/);
    assert.ok(rest && rest.includes('border-color: var(--accent-light)'));
    const hover = ruleBody(css, /\.btn-primary:hover[^{]*\{([^}]*)\}/);
    assert.ok(hover && hover.includes('border-color: var(--accent-light)'));
    for (const theme of themes) {
      const border = theme.vars['accent-light'];
      for (const surface of ['bg-primary', 'bg-secondary', 'bg-tertiary']) {
        const ratio = contrastRatio(border, theme.vars[surface]);
        assert.ok(ratio >= 3.2, `${theme.name}: --accent-light on --${surface} = ${ratio.toFixed(2)}:1`);
      }
    }
  });

  test('secondary button hover border uses --accent-light (v6 measured 2.83:1 fill boundary)', () => {
    const hover = ruleBody(css, /\.btn-secondary:hover[^{]*\{([^}]*)\}/);
    assert.ok(hover, '.btn-secondary:hover rule found');
    assert.ok(hover.includes('border-color: var(--accent-light)'));
  });

  test('secondary button resting border and text keep >= 4.5:1 on panel surfaces', () => {
    const rest = ruleBody(css, /\.btn-secondary\s*\{([^}]*)\}/);
    assert.ok(rest && rest.includes('border-color: var(--accent)'));
    assert.ok(rest.includes('color: var(--accent)'));
    for (const theme of themes) {
      const ratio = contrastRatio(theme.vars['accent'], theme.vars['bg-secondary']);
      assert.ok(ratio >= 4.5, `${theme.name}: --accent on --bg-secondary = ${ratio.toFixed(2)}:1`);
    }
  });

  test('slider accent-color uses --accent (thumb >= 3.2:1 on every surface, both themes)', () => {
    const body = ruleBody(css, /\.scenario-param-slider\s*\{([^}]*)\}/);
    assert.ok(body, '.scenario-param-slider rule found');
    assert.ok(body.includes('accent-color: var(--accent)'));
    assert.ok(!body.includes('accent-color: var(--accent-solid)'));
    for (const theme of themes) {
      for (const surface of ['bg-primary', 'bg-secondary', 'bg-tertiary']) {
        const ratio = contrastRatio(theme.vars['accent'], theme.vars[surface]);
        assert.ok(ratio >= 3.2, `${theme.name}: --accent on --${surface} = ${ratio.toFixed(2)}:1`);
      }
    }
  });

  test('button text contrast stays >= 4.5:1 in both themes', () => {
    for (const theme of themes) {
      const onTertiary = contrastRatio(theme.vars['text-primary'], theme.vars['bg-tertiary']);
      assert.ok(onTertiary >= 4.5, `${theme.name}: --text-primary on --bg-tertiary = ${onTertiary.toFixed(2)}:1`);
      const whiteOnSolid = contrastRatio('#ffffff', theme.vars['accent-solid']);
      assert.ok(whiteOnSolid >= 4.5, `${theme.name}: white on --accent-solid = ${whiteOnSolid.toFixed(2)}:1`);
      const whiteOnSolidHover = contrastRatio('#ffffff', theme.vars['accent-solid-hover']);
      assert.ok(whiteOnSolidHover >= 4.5, `${theme.name}: white on --accent-solid-hover = ${whiteOnSolidHover.toFixed(2)}:1`);
    }
  });
});

describe('v7 P2: mobile touch targets >= 44px at the 640px breakpoint', () => {
  const media = extractBlock(css, '@media (max-width: 640px)') || '';

  test('a max-width 640px media block exists', () => {
    assert.ok(media, '@media (max-width: 640px) block found');
  });

  test('buttons keep a >= 44px hit height', () => {
    assert.ok(/\.btn\s*\{[^}]*min-height:\s*44px/.test(media), '.btn min-height 44px');
  });

  test('icon buttons keep a >= 44x44px hit area', () => {
    assert.ok(/\.btn-icon\s*\{[^}]*min-width:\s*44px/.test(media), '.btn-icon min-width 44px');
    assert.ok(/\.btn-icon\s*\{[^}]*min-height:\s*44px/.test(media), '.btn-icon min-height 44px');
  });

  test('tab buttons keep a >= 44px hit height', () => {
    assert.ok(/\.tab-btn\s*\{[^}]*min-height:\s*44px/.test(media), '.tab-btn min-height 44px');
  });

  test('scenario select keeps a >= 44px hit height', () => {
    assert.ok(/\.scenario-selector\s+select\s*\{[^}]*min-height:\s*44px/.test(media), 'scenario select min-height 44px');
  });

  test('frontier selects keep a >= 44px hit height', () => {
    assert.ok(/\.frontier-controls\s+select\s*\{[^}]*min-height:\s*44px/.test(media), 'frontier select min-height 44px');
  });

  test('range slider input keeps a >= 44px hit height', () => {
    assert.ok(/\.scenario-param-slider\s*\{[^}]*(?<!-)height:\s*44px/.test(media), 'slider height 44px');
  });
});

describe('v7 release sync', () => {
  test('sw.js cache name is equilibria-v10 with no v6/v8/v9 leftover', () => {
    const sw = readRepo('sw.js');
    assert.ok(sw.includes('equilibria-v10'));
    assert.ok(!sw.includes('equilibria-v6'));
    assert.ok(!sw.includes('equilibria-v8'));
    assert.ok(!sw.includes('equilibria-v9'));
  });

  test('version strings are synced at 9.0.0', () => {
    assert.ok(readRepo('index.html').includes('Equilibria v9.0.0'));
    const pkg = JSON.parse(readRepo('package.json'));
    assert.equal(pkg.version, '9.0.0');
    assert.ok(readRepo('src/engine/export.js').includes("version: '9.0.0'"));
  });

  test('check.js enforces the form-control border contrast guard', () => {
    const check = readRepo('scripts/check.js');
    assert.ok(check.includes('Form-Control Border Contrast'));
    assert.ok(check.includes("'control-border'"));
    assert.ok(check.includes('equilibria-v10'));
  });
});
