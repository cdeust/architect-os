/** Owner-run observation, never an automatic Step or hosted workflow. */
import '@architect-os/sandbox/require-run';
import { catalogueCommand } from './subscription-catalogue.js';
process.exitCode = await catalogueCommand(process);
