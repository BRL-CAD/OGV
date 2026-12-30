import { Controller, Get, Post, Req, Res, UseInterceptors, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { FileInterceptor } from '@nestjs/platform-express';
import { Response } from 'express';
import { request as httpRequest } from 'http';
import { AddressInfo } from 'net';
import { promises as fs } from 'fs';
import * as os from 'os';
import * as path from 'path';
import { WorkspaceInterceptor, WorkspaceRequest } from '../src/storage/workspace.interceptor';
import { LocalDiskStorage } from '../src/storage/local-disk.storage';
import { STORAGE_PROVIDER } from '../src/storage/storage-provider';
import { stagedMulterOptions } from '../src/storage/multer.config';

let closed: Promise<void>;
let onClosed: () => void;
@Controller()
class DeadlineController {
  @Post('slow')
  @UseInterceptors(WorkspaceInterceptor, FileInterceptor('file', stagedMulterOptions(false)))
  upload() {
    return 'done';
  }

  @Get('download')
  @UseInterceptors(WorkspaceInterceptor)
  async download(@Req() request: WorkspaceRequest, @Res() response: Response) {
    response.once('close', () => onClosed());
    const filename = path.join(request.workspace.path, 'large');
    const file = await fs.open(filename, 'w');
    await file.truncate(128 * 1024 * 1024);
    await file.close();
    await new Promise<void>((resolve) => response.download(filename, () => resolve()));
  }
}

describe('Request deadline HTTP', () => {
  let app: INestApplication;
  let root: string;
  let port: number;
  beforeAll(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'ogv-deadline-'));
    const module = await Test.createTestingModule({
      controllers: [DeadlineController],
      providers: [
        WorkspaceInterceptor,
        {
          provide: ConfigService,
          useValue: new ConfigService({
            STORAGE_ROOT: root,
            ARCHIVE_ROOT: root + '-archive',
            CONVERSION_REQUEST_TIMEOUT_MS: 1000,
          }),
        },
        { provide: STORAGE_PROVIDER, useClass: LocalDiskStorage },
      ],
    }).compile();
    app = module.createNestApplication();
    await app.listen(0, '127.0.0.1');
    port = ((app.getHttpServer() as import('http').Server).address() as AddressInfo).port;
  });
  afterAll(async () => {
    await app?.close();
    await fs.rm(root, { recursive: true, force: true });
  });
  it('closes a slowly streamed multipart request and removes its workspace', async () => {
    const client = httpRequest({
      hostname: '127.0.0.1',
      port,
      path: '/slow',
      method: 'POST',
      headers: { 'Content-Type': 'multipart/form-data; boundary=slow' },
    });
    const disconnected = new Promise<void>((resolve) => {
      client.on('error', () => resolve());
      client.on('close', () => resolve());
    });
    client.write(
      '--slow\r\nContent-Disposition: form-data; name="file"; filename="part.obj"\r\nContent-Type: text/plain\r\n\r\n'
    );
    const sending = setInterval(() => client.write('v 0 0 0\n'), 100);
    try {
      await disconnected;
    } finally {
      clearInterval(sending);
      client.destroy();
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(await fs.readdir(path.join(root, 'tmp'))).toEqual([]);
  });
  it('closes a download blocked by an unread response and removes its workspace', async () => {
    closed = new Promise((resolve) => {
      onClosed = resolve;
    });
    const client = httpRequest({ hostname: '127.0.0.1', port, path: '/download' }, (response) => {
      response.pause();
      response.on('error', () => undefined);
    });
    client.on('error', () => undefined);
    client.end();
    try {
      await closed;
    } finally {
      client.destroy();
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(await fs.readdir(path.join(root, 'tmp'))).toEqual([]);
  });
});
