import { spawn } from 'node:child_process';

/**
 * Starts a program and gives back what it wrote and how it ended: the one place where this plugin starts one. `heard`
 * receives each line of its standard error as it comes; nothing it writes is cut. With `terminal` the program has the
 * terminal of the person instead, and nothing it writes is read. With `group` it leads a process group of its own, so
 * that `stop` ends everything it started: a Step runs under several of them.
 */
export function start(file, args, { cwd, env, heard = () => {}, terminal = false, group = false }) {
  const stdio = terminal ? 'inherit' : ['ignore', 'pipe', 'pipe'];
  const child = spawn(file, args, { cwd, env, detached: group, stdio });
  const written = { stdout: '', stderr: '' };
  let line = '';
  child.stdout?.setEncoding('utf8').on('data', (text) => {
    written.stdout += text;
  });
  child.stderr?.setEncoding('utf8').on('data', (text) => {
    written.stderr += text;
    const lines = (line + text).split('\n');
    line = lines.pop();
    for (const each of lines) heard(each);
  });
  let ended = false;
  const done = new Promise((resolve) => {
    child.on('error', (error) => {
      ended = true;
      const reason = `${file} did not start: ${error.message}`;
      heard(reason);
      resolve({ status: 3, stdout: '', stderr: `${reason}\n` });
    });
    child.on('close', (status, signal) => {
      ended = true;
      if (line) heard(line);
      resolve({ status, signal, ...written });
    });
  });
  const stop = () => {
    if (ended || child.pid === undefined) return;
    try {
      process.kill(group ? -child.pid : child.pid, 'SIGTERM');
    } catch (error) {
      // The group ended between the two lines.
      if (error.code !== 'ESRCH') throw error;
    }
  };
  return { done, stop };
}
