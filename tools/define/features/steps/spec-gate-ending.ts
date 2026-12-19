// How a planning run ends at the gate of the specification (journal §333), on the scripted producer of
// spec-host-recovery.ts: a run whose specification the operator did not accept as shown leaves no Define and no Plan.
import assert from 'node:assert/strict';
import { Then } from '@cucumber/cucumber';
import { driveSpec } from '../../src/application/drive-spec.js';
import { specificationOf } from './define-gate-producer.js';
import { fixture, passedProducer } from './spec-host-recovery.js';

Then(
  'the gate of the specification ends {string} with {string}',
  async function (change: string, ending: string) {
    const { host, files, config, gate } = fixture();
    host.call = passedProducer(config, change).call;
    gate.accept = change !== 'stopped at the gate';
    if (change === 'specification changed after the gate') {
      const shown = host.acceptSpecification;
      host.acceptSpecification = async (document) => {
        host.specification = (define, review) => specificationOf(define, review) + 'changed\n';
        return shown(document);
      };
    }
    const drive = driveSpec(host, config, false);
    if (ending === 'failed') {
      assert.equal((await drive).status, 'failed');
      assert.equal(host.load()?.define_acceptance, undefined);
    } else await assert.rejects(drive, new RegExp(`^Error: ${ending}$`));
    // No Define and no Plan leave a run whose specification the operator did not accept as shown.
    assert.equal(files.size, 0);
    const asked = [
      'no gate',
      'accepted on the disk of Spec',
      'reordered options',
      'multi select',
      'third option',
      'free question',
      'reworded question',
    ];
    assert.equal(gate.shown.length, asked.includes(change) ? 0 : 1);
  },
);
