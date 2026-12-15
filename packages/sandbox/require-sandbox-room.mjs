// Entry backstop of the scripts that start a sandbox, executable by plain Node before an install: the admission
// first, then the room of the socket of a sandbox under the temporary folder of the run (src/socket-room.ts).
import { requireAdmittedRun } from './src/runtime-context.ts';
import { requireSandboxRoom } from './src/socket-room.ts';
requireAdmittedRun();
requireSandboxRoom();
