import { spawn } from 'node:child_process';

/**
 * Starts a program and gives back what it wrote and how it ended. The program leads a process group of its own, so that
 * `stop` ends everything it started: a Step runs under several of them. `heard` receives each line of its standard error
 * as it comes. Nothing it writes is cut.
 */
export function start(file, args, { cwd, env, heard = () => {} }) {
  const child = spawn(file, args, { cwd, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const written = { stdout: '', stderr: '' };
  let line = '';
  child.stdout.setEncoding('utf8').on('data', (text) => {
    written.stdout += text;
  });
  child.stderr.setEncoding('utf8').on('data', (text) => {
    written.stderr += text;
    const lines = (line + text).split('\n');
    line = lines.pop();
    for (const each of lines) if (each.trim()) heard(each);
  });
  let ended = false;
  const done = new Promise((resolve) => {
    child.on('error', (error) => {
      ended = true;
      resolve({ status: 3, stdout: '', stderr: `${file} did not start: ${error.message}\n` });
    });
    child.on('close', (status, signal) => {
      ended = true;
      resolve({ status, signal, ...written });
    });
  });
  const stop = () => {
    if (ended || child.pid === undefined) return;
    try {
      process.kill(-child.pid, 'SIGTERM');
    } catch (error) {
      // The group ended between the two lines.
      if (error.code !== 'ESRCH') throw error;
    }
  };
  return { done, stop };
}
