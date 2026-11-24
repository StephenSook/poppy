# Rating engine: Verify timing

Target: under 2 seconds on a laptop. This is a target, not a result, and no test asserts a wall-clock bound.

Each row is one recompute of the rating verdict at the stated plan and resample count, run in Node.js only. A row stays PLANNED, with no time stated, until the harness has run and written a measurement. Inputs are synthetic, and no real votes are used.

To record a measurement: `pnpm --filter @poppy/engine bench:node --date <YYYY-MM-DD>`.

| Plan | Resample count | Status | Elapsed ms | Engine | Machine | Date |
| --- | --- | --- | --- | --- | --- | --- |
| default (3 workflows, 20 tasks per workflow, 8 counted ballots per task per workflow, 40 seats, 12 ballots per seat, 4 tasks per workflow per seat) | 1000 | MEASURED | 5.997000000000014 | Node.js v22.23.5, V8 12.4.254.21-node.57 | Intel(R) Core(TM) i7-9700K CPU @ 3.60GHz x8, win32 x64 | 2026-11-24 |
| six-workflow (6 workflows, 20 tasks per workflow, 8 counted ballots per task per workflow, 80 seats, 12 ballots per seat, 2 tasks per workflow per seat) | 1000 | MEASURED | 3.193399999999997 | Node.js v22.23.5, V8 12.4.254.21-node.57 | Intel(R) Core(TM) i7-9700K CPU @ 3.60GHz x8, win32 x64 | 2026-11-24 |
