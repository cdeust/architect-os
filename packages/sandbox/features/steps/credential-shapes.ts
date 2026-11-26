import assert from 'node:assert/strict';
import { findCredential } from '../../src/credential-shapes.js';
import { Then } from './helpers.js';

/** The text of a step, as JSON string content: `​` in the feature is a zero width space. */
const text = (raw: string): string => JSON.parse(`"${raw}"`) as string;

Then('the text {string} holds the credential {string}', function (raw: string, name: string) {
  assert.equal(findCredential(text(raw)), name);
});

Then('the text {string} holds no credential', function (raw: string) {
  assert.equal(findCredential(text(raw)), undefined);
});
