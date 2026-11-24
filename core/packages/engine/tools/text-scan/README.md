# Static text scan

`scan.ts` checks the whole `core/` folder for app names and product-name case. Vitest runs that check (`text-scan.test.ts`).

## Sealed-text scan (`scan:sealed`)

`sealed-cli.ts` checks `core/` for sealed task text. Run it by hand, on the machine where the sealed file lives:

```
$env:SEALED_TASKS_FILE = '<path to local JSON array of strings>'
pnpm --filter @poppy/engine scan:sealed
```

- The sealed file never enters the repo.
- CI does not run this script.
- It exits non-zero when the variable is unset, empty or unreadable, when the file is not a JSON array, when any entry cannot be checked (not a string, empty, or shorter than the minimum length; reported by index and length, never by text), when the list is empty, when too few files are walked, or when anything matches.
- It exits 0 only when at least one sealed text was checked and nothing matched.
- It runs as plain Node through type stripping (Node 22.18 or later, and 24). It adds no dependency.
