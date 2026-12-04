import { main } from './cli.js';

// The only place the process status is set. Nothing in the package calls process.exit.
process.exitCode = await main(process.argv.slice(2));
