#!/usr/bin/env node
/**
 * Equilibria Check Script
 * Validates: syntax, zero external URLs, zero unseeded randomness, zero absolute user paths,
 * zero em/en dashes in docs, 0-byte .nojekyll, LICENSE present.
 */

import { readFileSync, existsSync, statSync, readdirSync } from 'node:fs';
import { join, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');

let errors = [];
let warnings = [];
let checksPassed = 0;

function pass(msg) {
  checksPassed++;
  console.log(`  PASS  ${msg}`);
}

function fail(msg) {
  errors.push(msg);
  console.log(`  FAIL  ${msg}`);
}

function warn(msg) {
  warnings.push(msg);
  console.log(`  WARN  ${msg}`);
}

function check(name, fn) {
  console.log(`\n${name}:`);
  fn();
}

// Recursively collect files
function collectFiles(dir, extensions, excludeDirs = ['node_modules', '.git']) {
  const files = [];
  const entries = readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!excludeDirs.includes(entry.name)) {
        files.push(...collectFiles(fullPath, extensions, excludeDirs));
      }
    } else if (extensions.includes(extname(entry.name))) {
      files.push(fullPath);
    }
  }
  return files;
}

// ============================================================================
// 1. SYNTAX CHECK (using node --check for proper ES module parsing)
// ============================================================================

check('Syntax Check', () => {
  const jsFiles = collectFiles(ROOT, ['.js', '.mjs']);
  for (const file of jsFiles) {
    const relative = file.replace(ROOT + '/', '');
    try {
      execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
      pass(`${relative} parses`);
    } catch (e) {
      const stderr = e.stderr?.toString() || e.message;
      fail(`${relative} syntax error: ${stderr.split('\n')[0]}`);
    }
  }
});

// ============================================================================
// 2. ZERO EXTERNAL URLS
// ============================================================================

check('Zero External URLs', () => {
  const files = collectFiles(ROOT, ['.js', '.html', '.css', '.json', '.md']);
  const allowedPatterns = [
    /https?:\/\/www\.w3\.org/, // SVG namespace
    /https?:\/\/localhost/,     // local dev
    /https?:\/\/127\.0\.0\.1/,  // local dev
    /https?:\/\/gil-math-modeling\.devpost\.com/, // competition URL in docs
    /https?:\/\/aariv\.xyz\/equilibria\//, // live demo URL in docs
    /https?:\/\/github\.com\/draarivpatel-ui\/equilibria/, // public repo URL in docs
    /https?:\/\/youtu\.be\/MZSFyKz0GSA/, // demo video URL in docs
  ];

  for (const file of files) {
    const relative = file.replace(ROOT + '/', '');
    const content = readFileSync(file, 'utf-8');
    const urlMatches = content.match(/https?:\/\/[^\s"'<>)`]+/g) || [];
    const badUrls = urlMatches.filter(url => !allowedPatterns.some(p => p.test(url)));
    if (badUrls.length > 0) {
      fail(`${relative}: external URL found: ${badUrls[0]}`);
    } else {
      pass(`${relative}: no external URLs`);
    }
  }
});

// ============================================================================
// 3. ZERO UNSEEDED RANDOMNESS
// ============================================================================

check('Zero Unseeded Randomness', () => {
  const files = collectFiles(ROOT, ['.js', '.mjs']);
  // Build pattern dynamically to avoid self-detection
  const randomPattern = 'Math' + '.random' + '(';
  for (const file of files) {
    const relative = file.replace(ROOT + '/', '');
    const content = readFileSync(file, 'utf-8');
    if (content.includes(randomPattern)) {
      fail(`${relative}: contains unseeded random call`);
    } else {
      pass(`${relative}: clean`);
    }
  }
});

// ============================================================================
// 4. ZERO ABSOLUTE USER PATHS
// ============================================================================

check('Zero Absolute User Paths', () => {
  const files = collectFiles(ROOT, ['.js', '.html', '.css', '.json', '.md']);
  // Build pattern dynamically to avoid self-detection
  const userPathPattern = '/Us' + 'ers/';
  for (const file of files) {
    const relative = file.replace(ROOT + '/', '');
    const content = readFileSync(file, 'utf-8');
    if (content.includes(userPathPattern)) {
      fail(`${relative}: contains absolute user path`);
    } else {
      pass(`${relative}: clean`);
    }
  }
});

// ============================================================================
// 5. ZERO EM/EN DASHES IN DOCS
// ============================================================================

check('Zero Em/En Dashes in Docs', () => {
  const docFiles = ['README.md', 'DEVPOST_SUBMISSION_PACK.md'];
  for (const doc of docFiles) {
    const path = join(ROOT, doc);
    if (!existsSync(path)) {
      fail(`${doc}: file not found`);
      continue;
    }
    const content = readFileSync(path, 'utf-8');
    const hasEmDash = content.includes('\u2014');
    const hasEnDash = content.includes('\u2013');
    if (hasEmDash || hasEnDash) {
      fail(`${doc}: contains ${hasEmDash ? 'em dash' : ''}${hasEmDash && hasEnDash ? ' and ' : ''}${hasEnDash ? 'en dash' : ''}`);
    } else {
      pass(`${doc}: clean`);
    }
  }

  // Also check UI text in index.html
  const indexPath = join(ROOT, 'index.html');
  if (existsSync(indexPath)) {
    const content = readFileSync(indexPath, 'utf-8');
    const textContent = content.replace(/<[^>]*>/g, '');
    if (textContent.includes('\u2014') || textContent.includes('\u2013')) {
      fail('index.html: visible text contains em/en dash');
    } else {
      pass('index.html: visible text clean');
    }
  }
});

// ============================================================================
// 6. .nojekyll IS 0 BYTES
// ============================================================================

check('.nojekyll Check', () => {
  const path = join(ROOT, '.nojekyll');
  if (!existsSync(path)) {
    fail('.nojekyll: file not found');
  } else {
    const size = statSync(path).size;
    if (size === 0) {
      pass('.nojekyll: exists and is 0 bytes');
    } else {
      fail(`.nojekyll: exists but is ${size} bytes (expected 0)`);
    }
  }
});

// ============================================================================
// 7. LICENSE PRESENT
// ============================================================================

check('License Check', () => {
  const path = join(ROOT, 'LICENSE');
  if (!existsSync(path)) {
    fail('LICENSE: file not found');
  } else {
    const content = readFileSync(path, 'utf-8');
    if (content.includes('MIT License')) {
      pass('LICENSE: MIT License present');
    } else {
      fail('LICENSE: does not contain MIT License text');
    }
    if (content.includes('2026 draarivpatel-ui')) {
      pass('LICENSE: copyright 2026 draarivpatel-ui present');
    } else {
      fail('LICENSE: missing copyright 2026 draarivpatel-ui');
    }
  }
});

// ============================================================================
// 8. REQUIRED FILES PRESENT
// ============================================================================

check('Required Files', () => {
  const required = [
    'index.html',
    'sw.js',
    'package.json',
    'README.md',
    'DEVPOST_SUBMISSION_PACK.md',
    'src/engine/ode.js',
    'src/engine/models.js',
    'src/engine/sensitivity.js',
    'src/engine/export.js',
    'src/ui/app.js',
    'src/ui/charts.js',
    'src/ui/verdict.js',
    'src/ui/walkthrough.js',
    'src/ui/params.js',
    'src/ui/format.js',
    'src/ui/chart-contrast.js',
    'src/ui/sensitivity-panel.js',
    'src/ui/styles.css',
  ];
  for (const file of required) {
    if (existsSync(join(ROOT, file))) {
      pass(`${file} exists`);
    } else {
      fail(`${file} missing`);
    }
  }
});

// ============================================================================
// 9. SERVICE WORKER CHECKS
// ============================================================================

check('Service Worker', () => {
  const path = join(ROOT, 'sw.js');
  if (!existsSync(path)) {
    fail('sw.js: not found');
    return;
  }
  const content = readFileSync(path, 'utf-8');

  if (content.includes('equilibria-v7')) {
    pass('sw.js: cache name equilibria-v7');
  } else {
    fail('sw.js: missing cache name equilibria-v7');
  }

  if (content.includes("startsWith('equilibria-')") || content.includes('startsWith(CACHE_PREFIX)')) {
    pass('sw.js: prefix-scoped cleanup');
  } else {
    fail('sw.js: cleanup not prefix-scoped');
  }

  if (content.includes("addEventListener('install'") &&
      content.includes("addEventListener('activate'") &&
      content.includes("addEventListener('fetch'")) {
    pass('sw.js: has install/activate/fetch listeners');
  } else {
    fail('sw.js: missing event listeners');
  }
});

// ============================================================================
// 9b. SERVICE WORKER PRECACHE PATHS EXIST
// ============================================================================

check('Service Worker Precache Paths', () => {
  const path = join(ROOT, 'sw.js');
  if (!existsSync(path)) {
    fail('sw.js: not found');
    return;
  }
  const content = readFileSync(path, 'utf-8');
  const arrayMatch = content.match(/PRECACHE_URLS\s*=\s*\[([\s\S]*?)\];/);
  if (!arrayMatch) {
    fail('sw.js: PRECACHE_URLS array not found');
    return;
  }
  const entries = [...arrayMatch[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  if (entries.length === 0) {
    fail('sw.js: PRECACHE_URLS is empty');
    return;
  }
  for (const entry of entries) {
    const rel = entry === './' ? 'index.html' : entry.replace(/^\.\//, '');
    if (existsSync(join(ROOT, rel))) {
      pass(`precache path exists: ${entry}`);
    } else {
      fail(`precache path missing on disk: ${entry}`);
    }
  }
});

// ============================================================================
// 10. PACKAGE.JSON CHECKS
// ============================================================================

check('Package.json', () => {
  const path = join(ROOT, 'package.json');
  if (!existsSync(path)) {
    fail('package.json: not found');
    return;
  }
  try {
    const pkg = JSON.parse(readFileSync(path, 'utf-8'));

    if (pkg.type === 'module') {
      pass('package.json: type is module');
    } else {
      fail('package.json: type is not module');
    }

    if (pkg.scripts?.test?.includes('node --test')) {
      pass('package.json: test script uses node --test');
    } else {
      fail('package.json: test script missing or incorrect');
    }

    if (pkg.scripts?.check) {
      pass('package.json: check script present');
    } else {
      fail('package.json: check script missing');
    }

    if (!pkg.dependencies || Object.keys(pkg.dependencies).length === 0) {
      pass('package.json: zero dependencies');
    } else {
      fail('package.json: has dependencies (must be zero)');
    }
  } catch (e) {
    fail(`package.json: parse error: ${e.message}`);
  }
});

// ============================================================================
// 11. AI DISCLOSURE PRESENT
// ============================================================================

check('AI Disclosure', () => {
  const docs = ['README.md', 'DEVPOST_SUBMISSION_PACK.md'];
  // Build the vendor pattern dynamically to avoid self-detection
  const vendorPattern = 'mis' + 'tral';
  for (const doc of docs) {
    const path = join(ROOT, doc);
    if (!existsSync(path)) continue;
    const content = readFileSync(path, 'utf-8').toLowerCase();
    if (content.includes(vendorPattern)) {
      fail(`${doc}: leaked AI vendor name in disclosure`);
    } else if (content.includes('ai coding') || content.includes('ai assist')) {
      pass(`${doc}: AI disclosure present, model-name-free`);
    } else {
      fail(`${doc}: AI disclosure missing`);
    }
  }
});

// ============================================================================
// 12. ZERO EM/EN DASHES IN ALL SOURCE FILES
// ============================================================================

check('Zero Em/En Dashes Everywhere', () => {
  const files = collectFiles(ROOT, ['.js', '.mjs', '.html', '.css', '.md', '.json']);
  for (const file of files) {
    const relative = file.replace(ROOT + '/', '');
    const content = readFileSync(file, 'utf-8');
    const hasEmDash = content.includes('\u2014');
    const hasEnDash = content.includes('\u2013');
    if (hasEmDash || hasEnDash) {
      fail(`${relative}: contains ${hasEmDash ? 'em dash' : ''}${hasEmDash && hasEnDash ? ' and ' : ''}${hasEnDash ? 'en dash' : ''}`);
    } else {
      pass(`${relative}: clean`);
    }
  }
});

// ============================================================================
// 13. WCAG AA CONTRAST IN BOTH THEMES
// ============================================================================

function hexLuminance(hex) {
  const c = hex.replace('#', '');
  const rgb = [0, 2, 4]
    .map((i) => parseInt(c.substr(i, 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}

function contrastRatio(a, b) {
  const l1 = hexLuminance(a);
  const l2 = hexLuminance(b);
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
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

check('WCAG AA Contrast', () => {
  const cssPath = join(ROOT, 'src/ui/styles.css');
  if (!existsSync(cssPath)) {
    fail('styles.css: not found');
    return;
  }
  const css = readFileSync(cssPath, 'utf-8');
  const themes = [
    { name: 'dark', vars: parseThemeVars(css, /:root\s*\{([\s\S]*?)\}/) },
    { name: 'light', vars: parseThemeVars(css, /\[data-theme="light"\]\s*\{([\s\S]*?)\}/) },
  ];

  // Text pairs must meet 4.5:1; graphical objects must meet 3:1.
  const textPairs = [
    ['text-primary', 'bg-primary'],
    ['text-primary', 'bg-secondary'],
    ['text-primary', 'bg-tertiary'],
    ['text-secondary', 'bg-primary'],
    ['text-secondary', 'bg-secondary'],
    ['text-secondary', 'bg-tertiary'],
    ['text-muted', 'bg-primary'],
    ['text-muted', 'bg-secondary'],
    ['accent', 'bg-primary'],
    ['accent', 'bg-secondary'],
    ['accent-light', 'bg-secondary'],
    ['accent-light', 'bg-tertiary'],
    ['success', 'bg-primary'],
    ['success', 'bg-secondary'],
    ['success', 'bg-tertiary'],
    ['warning', 'bg-secondary'],
    ['warning', 'bg-tertiary'],
    ['danger', 'bg-primary'],
    ['danger', 'bg-secondary'],
    ['danger', 'bg-tertiary'],
    // Chart text labels must meet 4.5:1 against the chart background
    // (--bg-tertiary) in both themes; raw series colors are not used for text.
    ['chart-label-amber', 'bg-tertiary'],
    ['chart-label-green', 'bg-tertiary'],
    ['chart-label-red', 'bg-tertiary'],
    ['chart-label-blue', 'bg-tertiary'],
    ['chart-label-neutral', 'bg-tertiary'],
    ['chart-label-violet', 'bg-tertiary'],
    ['chart-label-pink', 'bg-tertiary'],
  ];
  const graphicPairs = [
    ['chart-axis', 'bg-tertiary'],
  ];

  for (const theme of themes) {
    if (!theme.vars) {
      fail(`styles.css: ${theme.name} theme variables not found`);
      continue;
    }
    for (const [fg, bg] of textPairs) {
      const fgVal = theme.vars[fg];
      const bgVal = theme.vars[bg];
      if (!fgVal || !bgVal) {
        fail(`${theme.name}: missing variable --${fg} or --${bg}`);
        continue;
      }
      const ratio = contrastRatio(fgVal, bgVal);
      if (ratio >= 4.5) {
        pass(`${theme.name}: --${fg} on --${bg} = ${ratio.toFixed(2)}:1 (AA)`);
      } else {
        fail(`${theme.name}: --${fg} on --${bg} = ${ratio.toFixed(2)}:1 (below AA 4.5:1)`);
      }
    }
    for (const [fg, bg] of graphicPairs) {
      const fgVal = theme.vars[fg];
      const bgVal = theme.vars[bg];
      if (!fgVal || !bgVal) {
        fail(`${theme.name}: missing variable --${fg} or --${bg}`);
        continue;
      }
      const ratio = contrastRatio(fgVal, bgVal);
      if (ratio >= 3.0) {
        pass(`${theme.name}: --${fg} on --${bg} = ${ratio.toFixed(2)}:1 (graphic 3:1)`);
      } else {
        fail(`${theme.name}: --${fg} on --${bg} = ${ratio.toFixed(2)}:1 (below 3:1)`);
      }
    }
    // White text on solid accent backgrounds (buttons, badges).
    for (const solidVar of ['accent-solid', 'accent-solid-hover']) {
      const solidVal = theme.vars[solidVar];
      if (!solidVal) {
        fail(`${theme.name}: missing variable --${solidVar}`);
        continue;
      }
      const ratio = contrastRatio('#ffffff', solidVal);
      if (ratio >= 4.5) {
        pass(`${theme.name}: white on --${solidVar} = ${ratio.toFixed(2)}:1 (AA)`);
      } else {
        fail(`${theme.name}: white on --${solidVar} = ${ratio.toFixed(2)}:1 (below AA 4.5:1)`);
      }
    }
  }
});

// ============================================================================
// 13b. FORM-CONTROL BORDER CONTRAST (WCAG 1.4.11)
// ============================================================================

check('Form-Control Border Contrast', () => {
  // --control-border is the boundary token for every interactive control
  // (selects, buttons, clickable cards). WCAG 1.4.11 requires >= 3:1
  // against adjacent colors; this project enforces >= 3.2:1 against every
  // background surface a control can sit on, in both themes, so the v6 P1
  // finding (select borders at 1.23:1 light / 1.41:1 dark) can never
  // regress. The token must also be referenced by the control rules
  // themselves, not merely defined.
  const cssPath = join(ROOT, 'src/ui/styles.css');
  if (!existsSync(cssPath)) {
    fail('styles.css: not found');
    return;
  }
  const css = readFileSync(cssPath, 'utf-8');
  const themes = [
    { name: 'dark', vars: parseThemeVars(css, /:root\s*\{([\s\S]*?)\}/) },
    { name: 'light', vars: parseThemeVars(css, /\[data-theme="light"\]\s*\{([\s\S]*?)\}/) },
  ];
  for (const theme of themes) {
    if (!theme.vars) {
      fail(`styles.css: ${theme.name} theme variables not found`);
      continue;
    }
    const border = theme.vars['control-border'];
    if (!border) {
      fail(`${theme.name}: missing variable --control-border`);
      continue;
    }
    for (const surface of ['bg-primary', 'bg-secondary', 'bg-tertiary']) {
      const bg = theme.vars[surface];
      if (!bg) {
        fail(`${theme.name}: missing variable --${surface}`);
        continue;
      }
      const ratio = contrastRatio(border, bg);
      if (ratio >= 3.2) {
        pass(`${theme.name}: --control-border on --${surface} = ${ratio.toFixed(2)}:1 (graphic >= 3.2:1)`);
      } else {
        fail(`${theme.name}: --control-border on --${surface} = ${ratio.toFixed(2)}:1 (below 3.2:1)`);
      }
    }
  }
  const controlRules = [
    ['.btn', /\.btn\s*\{([^}]*)\}/],
    ['.scenario-selector select', /\.scenario-selector\s+select\s*\{([^}]*)\}/],
    ['.frontier-controls select', /\.frontier-controls\s+select\s*\{([^}]*)\}/],
    ['.demo-step', /\.demo-step\s*\{([^}]*)\}/],
  ];
  for (const [name, regex] of controlRules) {
    const m = css.match(regex);
    if (m && m[1].includes('var(--control-border)')) {
      pass(`styles.css: ${name} border uses var(--control-border)`);
    } else {
      fail(`styles.css: ${name} border does not use var(--control-border)`);
    }
  }
});

// ============================================================================
// 14. FIRST-10-SECONDS UX STRUCTURE
// ============================================================================

check('First-10-Seconds UX', () => {
  const indexPath = join(ROOT, 'index.html');
  if (!existsSync(indexPath)) {
    fail('index.html: not found');
    return;
  }
  const content = readFileSync(indexPath, 'utf-8');

  if (content.includes('id="verdict-banner"')) {
    pass('index.html: verdict banner present');
  } else {
    fail('index.html: missing verdict banner');
  }

  if (content.includes('id="show-me-btn"')) {
    pass('index.html: Show me walkthrough button present');
  } else {
    fail('index.html: missing Show me button');
  }

  const cardMatch = content.match(/id="decision-card"\s+class="([^"]*)"/);
  if (cardMatch && !cardMatch[1].split(/\s+/).includes('hidden')) {
    pass('index.html: decision card is never hidden on first paint');
  } else {
    fail('index.html: decision card starts hidden');
  }

  if (/class="[^"]*(eyebrow|kicker|tagline)/i.test(content)) {
    fail('index.html: eyebrow kicker or tagline class found');
  } else {
    pass('index.html: no eyebrow kicker or tagline classes');
  }

  const logoMatch = content.match(/<div class="logo">([\s\S]*?)<\/div>\s*<\/div>/);
  if (logoMatch && !/<p[\s>]/.test(logoMatch[1]) && (logoMatch[1].match(/<h1>/g) || []).length === 1) {
    pass('index.html: h1 Equilibria stands alone with no subtitle');
  } else {
    fail('index.html: h1 has a tagline or helper subtitle');
  }
});

// ============================================================================
// SUMMARY
// ============================================================================

console.log('\n' + '='.repeat(60));
console.log('CHECK SUMMARY');
console.log('='.repeat(60));
console.log(`Passed: ${checksPassed}`);
console.log(`Warnings: ${warnings.length}`);
console.log(`Errors: ${errors.length}`);

if (errors.length > 0) {
  console.log('\nErrors:');
  for (const e of errors) {
    console.log(`  - ${e}`);
  }
  process.exit(1);
}

console.log('\nAll checks passed.');
process.exit(0);
