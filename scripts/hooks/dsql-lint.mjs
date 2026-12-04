#!/usr/bin/env node
// Checks migration files against the DSQL rules in .kiro/steering/database.md.
//
// Usage: node scripts/hooks/dsql-lint.mjs [file.sql | dir ...]
// With no arguments it checks every .sql file in core/packages/db/drizzle.
// Exit 0 when every file passes, 1 when any file breaks a rule, 2 on a usage error.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_DIR = 'core/packages/db/drizzle';

/** Removes comments and quoted text, so a ';' or keyword inside them is not counted. */
function stripNoise(sql) {
  return sql
    .replace(/--[^\n]*/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/'(?:[^']|'')*'/g, "''")
    .replace(/"(?:[^"]|"")*"/g, '""');
}

export function lintMigration(sql) {
  const problems = [];
  const code = stripNoise(sql);
  const statements = code.split(';').filter((part) => part.trim().length > 0);
  if (statements.length > 1) {
    problems.push(`holds ${statements.length} statements; DSQL allows one DDL statement per transaction`);
  }
  if (/\bCREATE\s+(?:UNIQUE\s+)?INDEX\b(?!\s+ASYNC\b)/i.test(code)) {
    problems.push('creates an index without ASYNC');
  }
  if (/\bTRIGGER\b/i.test(code)) {
    problems.push('declares a trigger; DSQL has no triggers');
  }
  if (/arn:aws/i.test(sql)) {
    problems.push('contains "arn:aws"; IAM mappings belong to the deploy step');
  }
  if (/\bALTER\s+TABLE\b[\s\S]*\bADD\s+CONSTRAINT\b[\s\S]*\bFOREIGN\s+KEY\b/i.test(code) && !/\bNOT\s+VALID\b/i.test(code)) {
    problems.push('adds a foreign key with ALTER TABLE without NOT VALID');
  }
  if (/\bTRUNCATE\b/i.test(code)) {
    problems.push('uses TRUNCATE; use DELETE');
  }
  if (/\bCREATE\s+(?:TEMP|TEMPORARY)\s+TABLE\b/i.test(code)) {
    problems.push('creates a temporary table; use a CTE');
  }
  return problems;
}

function collect(paths) {
  const files = [];
  for (const path of paths) {
    if (statSync(path).isDirectory()) {
      for (const name of readdirSync(path).sort()) {
        if (name.endsWith('.sql')) files.push(join(path, name));
      }
    } else if (path.endsWith('.sql')) {
      files.push(path);
    }
  }
  return files;
}

function main(argv) {
  let files;
  try {
    files = collect(argv.length > 0 ? argv : [DEFAULT_DIR]);
  } catch (error) {
    console.error(`dsql-lint: ${error.message}`);
    return 2;
  }
  let failed = 0;
  for (const file of files) {
    const problems = lintMigration(readFileSync(file, 'utf8'));
    for (const problem of problems) {
      console.error(`${file}: ${problem}`);
    }
    if (problems.length > 0) failed += 1;
  }
  console.log(`dsql-lint: ${files.length} file(s) checked, ${failed} failed`);
  return failed > 0 ? 1 : 0;
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  process.exitCode = main(process.argv.slice(2));
}
