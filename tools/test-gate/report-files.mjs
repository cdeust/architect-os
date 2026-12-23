// Actions follows links when uploading a directory. Give it the completed, physically checked run tree.
import {
  appendFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { gateReportPath, gateReportsDirectory } from './src/infrastructure/report-paths.ts';
const [command, ...args] = process.argv.slice(2);
if (command === 'path' && args.length === 1) {
  console.log(gateReportPath(process.env, args[0]));
} else if (command === 'clean' && args.length === 0) {
  const names = [
    'cucumber.ndjson',
    'suite-failures.md',
    'first-run',
    'mutation',
    'mutants',
    'gate-plan.json',
    'mutation-plan.json',
    'gate-report.md',
    'gate-base.json',
  ];
  const paths = names.map((name) => gateReportPath(process.env, 'reports/' + name));
  for (const path of paths) rmSync(path, { recursive: true, force: true });
} else if (command === 'announce' && args.length === 0) {
  // What the plan job, and the job that cuts the units, give the matrices of gate-run.yml: the numbers of the jobs that
  // `hosted-gate plan` and `hosted-gate units` wrote. A hint: the judge derives its own. A list can be empty for the
  // units alone, when the first looks left nothing.
  const jobs = JSON.parse(readFileSync(gateReportPath(process.env, 'reports/gate-jobs.json'), 'utf8'));
  const lines = Object.entries(jobs).map(([name, list]) => {
    const numbers = JSON.parse(list);
    const known = ['suite', 'first', 'lanes', 'units'].includes(name);
    if (!known || !Array.isArray(numbers) || numbers.length > 256 || numbers.some((n, i) => n !== i + 1))
      throw new Error('GATE_JOBS_INVALID');
    if (numbers.length === 0 && name !== 'units') throw new Error('GATE_JOBS_INVALID');
    return name + '=' + JSON.stringify(numbers) + '\n';
  });
  appendFileSync(process.env.GITHUB_OUTPUT, lines.join(''));
} else if (command === 'place' && args.length === 0) {
  // What actions/download-artifact left of the artifacts fetch-ci-artifacts.sh chose: each holds the files of its
  // producer, for the commit of this checkout, and goes where the gate reads it. All of them are read before one moves.
  const downloads = gateReportPath(process.env, 'reports/downloads');
  const given = gateReportPath(process.env, 'reports/downloads.json');
  const { head, artifacts } = JSON.parse(readFileSync(given, 'utf8'));
  const moves = artifacts.flatMap(({ name, target, files }) => {
    // The action puts an artifact alone in the directory it is given, and each of several in one of its name.
    const alone = artifacts.length === 1 && !existsSync(join(downloads, name));
    const from = alone ? downloads : join(downloads, name);
    for (const file of files) {
      const node = lstatSync(join(from, file), { throwIfNoEntry: false });
      if (!node?.isFile() || node.nlink !== 1)
        throw new Error('GATE_DOWNLOAD_INCOMPLETE : ' + name + ' ' + file);
    }
    // The first file of a producer is the commit it ran on.
    if (readFileSync(join(from, files[0]), 'utf8').trimEnd() !== head)
      throw new Error('GATE_DOWNLOAD_HEAD : ' + name);
    if (existsSync(gateReportPath(process.env, 'reports/' + target)))
      throw new Error('GATE_DOWNLOAD_TWICE : ' + target);
    return files.map((file) => [join(from, file), gateReportPath(process.env, `reports/${target}/${file}`)]);
  });
  for (const [from, to] of moves) {
    mkdirSync(dirname(to), { recursive: true });
    renameSync(from, to);
  }
  for (const path of [downloads, given]) rmSync(path, { recursive: true });
} else if (command === 'publish' && args.length === 0) {
  const root = gateReportsDirectory(process.env);
  const device = lstatSync(root, { bigint: true }).dev;
  const pending = [root];
  while (pending.length) {
    const directory = pending.pop();
    for (const name of readdirSync(directory)) {
      const path = join(directory, name);
      const node = lstatSync(path, { bigint: true });
      if (node.dev !== device || !(node.isDirectory() || (node.isFile() && node.nlink === 1n)))
        throw new Error('GATE_REPORT_PATH_INVALID');
      if (node.isDirectory()) pending.push(path);
    }
  }
  appendFileSync(process.env.GITHUB_OUTPUT, 'reports=' + root + '\n');
} else throw new Error('expected path reports/<name> or clean or announce or place or publish');
