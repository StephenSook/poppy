#!/usr/bin/env node
// Fails when a tracked text file holds an em dash, an en dash or a curly quote (team writing rule).
// Usage: node scripts/guards/no-dash.mjs   Exit 0 clean, 1 on any match.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const BANNED = /[–—‘’“”]/;
const NAMES = { '–': 'en dash', '—': 'em dash', '‘': 'curly quote', '’': 'curly quote', '“': 'curly quote', '”': 'curly quote' };

const files = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean);
let hits = 0;
for (const file of files) {
  let text;
  try {
    text = readFileSync(file);
  } catch {
    continue;
  }
  if (text.includes(0)) continue; // binary
  const lines = text.toString('utf8').split('\n');
  lines.forEach((line, index) => {
    const match = BANNED.exec(line);
    if (match) {
      hits += 1;
      console.error(`${file}:${index + 1}: ${NAMES[match[0]]}`);
    }
  });
}
console.log(`no-dash: ${files.length} tracked file(s) checked, ${hits} line(s) with a banned character`);
process.exitCode = hits > 0 ? 1 : 0;
