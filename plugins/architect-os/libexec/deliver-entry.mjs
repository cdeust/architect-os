import { main } from '../lib/deliver.mjs';

process.exitCode = main(process.argv.slice(2));
