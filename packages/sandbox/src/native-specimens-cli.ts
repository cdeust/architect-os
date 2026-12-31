/** Explicit subscription replay installation command; never a hosted workflow. */
import '@architect-os/sandbox/require-sandbox-room';
import { runNativeSpecimens } from './native-specimens.js';
import { localOpenAICommand } from './local-docker.js';
process.exitCode = await localOpenAICommand(process, () => runNativeSpecimens(process));
