import {
  CallHandler,
  ExecutionContext,
  Inject,
  Injectable,
  Logger,
  NestInterceptor,
} from '@nestjs/common';
import { Request } from 'express';
import { defer, lastValueFrom } from 'rxjs';
import { STORAGE_PROVIDER, StorageProvider } from './storage-provider';

export type WorkspaceRequest = Request & { workspace: { key: string; path: string } };

@Injectable()
export class WorkspaceInterceptor implements NestInterceptor {
  private readonly logger = new Logger(WorkspaceInterceptor.name);
  constructor(@Inject(STORAGE_PROVIDER) private readonly storage: StorageProvider) {}

  intercept(context: ExecutionContext, next: CallHandler<unknown>) {
    return defer(async () => {
      const request = context.switchToHttp().getRequest<WorkspaceRequest>();
      request.workspace = await this.storage.createWorkspace();
      try {
        return await lastValueFrom(next.handle());
      } finally {
        try {
          await this.storage.delete(request.workspace.key);
        } catch (error) {
          this.logger.error('Temporary workspace cleanup failed; the sweeper will retry', error);
        }
      }
    });
  }
}
