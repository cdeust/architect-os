Feature: no synchronous launch is given the option input (docs/design/journal/417.md)
  Every program that reads an input from a synchronous launch gets it from withInput
  (packages/sandbox/src/child-input.ts): on macOS, the option `input` of spawnSync, execFileSync and execSync can leave
  the program and Node waiting for each other for ever as soon as the input is longer than 65536 bytes.

  The files read are the TypeScript and JavaScript files git tracks or would track, tests included: a test that waits
  for ever stops the gate as production code would. One file is left out: bench/child-input/measure.mjs, which measures
  the wait and so must cause it. What the rule cannot see: options built elsewhere and given by their name.

  It is under features/arch, which the mutation profile leaves out; why is written in cucumber.mjs.

  Scenario: no file of the repository gives the option to a synchronous launch
    Then no file but "bench/child-input/measure.mjs" gives the option input to a synchronous launch

  Scenario Outline: the rule sees the option in <code>
    Then the code "<code>" gives the option input to a synchronous launch

    Examples:
      | code                                                                   |
      | spawnSync('cat', [], { input, env: {} });                              |
      | spawnSync('cat', { env: {}, input: text });                            |
      | execFileSync('cat', [], { 'input': text });                            |
      | child.execSync('cat', { input: text });                                |
      | spawnSync('cat', [], { ...(text === '' ? {} : { input: text }) });     |

  Scenario Outline: the rule lets through <code>
    Then the code "<code>" gives no option input to a synchronous launch

    Examples:
      | code                                                                   |
      | withInput(input, (stdin) => spawnSync('cat', [], { stdio: [stdin] })); |
      | spawnSync('cat', [], { env: { input: 'a variable' } });                |
      | spawnSync('cat', [], { env: { ...input } });                           |
      | render({ input: text });                                               |
