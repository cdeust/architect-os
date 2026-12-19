// The mode of the terminal a gate read (journal §333): every scenario that keeps its typist in `typist` asks it here.
import assert from 'node:assert/strict';
import { Then } from '@cucumber/cucumber';
import type { Typist } from '../typist.js';

/** The gate made the terminal raw to drop all it held, then gave it back its mode. */
Then(
  /^the terminal is back in its usual mode( and holds nothing)?$/,
  function (this: { state: Record<string, unknown> }, empty?: string) {
    const typed = this.state['typist'] as Typist;
    assert.equal(typed.wasRaw(), true);
    assert.equal(typed.stdin.isRaw, false);
    if (empty) assert.equal(typed.held(), '');
  },
);
