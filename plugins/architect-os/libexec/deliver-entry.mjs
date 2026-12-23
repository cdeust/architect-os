import { main } from '../lib/deliver.mjs';

process.exitCode = await main(process.argv.slice(2));
