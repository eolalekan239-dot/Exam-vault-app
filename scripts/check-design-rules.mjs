#!/usr/bin/env node
/**
 * Design rules for the app's code (Master UI v3, "Sweep"):
 *   - no hex, rgb() or rgba() colours outside src/theme/: screens use the theme's tokens;
 *   - no ActivityIndicator: loading uses the shared skeletons and shimmer.
 *
 * Usage: npm run check:design   (exits 1 and lists each line that breaks a rule)
 *
 * app.json and scripts/render-scv-logo.mjs are outside src/ on purpose: native config and the
 * logo renderer run before the app's JavaScript and can't read the theme.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const src = join(root, 'src');
const theme = join(src, 'theme') + sep;

const rules = [
  { name: 'colour literal (use a theme token)', test: /['"`]#[0-9a-fA-F]{3}(?:[0-9a-fA-F]{3}(?:[0-9a-fA-F]{2})?)?['"`]|\brgba?\(/ },
  { name: 'ActivityIndicator (use a skeleton or Shimmer)', test: /\bActivityIndicator\b/ },
];

function* files(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* files(path);
    else if (/\.(ts|tsx|js|jsx)$/.test(entry.name)) yield path;
  }
}

const problems = [];
for (const file of files(src)) {
  if (file.startsWith(theme)) continue;
  readFileSync(file, 'utf8')
    .split('\n')
    .forEach((line, i) => {
      for (const rule of rules) if (rule.test.test(line)) problems.push(`${relative(root, file)}:${i + 1}  ${rule.name}\n    ${line.trim().slice(0, 140)}`);
    });
}

if (problems.length) {
  console.error(`${problems.length} design rule problem${problems.length === 1 ? '' : 's'}:\n${problems.join('\n')}`);
  process.exit(1);
}
console.log('Design rules: no colour literals outside src/theme/, no ActivityIndicator.');
