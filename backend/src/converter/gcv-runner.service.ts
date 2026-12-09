import { Injectable, UnprocessableEntityException, RequestTimeoutException } from '@nestjs/common';
import { spawn } from 'child_process';

export const CONVERSION_TIMEOUT_MS = 120_000;

@Injectable()
export class GcvRunner {
  run(input: string, output: string, timeoutMs = CONVERSION_TIMEOUT_MS): Promise<void> {
    return new Promise((resolve, reject) => {
      const child = spawn('gcv', [input, output], {
        stdio: ['ignore', 'ignore', 'pipe'],
        shell: false,
      });
      let stderr = '';
      let timedOut = false;
      child.stderr.on('data', (chunk: Buffer) => {
        stderr = (stderr + chunk.toString()).slice(-65536);
      });
      const timer = setTimeout(() => {
        timedOut = true;
        child.kill('SIGKILL');
      }, timeoutMs);
      child.once('error', () => {
        clearTimeout(timer);
        reject(new UnprocessableEntityException('Unable to start the geometry converter'));
      });
      child.once('close', (code) => {
        clearTimeout(timer);
        if (timedOut)
          return reject(new RequestTimeoutException('Geometry conversion exceeded 120 seconds'));
        if (code !== 0)
          return reject(new UnprocessableEntityException('Geometry conversion failed'));
        // Diagnostic output is bounded and kept out of client responses (it may contain paths).
        void stderr;
        resolve();
      });
    });
  }
}
