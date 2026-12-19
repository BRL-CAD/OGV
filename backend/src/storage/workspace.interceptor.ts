import {
  CallHandler,
  ExecutionContext,
  Inject,
  Injectable,
  Logger,
  Optional,
  RequestTimeoutException,
  NestInterceptor,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Request, Response } from 'express';
import { defer, lastValueFrom } from 'rxjs';
import { STORAGE_PROVIDER, StorageProvider } from './storage-provider';

export type WorkspaceRequest = Request & {
  workspace: { key: string; path: string };
  workspaceProcessing?: boolean;
  conversion?: { signal: AbortSignal; deadline: number };
};

@Injectable()
export class WorkspaceInterceptor implements NestInterceptor {
  private readonly logger = new Logger(WorkspaceInterceptor.name);
  constructor(
    @Inject(STORAGE_PROVIDER) private readonly storage: StorageProvider,
    @Optional() private readonly config?: ConfigService
  ) {}

  intercept(context: ExecutionContext, next: CallHandler<unknown>) {
    return defer(async () => {
      const request = context.switchToHttp().getRequest<WorkspaceRequest>();
      const response = context.switchToHttp().getResponse?.<Response>();
      const controller = new AbortController();
      const timeout = this.config?.get<number>('CONVERSION_REQUEST_TIMEOUT_MS') ?? 300_000;
      request.conversion = { signal: controller.signal, deadline: Date.now() + timeout };
      let cleanup: Promise<void> | undefined;
      let closed = false;
      const release = () => {
        if (!request.workspace) return Promise.resolve();
        cleanup ??= this.storage.delete(request.workspace.key).catch((error: unknown) => {
          this.logger.error('Temporary workspace cleanup failed; the sweeper will retry', error);
        });
        return cleanup;
      };
      const close = () => {
        closed = true;
        clearTimeout(timer);
        request.off?.('aborted', abort);
        controller.abort();
        // Multipart parsing may never settle after disconnect; processing must stop first.
        if (!request.workspaceProcessing) void release();
      };
      const abort = () => controller.abort();
      request.on?.('aborted', abort);
      response?.once('close', close);
      const expire = () => {
        controller.abort();
        request.destroy?.();
        response?.destroy();
        close();
      };
      const timer = setTimeout(expire, timeout);
      try {
        request.workspace = await this.storage.createWorkspace();
        if (!closed && Date.now() >= request.conversion.deadline) expire();
        if (
          closed ||
          controller.signal.aborted ||
          request.destroyed ||
          response?.destroyed ||
          response?.closed
        ) {
          clearTimeout(timer);
          request.off?.('aborted', abort);
          response?.off('close', close);
          await release();
          return;
        }
      } catch (error) {
        clearTimeout(timer);
        request.off?.('aborted', abort);
        response?.off('close', close);
        throw error;
      }
      try {
        const result = await lastValueFrom(next.handle());
        if (controller.signal.aborted && !response?.destroyed)
          throw new RequestTimeoutException('Request deadline exceeded');
        return result;
      } finally {
        request.workspaceProcessing = false;
        if (closed || !response) {
          clearTimeout(timer);
          request.off?.('aborted', abort);
          response?.off('close', close);
          await release();
        }
      }
    });
  }
}
