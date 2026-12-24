import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import {
  buildClaimsSchema,
  claimLine,
  claimsBlock,
  parseClaims,
  renderClaims,
  type GivenClaim,
} from '../../src/build-claims.js';
import { PKG, Then, When, stored } from './helpers.js';

type Json = Record<string, any>;

const claim = (): Json => ({
  brief_item: 'Keep the list in one file',
  instead: 'Two files',
  evidence: [{ file: 'src/a.ts', line: 3 }, { command: 'npm test' }],
});
const block = (): Json => ({ claims: [claim()] });

const DEFECTS: Record<string, (b: Json) => unknown> = {
  'no claims key': (b) => delete b['claims'],
  'an extra key at the top': (b) => (b['note'] = 'x'),
  'a missing brief item': (b) => delete b['claims'][0]['brief_item'],
  'an empty brief item': (b) => (b['claims'][0]['brief_item'] = ''),
  'a brief item on two lines': (b) => (b['claims'][0]['brief_item'] = 'a\n## Verdict'),
  'a missing instead': (b) => delete b['claims'][0]['instead'],
  'an empty instead': (b) => (b['claims'][0]['instead'] = ''),
  'an instead with a carriage return': (b) => (b['claims'][0]['instead'] = 'a\rb'),
  'a missing evidence': (b) => delete b['claims'][0]['evidence'],
  'no evidence': (b) => (b['claims'][0]['evidence'] = []),
  'a proof with a file and a command': (b) =>
    (b['claims'][0]['evidence'] = [{ file: 'src/a.ts', line: 3, command: 'npm test' }]),
  'a file proof without its line': (b) => (b['claims'][0]['evidence'] = [{ file: 'src/a.ts' }]),
  'a file proof on line 0': (b) => (b['claims'][0]['evidence'][0]['line'] = 0),
  'a file proof on a fractional line': (b) => (b['claims'][0]['evidence'][0]['line'] = 1.5),
  'an empty file': (b) => (b['claims'][0]['evidence'][0]['file'] = ''),
  'a file on two lines': (b) => (b['claims'][0]['evidence'][0]['file'] = 'a\nb'),
  'an empty command': (b) => (b['claims'][0]['evidence'][1]['command'] = ''),
  'a command on two lines': (b) => (b['claims'][0]['evidence'][1]['command'] = 'a\nb'),
  'an extra key in a claim': (b) => (b['claims'][0]['note'] = 'x'),
};

/** The outcome of `claimsBlock` as a scenario writes it: `absent`, `invalid "<reason>"` or `found <json>`. */
const outcome = (report: string): string => {
  const found = claimsBlock(report);
  if (found.state === 'absent') return 'absent';
  if (found.state === 'invalid') return `invalid ${JSON.stringify(found.reason)}`;
  return `found ${JSON.stringify(found.raw)}`;
};

/** A report whose block body is `{"claims":[]}` padded with blanks to `bytes` bytes. */
const padded = (bytes: number): string => {
  const body = '{"claims":[]}';
  return `\`\`\`claims\n${body}${' '.repeat(bytes - body.length)}\n\`\`\``;
};

Then('the committed build claims schema is the JSON schema of the claims contract', function () {
  const committed: unknown = JSON.parse(
    readFileSync(join(PKG, 'prompts', 'build-claims.schema.json'), 'utf8'),
  );
  assert.deepEqual(
    committed,
    JSON.parse(JSON.stringify(z.toJSONSchema(buildClaimsSchema(), { target: 'draft-07' }))),
  );
});

When('the host reads the claims block of the report {string}', function (report: string) {
  // Gherkin reads \n in a table cell as a line end; \r is written as is and read here as a carriage return.
  this.state['claimsOutcome'] = outcome(
    report.replaceAll('\\r', '\r').replaceAll('\\t', '\t').replaceAll('\\n', '\n'),
  );
});

Then('the claims block is {}', function (expected: string) {
  assert.equal(stored<string>(this, 'claimsOutcome'), expected);
});

Then('a claims block whose body has {int} bytes is found', function (bytes: number) {
  assert.equal(outcome(padded(bytes)), 'found {"claims":[]}');
});

When('the host validates the claims:', function (text: string) {
  this.state['given'] = parseClaims(JSON.parse(text));
});

Then('the given claims are:', function (expected: string) {
  assert.deepEqual(stored<GivenClaim[]>(this, 'given'), JSON.parse(expected));
});

Then(
  '{int} claims of {int} proofs each, whose texts have {int} characters, are all given to the reviews',
  function (count: number, proofs: number, length: number) {
    const one = {
      brief_item: 'b'.repeat(length),
      instead: 'i'.repeat(length),
      evidence: [
        ...Array.from({ length: proofs - 1 }, () => ({ command: 'c'.repeat(length / 100) })),
        { file: 'f'.repeat(length), line: 1 },
      ],
    };
    const raw = JSON.stringify({ claims: Array.from({ length: count }, () => one) });
    const found = claimsBlock(`\`\`\`claims\n${raw}\n\`\`\``);
    assert.ok(found.state === 'found');
    const given = parseClaims(found.raw);
    assert.deepEqual(
      given.map(({ id }) => id),
      Array.from({ length: count }, (_, index) => `CL-${index + 1}`),
    );
    const lines = renderClaims(given)
      .split('\n')
      .filter((line) => line.startsWith('{'));
    assert.deepEqual(
      lines.map((line) => JSON.parse(line) as GivenClaim),
      given,
    );
  },
);

Then(
  'the reviews are told that {int} claims may not be all of them: {word}',
  function (count: number, told: string) {
    const rendered = renderClaims(parseClaims({ claims: Array.from({ length: count }, claim) }));
    const line = `The build was asked for at most 20 claims and gave ${count}: it may have departed from the brief elsewhere without saying so. Do not take this list as complete.`;
    assert.equal(rendered.endsWith(`\n\`\`\`\n\n${line}\n`), told === 'yes');
    assert.equal(rendered.includes('Do not take this list'), told === 'yes');
  },
);

When('I break a copy of a valid claims block with {}', function (defect: string) {
  const breakIt = DEFECTS[defect];
  assert.ok(breakIt, `no defect named "${defect}"`);
  const broken = block();
  assert.doesNotThrow(() => parseClaims(block()));
  breakIt(broken);
  this.state['brokenClaims'] = broken;
});

Then('validating the broken claims block fails', function () {
  assert.throws(() => parseClaims(stored(this, 'brokenClaims')), z.ZodError);
});

Then(
  'the block of the claim with the brief item {string} and the instead {string} is:',
  function (briefItem: string, instead: string, expected: string) {
    const [given] = parseClaims({
      claims: [
        {
          brief_item: JSON.parse(`"${briefItem}"`) as string,
          instead: JSON.parse(`"${instead}"`) as string,
          evidence: [{ command: 'true' }],
        },
      ],
    });
    this.state['injected'] = given;
    assert.equal(renderClaims([given!]), `${expected}\n`);
  },
);

Then('the quoted line of that claim parses back to the claim', function () {
  const given = stored<GivenClaim>(this, 'injected');
  assert.deepEqual(JSON.parse(claimLine(given)), given);
  assert.equal(claimLine(given).split(/[\n\r\u2028\u2029`]/).length, 1);
});

Then(
  'the quoted line of a claim whose brief item is {string} holds {string}',
  function (text: string, part: string) {
    const [given] = parseClaims({
      claims: [
        { brief_item: JSON.parse(`"${text}"`) as string, instead: 'i', evidence: [{ command: 'true' }] },
      ],
    });
    const line = claimLine(given!);
    assert.ok(line.includes(part), `${line} does not hold ${part}`);
    assert.doesNotMatch(line, /[`\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u);
    assert.deepEqual(JSON.parse(line), given);
  },
);
