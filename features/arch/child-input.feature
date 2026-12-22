Feature: no synchronous launch is given the option input (docs/design/journal/417.md)
  Every program that reads an input from a synchronous launch gets it from withInput
  (packages/sandbox/src/child-input.ts): on macOS, the option `input` of spawnSync, execFileSync and execSync can leave
  the program and Node waiting for each other for ever as soon as the input is longer than 65536 bytes.

  The files read are the TypeScript and JavaScript files git tracks or would track, tests included: a test that waits
  for ever stops the gate as production code would. One file is left out: bench/child-input/measure.mjs, which measures
  the wait and so must cause it.

  Options that the call does not spell out are refused as well, for the text does not say what they give: a name, a
  spread of a name, arguments spread in the call, a computed key, a launch imported under another name or called through `call`. What the rule cannot
  see: a second argument given by its name, read as the arguments of the program; a launch kept in a variable; code held
  in a string.

  It is under features/arch, which the mutation profile leaves out; why is written in cucumber.mjs.

  Scenario: no file of the repository gives the option to a synchronous launch
    Then no file but "bench/child-input/measure.mjs" gives the option input to a synchronous launch

  Scenario Outline: the rule refuses <code>
    Then the code "<code>" may give the option input to a synchronous launch

    Examples:
      | code                                                             |
      | spawnSync('cat', [], { input, env: {} });                        |
      | spawnSync('cat', { env: {}, input: text });                      |
      | execFileSync('cat', [], { 'input': text });                      |
      | child.execSync('cat', { input: text });                          |
      | spawnSync('cat', [], { ['input']: text });                       |
      | spawnSync('cat', [], { [key]: text });                           |
      | spawnSync('cat', [], { ...(empty ? {} : { input: text }) });     |
      | spawnSync('cat', [], { ...(text && { input: text }) });          |
      | spawnSync('cat', [], { ...(given ?? { input: text }) });         |
      | spawnSync('cat', [], { ...options });                            |
      | spawnSync('cat', [], { input: text } as Options);                |
      | spawnSync('cat', [], { input: text } satisfies Options);         |
      | spawnSync('cat', [], options);                                   |
      | execSync('cat', options);                                        |
      | spawnSync('cat', [], Object.assign({}, { input: text }));        |
      | child['spawnSync']('cat', [], { input: text });                  |
      | (0, spawnSync)('cat', [], { input: text });                      |
      | spawnSync(...call);                                              |
      | spawnSync('cat', ...rest);                                       |
      | execFileSync('cat', given ? { input: text } : {});               |
      | execFileSync('cat', given && { input: text });                   |
      | spawnSync!('cat', [], { input: text });                          |
      | spawnSync.call(null, 'cat', [], { input: text });                |
      | import { spawnSync as run } from 'node:child_process';           |

  Scenario Outline: the rule lets through <code>
    Then the code "<code>" gives no option input to a synchronous launch

    Examples:
      | code                                                                   |
      | withInput(input, (stdin) => spawnSync('cat', [], { stdio: [stdin] })); |
      | spawnSync('cat', [], { env: { input: 'a variable' } });                |
      | spawnSync('cat', [], { env: { ...input } });                           |
      | spawnSync('cat', [], { ...(root && { cwd: root }) });                  |
      | spawnSync('cat', args);                                                |
      | spawnSync('cat', ['-n', ...args]);                                     |
      | spawnSync('cat', given ? args : []);                                   |
      | spawnSync('cat', args, undefined);                                     |
      | execSync('cat');                                                       |
      | render({ input: text });                                               |
      | import { spawnSync } from 'node:child_process';                        |
