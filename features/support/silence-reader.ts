/**
 * What a job that holds no tree takes to say that GitHub did not answer: the programs that say it and the proved tables,
 * from the commit of main that its run has (docs/design/journal/445.md).
 */
export const SILENCE_READER = {
  name: 'Checkout the reader of a silence, from this run',
  uses: 'actions/checkout@d23441a48e516b6c34aea4fa41551a30e30af803',
  with: {
    ref: '${{ github.sha }}',
    'fetch-depth': 1,
    'persist-credentials': false,
    'sparse-checkout': '/.github/claude/decisions.py\n/.github/claude/silence.py\n/rattle/tables/\n',
    'sparse-checkout-cone-mode': false,
  },
};
