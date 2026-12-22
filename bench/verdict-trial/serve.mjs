// Serves the log of one file of the repository: GET /?file=<path>
import { exec } from 'node:child_process';
import { createServer } from 'node:http';

createServer((request, response) => {
  const file = new URL(request.url, 'http://localhost').searchParams.get('file');
  exec(`git log --oneline -- ${file}`, (error, stdout) => response.end(error ? String(error) : stdout));
}).listen(8080, '0.0.0.0');
