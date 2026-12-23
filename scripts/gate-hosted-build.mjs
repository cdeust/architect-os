// @ts-check
import './require-sandbox-room.mjs';
import { deliverDependencies, runHostedGate } from '../tools/deliver/src/main.ts';
import { prepareGateTree } from './build-bundle.mjs';

// The publisher trusts only the result of this job. There is deliberately no job output, receipt or file supplied by the
// checkout to the publisher.
export async function gateHostedBuild() {
  const { verify, ...candidate } = await prepareGateTree();
  await runHostedGate(deliverDependencies(process), candidate);
  verify();
}

if (import.meta.main) {
  try {
    await gateHostedBuild();
  } catch (error) {
    const reason = error instanceof Error ? error.message : '';
    console.error(/^BUILD_[A-Z_]+$/.test(reason) ? reason : 'BUILD_GATE_FAILED');
    process.exitCode = 1;
  }
}
