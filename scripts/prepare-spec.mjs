// A separate job verifies the producer and its review with readSpecStage. This checkout only publishes bytes.
import './require-run.mjs';
import { createHash } from 'node:crypto';
import { isUtf8 } from 'node:buffer';
import { appendFileSync, lstatSync, readdirSync, realpathSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { REVIEW_ROOT, reviewFolder, SPEC_DOCUMENT, STEP_ARTIFACT_MAX_BYTES } from '@architect-os/contracts';
import { readBoundedFile } from '@architect-os/sandbox/private-text';
import { prepareStage } from './stage-git.mjs';

function directory(path, expected) {
  if (!lstatSync(path).isDirectory()) throw Error();
  const names = readdirSync(path);
  if (names.length !== expected.length || !expected.every((name) => names.includes(name))) throw Error();
}

function readSpec(root, step, expected) {
  let files;
  try {
    if (!isAbsolute(root) || realpathSync(root) !== root) throw Error();
    directory(root, ['steps']);
    directory(join(root, 'steps'), ['_review']);
    directory(join(root, REVIEW_ROOT), [step]);
    const dir = join(root, reviewFolder(step));
    const names = [SPEC_DOCUMENT, 'define.json', 'define-review.json'];
    directory(dir, names);
    files = Object.fromEntries(
      names.map((name) => {
        const bytes = readBoundedFile(
          join(dir, name),
          STEP_ARTIFACT_MAX_BYTES,
          'SPEC_FILE_INVALID',
          (stat) => stat.nlink === 1 && (stat.mode & 0o111) === 0,
        );
        if (!isUtf8(bytes) || bytes.includes(0) || bytes.at(-1) !== 10) throw Error();
        return [name, bytes];
      }),
    );
  } catch {
    throw Error('SPEC_FILE_INVALID');
  }
  // Match the producer's GNU sha256sum manifest, using the exact buffers handed to hash-object.
  const hash = createHash('sha256');
  for (const name of Object.keys(files).sort())
    hash.update(createHash('sha256').update(files[name]).digest('hex') + '  ' + name + '\n');
  if (hash.digest('hex') !== expected) throw Error('SPEC_DIGEST_MISMATCH');
  return files;
}

try {
  const { STEP, EXECUTION_SHA, SPEC_DIRECTORY, GITHUB_TOKEN, GITHUB_OUTPUT } = process.env;
  if (!GITHUB_TOKEN || !GITHUB_OUTPUT || !SPEC_DIRECTORY) throw Error('SPEC_ENVIRONMENT_INVALID');
  const { head, branch, base } = prepareStage('spec', STEP, EXECUTION_SHA, GITHUB_TOKEN, () =>
    readSpec(SPEC_DIRECTORY, STEP, process.env.FILES_SHA256),
  );
  try {
    appendFileSync(
      GITHUB_OUTPUT,
      'name=' + STEP + '\nhead=' + head + '\nbase=' + base + '\nbranch=' + branch + '\n',
    );
  } catch {
    throw Error('SPEC_OUTPUT_FAILED');
  }
} catch (error) {
  console.error(/^SPEC_[A-Z_]+$/.test(error.message) ? error.message : 'SPEC_PREPARATION_FAILED');
  process.exitCode = 1;
}
