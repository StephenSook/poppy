# Static text scan

`scan.ts` checks the whole `core/` folder for app names and product-name case. Vitest runs that check (`text-scan.test.ts`).

Only files with a known binary extension, the generated and dependency folders, and `*.tsbuildinfo` are skipped. Any other file that cannot be decoded as UTF-8 or as UTF-16 with a BOM (including a file holding a NUL byte) produces an `undecodable-file` finding that names the path and a fixed reason (`invalid-utf8`, `invalid-utf16` or `nul-byte`). It never includes file content. The scan fails on it.

## Sealed-text scan (`scan:sealed`)

`sealed-cli.ts` checks `core/` for sealed task text. Run it by hand, on the machine where the sealed file lives:

```
$env:SEALED_TASKS_FILE = '<path to local JSON array of strings>'
pnpm --filter @poppy/engine scan:sealed
```

- The sealed file never enters the repo.
- CI does not run this script.
- It exits non-zero when the variable is unset or empty, when the file cannot be read (only the error code is printed), when the file is not valid JSON or not a JSON array (a fixed message is printed, never the parser message), when any entry cannot be checked (not a string, empty, shorter than the minimum length, or holding a control character other than tab, newline and carriage return; reported by index, reason and length, never by text), when the list is empty, when too few files are walked, or when anything matches (including an undecodable file).
- It exits 0 only when at least one sealed text was checked and nothing matched.
- It runs as plain Node through type stripping (Node 22.18 or later, and 24). It adds no dependency.
