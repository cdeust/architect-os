/** The example step file the scenarios of the step file parse, and the edits that make it an edge case or a defect. */
export const example = (): Record<string, any> => ({
  build: { model: 'claude-sonnet-5-5', effort: 'medium', limitSeconds: 2400 },
  reviews: [{ name: 'correctness', model: 'claude-opus-5-5', effort: 'high', limitSeconds: 900 }],
});

export const reviewNamed = (name: string) => ({
  name,
  model: 'claude-opus-5-5',
  effort: 'high',
  limitSeconds: 900,
});

export const scoutNamed = (name: string) => ({
  name,
  model: 'claude-haiku-5-5',
  effort: 'low',
  limitSeconds: 300,
});

export const checkNamed = (name: string) => ({ name, command: ['npm', 'run', 'types'], limitSeconds: 600 });

export const withCheck = (s: Record<string, any>) => (s['checks'] = [checkNamed('types')]);

const withScout = (s: Record<string, any>) => (s['scouts'] = [scoutNamed('files')]);

/** The fresh inputs of a step: on, two inputs, a session, a fixed runner. */
export const freshPolicy = () => ({
  enabled: true,
  count: 2,
  model: 'claude-opus-5-5',
  effort: 'high',
  limitSeconds: 1200,
  runner: { command: ['npx', 'cucumber-js', '--profile', 'replay'], limitSeconds: 600 },
  runnerFiles: ['cucumber.mjs', 'features/support/world.ts'],
});

export const withFresh = (s: Record<string, any>) => (s['freshInputs'] = freshPolicy());

/** Copies of the example that the schema accepts: the edge of each rule of `checks`. */
export const EDGES: Record<string, (s: Record<string, any>) => unknown> = {
  'eight checks': (s) => (s['checks'] = Array.from({ length: 8 }, (_, i) => checkNamed(`c${i}`))),
  'a check name of 32 characters': (s) => (s['checks'] = [checkNamed('a'.repeat(32))]),
  'a check argv of one argument': (s) => (withCheck(s), (s['checks'][0]['command'] = ['npm'])),
  'a check argv of 32 arguments': (s) => (withCheck(s), (s['checks'][0]['command'] = Array(32).fill('x'))),
  'a check argument of one character': (s) => (withCheck(s), (s['checks'][0]['command'] = ['x'])),
  'a check argument of 300 characters': (s) => (
    withCheck(s),
    (s['checks'][0]['command'] = ['x'.repeat(300)])
  ),
  'a check argument with a space, a quote and a tab': (s) => (
    withCheck(s),
    (s['checks'][0]['command'] = ['a b"c\td'])
  ),
  'a check limit of 1': (s) => (withCheck(s), (s['checks'][0]['limitSeconds'] = 1)),
  'a replay of one argument, one second and one replay': (s) =>
    (s['replay'] = { command: ['x'], limitSeconds: 1, maxPerReview: 1 }),
  'a replay of 32 arguments, 7200 seconds and 16 replays': (s) =>
    (s['replay'] = { command: Array(32).fill('npx'), limitSeconds: 7200, maxPerReview: 16 }),
  'a security review and a conformity review': (s) =>
    (s['reviews'] = [
      { ...s['reviews'][0], name: 's', dimension: 'security' },
      { ...s['reviews'][0], name: 'c', dimension: 'conformity' },
    ]),
  'a check limit of 7200': (s) => (withCheck(s), (s['checks'][0]['limitSeconds'] = 7200)),
  'fresh inputs turned off': (s) => (withFresh(s), (s['freshInputs']['enabled'] = false)),
  'a count of 1 fresh input': (s) => (withFresh(s), (s['freshInputs']['count'] = 1)),
  'a count of 16 fresh inputs': (s) => (withFresh(s), (s['freshInputs']['count'] = 16)),
  'a fresh runner of one argument': (s) => (withFresh(s), (s['freshInputs']['runner']['command'] = ['x'])),
  'a fresh runner of 32 arguments': (s) => (
    withFresh(s),
    (s['freshInputs']['runner']['command'] = Array(32).fill('x'))
  ),
  'a fresh runner limit of 7200': (s) => (withFresh(s), (s['freshInputs']['runner']['limitSeconds'] = 7200)),
  'a fresh session effort of max': (s) => (withFresh(s), (s['freshInputs']['effort'] = 'max')),
  'one runner file': (s) => (withFresh(s), (s['freshInputs']['runnerFiles'] = ['cucumber.mjs'])),
  'sixteen runner files': (s) => (
    withFresh(s),
    (s['freshInputs']['runnerFiles'] = Array.from({ length: 16 }, (_, i) => `f${i}.mjs`))
  ),
  'a runner file of 300 characters': (s) => (
    withFresh(s),
    (s['freshInputs']['runnerFiles'] = ['x'.repeat(300)])
  ),
  'a fresh validator': (s) => (
    withFresh(s),
    (s['freshInputs']['validate'] = { command: ['npx', 'cucumber-js', '--dry-run'], limitSeconds: 60 })
  ),
  'a fresh validator of 32 arguments and a limit of 7200': (s) => (
    withFresh(s),
    (s['freshInputs']['validate'] = { command: Array(32).fill('x'), limitSeconds: 7200 })
  ),
};

export const DEFECTS: Record<string, (s: Record<string, any>) => unknown> = {
  'a replay without a command': (s) => (s['replay'] = { limitSeconds: 60, maxPerReview: 2 }),
  'a replay of an empty command': (s) => (s['replay'] = { command: [], limitSeconds: 60, maxPerReview: 2 }),
  'a replay of 33 arguments': (s) =>
    (s['replay'] = { command: Array(33).fill('x'), limitSeconds: 60, maxPerReview: 2 }),
  'a replay argument with a line feed': (s) =>
    (s['replay'] = { command: ['npx', 'a\nb'], limitSeconds: 60, maxPerReview: 2 }),
  'a replay limit of 0': (s) => (s['replay'] = { command: ['npx'], limitSeconds: 0, maxPerReview: 2 }),
  'a replay limit of 7201': (s) => (s['replay'] = { command: ['npx'], limitSeconds: 7201, maxPerReview: 2 }),
  'a replay cap of 0': (s) => (s['replay'] = { command: ['npx'], limitSeconds: 60, maxPerReview: 0 }),
  'a replay cap of 17': (s) => (s['replay'] = { command: ['npx'], limitSeconds: 60, maxPerReview: 17 }),
  'a replay without a cap': (s) => (s['replay'] = { command: ['npx'], limitSeconds: 60 }),
  'a replay with an unknown key': (s) =>
    (s['replay'] = { command: ['npx'], limitSeconds: 60, maxPerReview: 2, runs: ['features'] }),
  'a check that declares what it runs': (s) => (withCheck(s), (s['checks'][0]['runs'] = ['features'])),
  'a review dimension that has no rubric': (s) => (s['reviews'][0]['dimension'] = 'style'),
  'mapped check without acceptance': (s) => {
    withCheck(s);
    s['acceptanceChecks'] = [{ id: 'AC-001', check: 'types' }];
  },
  'mapped check with a different criterion': (s) => {
    withCheck(s);
    s['acceptance'] = ['AC-002'];
    s['acceptanceChecks'] = [{ id: 'AC-001', check: 'types' }];
  },
  'mapped check missing from the Step': (s) => {
    withCheck(s);
    s['acceptance'] = ['AC-001'];
    s['acceptanceChecks'] = [{ id: 'AC-001', check: 'other' }];
  },
  'empty acceptance check list': (s) => {
    s['acceptanceChecks'] = [];
  },
  'nine checks': (s) => (s['checks'] = Array.from({ length: 9 }, (_, i) => checkNamed(`c${i}`))),
  'checks that is not a list': (s) => (s['checks'] = checkNamed('types')),
  'the singular check key': (s) => (s['check'] = checkNamed('types')),
  'an unknown key in a check': (s) => (withCheck(s), (s['checks'][0]['temperature'] = 0)),
  'a check without a name': (s) => (withCheck(s), delete s['checks'][0]['name']),
  'a check name with an upper-case letter': (s) => (withCheck(s), (s['checks'][0]['name'] = 'Types')),
  'a check name of 33 characters': (s) => (withCheck(s), (s['checks'][0]['name'] = 'a'.repeat(33))),
  'a check name that starts with a digit': (s) => (withCheck(s), (s['checks'][0]['name'] = '1a')),
  'a check name with an underscore': (s) => (withCheck(s), (s['checks'][0]['name'] = 'a_b')),
  'a check name that ends with a newline': (s) => (withCheck(s), (s['checks'][0]['name'] = 'a\n')),
  'a check without a command': (s) => (withCheck(s), delete s['checks'][0]['command']),
  'a check command that is a string': (s) => (withCheck(s), (s['checks'][0]['command'] = 'npm run types')),
  'an empty check argv': (s) => (withCheck(s), (s['checks'][0]['command'] = [])),
  'a check argv of 33 arguments': (s) => (withCheck(s), (s['checks'][0]['command'] = Array(33).fill('x'))),
  'an empty check argument': (s) => (withCheck(s), (s['checks'][0]['command'] = ['npm', ''])),
  'a check argument that is not a string': (s) => (withCheck(s), (s['checks'][0]['command'] = ['npm', 1])),
  'a check argument of 301 characters': (s) => (
    withCheck(s),
    (s['checks'][0]['command'] = ['x'.repeat(301)])
  ),
  'a check argument with a NUL': (s) => (withCheck(s), (s['checks'][0]['command'] = ['a\u0000b'])),
  'a check argument with a line feed': (s) => (withCheck(s), (s['checks'][0]['command'] = ['a\nb'])),
  'a check argument with a carriage return': (s) => (withCheck(s), (s['checks'][0]['command'] = ['a\rb'])),
  'a check argument that starts with a line feed': (s) => (
    withCheck(s),
    (s['checks'][0]['command'] = ['\nb'])
  ),
  'a check limit of 0': (s) => (withCheck(s), (s['checks'][0]['limitSeconds'] = 0)),
  'a check limit of 7201': (s) => (withCheck(s), (s['checks'][0]['limitSeconds'] = 7201)),
  'a non-integer check limit': (s) => (withCheck(s), (s['checks'][0]['limitSeconds'] = 1.5)),
  'a check without a limit': (s) => (withCheck(s), delete s['checks'][0]['limitSeconds']),
  'an unknown key at the top': (s) => (s['plugins'] = []),
  'an unknown key in build': (s) => (s['build']['temperature'] = 0),
  'an unknown key in a review': (s) => (s['reviews'][0]['temperature'] = 0),
  'the singular review key': (s) => (s['review'] = reviewNamed('correctness')),
  'a review without a name': (s) => delete s['reviews'][0]['name'],
  'a review name that starts with a digit': (s) => (s['reviews'][0]['name'] = '1a'),
  'a review name with an underscore': (s) => (s['reviews'][0]['name'] = 'a_b'),
  'a review name that ends with a newline': (s) => (s['reviews'][0]['name'] = 'a\n'),
  'a review name that is not a string': (s) => (s['reviews'][0]['name'] = 1),
  'nine reviews': (s) => (s['reviews'] = Array.from({ length: 9 }, (_, i) => reviewNamed(`r${i}`))),
  'reviews that is not a list': (s) => (s['reviews'] = reviewNamed('a')),
  'an unknown key in a scout': (s) => (withScout(s), (s['scouts'][0]['temperature'] = 0)),
  'the singular scout key': (s) => (s['scout'] = scoutNamed('files')),
  'a scout without a name': (s) => (withScout(s), delete s['scouts'][0]['name']),
  'a scout name that starts with a digit': (s) => (withScout(s), (s['scouts'][0]['name'] = '1a')),
  'a scout name with an underscore': (s) => (withScout(s), (s['scouts'][0]['name'] = 'a_b')),
  'a scout name that ends with a newline': (s) => (withScout(s), (s['scouts'][0]['name'] = 'a\n')),
  'a scout name that is not a string': (s) => (withScout(s), (s['scouts'][0]['name'] = 1)),
  'nine scouts': (s) => (s['scouts'] = Array.from({ length: 9 }, (_, i) => scoutNamed(`s${i}`))),
  'scouts that is not a list': (s) => (s['scouts'] = scoutNamed('a')),
  'a scout effort not in list': (s) => (withScout(s), (s['scouts'][0]['effort'] = 'extreme')),
  'a scout limit of 0': (s) => (withScout(s), (s['scouts'][0]['limitSeconds'] = 0)),
  'a scout limit of 7201': (s) => (withScout(s), (s['scouts'][0]['limitSeconds'] = 7201)),
  'an empty scout model': (s) => (withScout(s), (s['scouts'][0]['model'] = '')),
  'a scout without a model': (s) => (withScout(s), delete s['scouts'][0]['model']),
  'a parallel of 0': (s) => (s['parallel'] = 0),
  'a parallel of 9': (s) => (s['parallel'] = 9),
  'a non-integer parallel': (s) => (s['parallel'] = 1.5),
  'a parallel that is a string': (s) => (s['parallel'] = '2'),
  'a tag twice': (s) => (s['tags'] = ['gate', 'gate']),
  'nine tags': (s) => (s['tags'] = Array.from({ length: 9 }, (_, i) => `t${i}`)),
  'a tag with an upper-case letter': (s) => (s['tags'] = ['Gate']),
  'a tag of 33 characters': (s) => (s['tags'] = [`t${'a'.repeat(32)}`]),
  'tags that is not a list': (s) => (s['tags'] = 'gate'),
  'a reflection without a limit': (s) => (s['reflection'] = { model: 'claude-opus-5-5', effort: 'high' }),
  'a reflection effort not in the list': (s) =>
    (s['reflection'] = { model: 'claude-opus-5-5', effort: 'huge', limitSeconds: 60 }),
  'an unknown key in the reflection': (s) =>
    (s['reflection'] = { model: 'claude-opus-5-5', effort: 'high', limitSeconds: 60, name: 'r' }),
  'an effort not in the list': (s) => (s['build']['effort'] = 'extreme'),
  'a review effort not in list': (s) => (s['reviews'][0]['effort'] = 'extreme'),
  'a review limit of 0': (s) => (s['reviews'][0]['limitSeconds'] = 0),
  'a review limit of 7201': (s) => (s['reviews'][0]['limitSeconds'] = 7201),
  'an empty review model': (s) => (s['reviews'][0]['model'] = ''),
  'a limit of 0': (s) => (s['build']['limitSeconds'] = 0),
  'a limit of 7201': (s) => (s['build']['limitSeconds'] = 7201),
  'a non-integer limit': (s) => (s['build']['limitSeconds'] = 60.5),
  'an empty model': (s) => (s['build']['model'] = ''),
  'no build': (s) => delete s['build'],
  'fresh inputs that are not an object': (s) => (s['freshInputs'] = true),
  'the singular fresh input key': (s) => (s['freshInput'] = freshPolicy()),
  'an unknown key in the fresh inputs': (s) => (withFresh(s), (s['freshInputs']['name'] = 'fresh')),
  'fresh inputs without enabled': (s) => (withFresh(s), delete s['freshInputs']['enabled']),
  'an enabled that is a string': (s) => (withFresh(s), (s['freshInputs']['enabled'] = 'true')),
  'fresh inputs without a count': (s) => (withFresh(s), delete s['freshInputs']['count']),
  'a count of 0 fresh inputs': (s) => (withFresh(s), (s['freshInputs']['count'] = 0)),
  'a count of 17 fresh inputs': (s) => (withFresh(s), (s['freshInputs']['count'] = 17)),
  'a fractional count of fresh inputs': (s) => (withFresh(s), (s['freshInputs']['count'] = 1.5)),
  'fresh inputs without a model': (s) => (withFresh(s), delete s['freshInputs']['model']),
  'an empty fresh model': (s) => (withFresh(s), (s['freshInputs']['model'] = '')),
  'a fresh effort not in the list': (s) => (withFresh(s), (s['freshInputs']['effort'] = 'extreme')),
  'a fresh session limit of 0': (s) => (withFresh(s), (s['freshInputs']['limitSeconds'] = 0)),
  'a fresh session limit of 7201': (s) => (withFresh(s), (s['freshInputs']['limitSeconds'] = 7201)),
  'fresh inputs without a runner': (s) => (withFresh(s), delete s['freshInputs']['runner']),
  'a fresh runner that is a string': (s) => (withFresh(s), (s['freshInputs']['runner'] = 'npx cucumber-js')),
  'an unknown key in the fresh runner': (s) => (withFresh(s), (s['freshInputs']['runner']['shell'] = true)),
  'an empty fresh runner': (s) => (withFresh(s), (s['freshInputs']['runner']['command'] = [])),
  'a fresh runner of 33 arguments': (s) => (
    withFresh(s),
    (s['freshInputs']['runner']['command'] = Array(33).fill('x'))
  ),
  'a fresh runner argument with a line feed': (s) => (
    withFresh(s),
    (s['freshInputs']['runner']['command'] = ['npx', 'a\nb'])
  ),
  'an empty fresh runner argument': (s) => (
    withFresh(s),
    (s['freshInputs']['runner']['command'] = ['npx', ''])
  ),
  'a fresh runner without a limit': (s) => (withFresh(s), delete s['freshInputs']['runner']['limitSeconds']),
  'a fresh runner limit of 0': (s) => (withFresh(s), (s['freshInputs']['runner']['limitSeconds'] = 0)),
  'a fresh runner limit of 7201': (s) => (withFresh(s), (s['freshInputs']['runner']['limitSeconds'] = 7201)),
  'a fresh validator that is a string': (s) => (
    withFresh(s),
    (s['freshInputs']['validate'] = 'npx cucumber-js')
  ),
  'an unknown key in the fresh validator': (s) => (
    withFresh(s),
    (s['freshInputs']['validate'] = { command: ['x'], limitSeconds: 60, shell: true })
  ),
  'an empty fresh validator': (s) => (
    withFresh(s),
    (s['freshInputs']['validate'] = { command: [], limitSeconds: 60 })
  ),
  'a fresh validator argument with a line feed': (s) => (
    withFresh(s),
    (s['freshInputs']['validate'] = { command: ['a\nb'], limitSeconds: 60 })
  ),
  'a fresh validator without a limit': (s) => (
    withFresh(s),
    (s['freshInputs']['validate'] = { command: ['x'] })
  ),
  'fresh inputs without runner files': (s) => (withFresh(s), delete s['freshInputs']['runnerFiles']),
  'no runner file': (s) => (withFresh(s), (s['freshInputs']['runnerFiles'] = [])),
  'seventeen runner files': (s) => (
    withFresh(s),
    (s['freshInputs']['runnerFiles'] = Array.from({ length: 17 }, (_, i) => `f${i}.mjs`))
  ),
  'an empty runner file': (s) => (withFresh(s), (s['freshInputs']['runnerFiles'] = [''])),
  'a runner file of 301 characters': (s) => (
    withFresh(s),
    (s['freshInputs']['runnerFiles'] = ['x'.repeat(301)])
  ),
  'an absolute runner file': (s) => (withFresh(s), (s['freshInputs']['runnerFiles'] = ['/etc/passwd'])),
  'a runner file outside the worktree': (s) => (
    withFresh(s),
    (s['freshInputs']['runnerFiles'] = ['../cucumber.mjs'])
  ),
  'a runner file under .git': (s) => (withFresh(s), (s['freshInputs']['runnerFiles'] = ['.git/config'])),
  'a runner file with a line feed': (s) => (withFresh(s), (s['freshInputs']['runnerFiles'] = ['a\nb'])),
  'a fresh validator limit of 0': (s) => (
    withFresh(s),
    (s['freshInputs']['validate'] = { command: ['x'], limitSeconds: 0 })
  ),
};
