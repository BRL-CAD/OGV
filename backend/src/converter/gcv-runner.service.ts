import {
  Injectable,
  Optional,
  RequestTimeoutException,
  ServiceUnavailableException,
  UnprocessableEntityException,
  HttpException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { spawn } from 'child_process';
import { promises as fs } from 'fs';

export const CONVERSION_TIMEOUT_MS = 120_000;
export type ConversionContext = {
  signal?: AbortSignal;
  deadline?: number;
  beforeStart?: () => Promise<void>;
};

type PendingRun = { start: () => void };

@Injectable()
export class GcvRunner {
  private active = 0;
  private readonly queue: PendingRun[] = [];
  constructor(@Optional() private readonly config?: ConfigService) {}

  run(
    input: string,
    output: string,
    timeoutMs = CONVERSION_TIMEOUT_MS,
    context: ConversionContext = {}
  ): Promise<void> {
    const concurrency = this.config?.get<number>('GCV_CONCURRENCY') ?? 2;
    const maxQueue = this.config?.get<number>('GCV_MAX_QUEUE') ?? 20;
    if (context.signal?.aborted)
      return Promise.reject(new RequestTimeoutException('Request cancelled'));
    if (this.active >= concurrency && this.queue.length >= maxQueue) {
      return Promise.reject(new ServiceUnavailableException('Converter is busy'));
    }
    return new Promise<void>((resolve, reject) => {
      let started = false;
      const deadline = context.deadline ?? Date.now() + 300_000;
      const cancel = () => {
        if (started) return;
        const index = this.queue.indexOf(job);
        if (index >= 0) this.queue.splice(index, 1);
        clearTimeout(timer);
        context.signal?.removeEventListener('abort', cancel);
        reject(new RequestTimeoutException('Conversion request cancelled or deadline exceeded'));
      };
      const job: PendingRun = {
        start: () => {
          started = true;
          clearTimeout(timer);
          context.signal?.removeEventListener('abort', cancel);
          this.active++;
          const execute = () =>
            this.execute(input, output, Math.min(timeoutMs, deadline - Date.now()), context.signal);
          void (context.beforeStart ? context.beforeStart().then(execute) : execute())
            .then(resolve, reject)
            .finally(() => {
              this.active--;
              this.queue.shift()?.start();
            });
        },
      };
      const timer = setTimeout(cancel, Math.max(0, deadline - Date.now()));
      context.signal?.addEventListener('abort', cancel, { once: true });
      if (this.active < concurrency) job.start();
      else this.queue.push(job);
    });
  }

  private execute(
    input: string,
    output: string,
    timeoutMs: number,
    signal?: AbortSignal
  ): Promise<void> {
    if (timeoutMs <= 0 || signal?.aborted)
      return Promise.reject(new RequestTimeoutException('Conversion request deadline exceeded'));
    const maxBytes = (this.config?.get<number>('MAX_CONVERSION_OUTPUT_MB') ?? 100) * 1024 * 1024;
    return new Promise((resolve, reject) => {
      const child = spawn('prlimit', ['--fsize=' + maxBytes, 'gcv', input, output], {
        stdio: ['ignore', 'ignore', 'pipe'],
        env: process.env,
        shell: false,
      });
      let failure: Error | undefined;
      let checking = false;
      const stop = (error: Error) => {
        failure ??= error;
        child.kill('SIGKILL');
      };
      const abort = () => stop(new RequestTimeoutException('Conversion request cancelled'));
      signal?.addEventListener('abort', abort, { once: true });
      child.stderr.on('data', () => {
        /* Drain diagnostics without exposing server paths. */
      });
      const timer = setTimeout(
        () => stop(new RequestTimeoutException('Geometry conversion exceeded its deadline')),
        timeoutMs
      );
      const monitor = setInterval(() => {
        if (checking) return;
        checking = true;
        void fs
          .stat(output)
          .then((info) => {
            if (info.size > maxBytes)
              stop(new HttpException('Conversion output is too large', 413));
          })
          .catch((error: NodeJS.ErrnoException) => {
            if (error.code !== 'ENOENT') stop(error);
          })
          .finally(() => {
            checking = false;
          });
      }, 100);
      const cleanup = () => {
        clearTimeout(timer);
        clearInterval(monitor);
        signal?.removeEventListener('abort', abort);
      };
      child.once('error', () => {
        cleanup();
        reject(new UnprocessableEntityException('Unable to start the geometry converter'));
      });
      child.once('close', (code, signal) => {
        cleanup();
        if (signal === 'SIGXFSZ') reject(new HttpException('Conversion output too large', 413));
        else if (failure) reject(failure);
        else if (code !== 0) {
          // Some writers handle EFBIG and exit instead of being terminated by SIGXFSZ.
          void fs.stat(output).then(
            (info) => {
              reject(
                info.size >= maxBytes
                  ? new HttpException('Conversion output too large', 413)
                  : new UnprocessableEntityException('Geometry conversion failed')
              );
            },
            () => reject(new UnprocessableEntityException('Geometry conversion failed'))
          );
        } else resolve();
      });
    });
  }
}
