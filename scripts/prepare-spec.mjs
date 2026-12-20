// The generation job verifies its own output with readSpecStage or readPlanStage. This checkout only publishes bytes.
import './require-run.mjs';
import { createHash } from 'node:crypto';
import { isUtf8 } from 'node:buffer';
import { appendFileSync, lstatSync, readdirSync, realpathSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { REVIEW_ROOT, reviewFolder, STEP_ARTIFACT_MAX_BYTES } from '@architect-os/contracts';
import { readBoundedFile } from '@architect-os/sandbox/private-text';
import { prepareStage, reviewedStage } from './stage-git.mjs';

function directory(path, expected) {
  if (!lstatSync(path).isDirectory()) throw Error();
  const names = readdirSync(path);
  if (names.length !== expected.length || !expected.every((name) => names.includes(name))) throw Error();
}

function readPackage(root, step, expected, names, code) {
  let files;
  try {
    if (!isAbsolute(root) || realpathSync(root) !== root) throw Error();
    directory(root, ['steps']);
    directory(join(root, 'steps'), ['_review']);
    directory(join(root, REVIEW_ROOT), [step]);
    const dir = join(root, reviewFolder(step));
    directory(dir, names);
    files = Object.fromEntries(
      names.map((name) => {
        const bytes = readBoundedFile(
          join(dir, name),
          STEP_ARTIFACT_MAX_BYTES,
          code + 'FILE_INVALID',
          (stat) => stat.nlink === 1 && (stat.mode & 0o111) === 0,
        );
        if (!isUtf8(bytes) || bytes.includes(0) || bytes.at(-1) !== 10) throw Error();
        return [name, bytes];
      }),
    );
  } catch {
    throw Error(code + 'FILE_INVALID');
  }
  // Match the producer's GNU sha256sum manifest, using the exact buffers handed to hash-object.
  const hash = createHash('sha256');
  for (const name of Object.keys(files).sort())
    hash.update(createHash('sha256').update(files[name]).digest('hex') + '  ' + name + '\n');
  if (hash.digest('hex') !== expected) throw Error(code + 'DIGEST_MISMATCH');
  return files;
}

try {
  const { STEP, EXECUTION_SHA, STAGE_DIRECTORY, GITHUB_TOKEN, GITHUB_OUTPUT, STAGE = 'spec' } = process.env;
  const kind = reviewedStage(STAGE);
  const code = kind.toUpperCase() + '_';
  const root = STAGE_DIRECTORY ?? (kind === 'spec' && process.env.SPEC_DIRECTORY);
  if (!GITHUB_TOKEN || !GITHUB_OUTPUT || !root) throw Error(code + 'ENVIRONMENT_INVALID');
  const { head, branch, base } = prepareStage(kind, STEP, EXECUTION_SHA, GITHUB_TOKEN, (names) =>
    readPackage(root, STEP, process.env.FILES_SHA256, names, code),
  );
  try {
    appendFileSync(
      GITHUB_OUTPUT,
      'name=' + STEP + '\nhead=' + head + '\nbase=' + base + '\nbranch=' + branch + '\n',
    );
  } catch {
    throw Error(code + 'OUTPUT_FAILED');
  }
} catch (error) {
  console.error(
    /^(?:SPEC|PLAN)_[A-Z_]+$|^STAGE_INVALID$/.test(error.message)
      ? error.message
      : 'STAGE_PREPARATION_FAILED',
  );
  process.exitCode = 1;
}
