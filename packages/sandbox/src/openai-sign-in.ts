/** Explicit installation command. Step never imports this entry point. */
import '@architect-os/sandbox/require-run';
import { signInCommand } from './host-settings.js';
import { localOpenAICommand } from './local-docker.js';
process.exitCode = await localOpenAICommand(process, () => signInCommand(process));
