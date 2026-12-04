import { resolve } from 'node:path';
import { checkApiClientDeps } from '../apiClientDeps.js';

const root = process.argv[2] ?? resolve(import.meta.dirname, '..', '..', '..', '..', '..');
let failures: string[];
try {
  failures = checkApiClientDeps(root);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
if (failures.length > 0) {
  for (const failure of failures) console.error(failure);
  process.exit(1);
}
console.log('check:api-client-deps ok');
