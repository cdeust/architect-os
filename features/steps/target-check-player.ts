// Steps of features/repository/target-check-player.feature: the player of a check as `upstreamDependencies` composes it.
import { upstreamDependencies } from '../../tools/deliver/src/main.js';
import { stored, When } from './helpers.js';

When(
  'the upstream command of this checkout plays the target check {string} in the worktree',
  async function (command: string) {
    const play = upstreamDependencies(process).player(stored<string>(this, 'cwd'));
    const check = { name: 'test', command: command.split(' '), limitSeconds: 600 };
    // The limit is the one of a check that never ends: this one does.
    this.state['targetCheck'] = await play(check, () => () => undefined);
  },
);
