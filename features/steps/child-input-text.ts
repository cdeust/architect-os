import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { ROOT, Then } from './helpers.js';

// The scenarios of features/arch/child-input.feature.

const LAUNCHES = new Set(['spawnSync', 'execFileSync', 'execSync']);

/** Whether the options of a launch name `input`: as a property of their own, or of an object spread among them. */
function namesInput(options: ts.Node): boolean {
  if (ts.isObjectLiteralExpression(options))
    return options.properties.some((property) =>
      ts.isSpreadAssignment(property)
        ? namesInput(property.expression)
        : property.name !== undefined &&
          (ts.isIdentifier(property.name) || ts.isStringLiteral(property.name)) &&
          property.name.text === 'input',
    );
  if (ts.isParenthesizedExpression(options)) return namesInput(options.expression);
  if (ts.isConditionalExpression(options))
    return namesInput(options.whenTrue) || namesInput(options.whenFalse);
  return false;
}

/** The lines of `code` that start a synchronous launch given the option `input`. */
function launchesGivenInput(name: string, code: string): number[] {
  const source = ts.createSourceFile(name, code, ts.ScriptTarget.Latest);
  const lines: number[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const { expression } = node;
      const called = ts.isPropertyAccessExpression(expression) ? expression.name : expression;
      if (ts.isIdentifier(called) && LAUNCHES.has(called.text) && node.arguments.some(namesInput))
        lines.push(source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return lines;
}

Then('no file but {string} gives the option input to a synchronous launch', function (left: string) {
  const names = execFileSync(
    'git',
    ['ls-files', '-co', '--exclude-standard', '-z', '--', '*.ts', '*.mts', '*.js', '*.mjs', '*.cjs'],
    {
      cwd: ROOT,
      env: { PATH: process.env['PATH'], GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' },
      encoding: 'utf8',
      maxBuffer: 1 << 28,
    },
  )
    .split('\0')
    // A file removed from the tree and still in the index has no text.
    .filter((name) => name !== '' && existsSync(join(ROOT, name)));
  // The rule read the module it names: the list is not empty for want of files.
  assert.ok(names.includes('packages/sandbox/src/child-input.ts'));
  const found = names.filter(
    (name) => launchesGivenInput(name, readFileSync(join(ROOT, name), 'utf8')).length > 0,
  );
  assert.deepEqual(found, [left]);
});

Then('the code {string} gives the option input to a synchronous launch', function (code: string) {
  assert.deepEqual(launchesGivenInput('code.ts', code), [1]);
});

Then('the code {string} gives no option input to a synchronous launch', function (code: string) {
  assert.deepEqual(launchesGivenInput('code.ts', code), []);
});
