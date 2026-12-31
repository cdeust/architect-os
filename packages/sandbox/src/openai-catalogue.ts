/** Owner-run observation, never an automatic Step or hosted workflow. */
import '@architect-os/sandbox/require-run';
import { catalogueCommand } from './subscription-catalogue.js';
import { localOpenAICommand } from './local-docker.js';
process.exitCode = await localOpenAICommand(process, () => catalogueCommand(process));
