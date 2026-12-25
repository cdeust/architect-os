// The entry of the programs of the merge chain, run by a step of pipeline-after-merge.yml with plain Node:
// `node tools/workflow-programs/src/cli.ts resolve|verdict|merge|test|close|again`. Entry point only: the programs are `main.ts`.
import { programDependencies, runProgram } from '#workflow-programs/main.js';

process.exitCode = await runProgram(programDependencies(process));
